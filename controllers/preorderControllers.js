const crypto = require('crypto');
const Order = require('../models/Order');
const GameConfig = require('../models/GameConfig');
const Customer = require('../models/Customer');
const Product = require('../models/Product');
const logger = require('../utils/logger');
const qs = require('qs');
const axios = require('axios');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');
const { calculateComboRefund } = require('../services/refund');

// Create a preorder for a future game release
exports.createPreorder = async (req, res) => {
    return res.status(400).json({ error: 'Preorder creation requires payment. Use /api/preorder/pay.' });
};
// Pay for a preorder (wallet or QR/UPI). Creates the preorder if not exists.
exports.payPreorder = async (req, res) => {
    try {
        const customer_id = req.customer._id;
        const { paymentMethod, gameCode, product, name, combo, price, userid, zoneid, scheduledDeliveryAt } = req.body;
        if (!paymentMethod) return res.status(400).json({ error: 'paymentMethod is required' });
        if (!product || !name || !combo || !combo.length || !price) return res.status(400).json({ error: 'All fields are required' });

        // ensure product exists and price is valid
        const productInfo = await Product.findOne({
            $or: [
                { href: new RegExp(`^${product}(?:/|$)`, 'i') },
                { product_id: product }
            ]
        });
        if (!productInfo) return res.status(404).json({ error: 'Product not found' });

        // validate pack/price using same logic as orderControllers (allowed packs)
        const Pack = require('../models/Pack');
        const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
        const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });
        const mlAllPacks = allPacks?.packs ?? [];
        const mlAllowedPacks = allowedPacks?.packs ?? [];

        if (!mlAllowedPacks.some(p => JSON.stringify(p.combo) === JSON.stringify(combo))) {
            return res.status(400).json({ error: 'This pack is not allowed for this product' });
        }

        const matchingPack = mlAllPacks.find(p => p.name === name && JSON.stringify(p.combo) === JSON.stringify(combo));
        if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
        const expectedPrice = req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price;
        if (parseFloat(price) !== parseFloat(expectedPrice)) {
            return res.status(400).json({ error: 'Price mismatch' });
        }

        // create preorder skeleton
        const resolvedGameCode = gameCode || product?.toLowerCase().split('/')[0];
        const preorder = new Order({
            customer_id,
            type: 'topup',
            status: 'PENDING',
            flowType: 'PREORDER',
            paymentStatus: 'PENDING',
            topup: { user_id: userid, server_id: zoneid, items: combo, delivered: 'PENDING' },
            details: { product, item: name, price },
            game: { code: resolvedGameCode, name: resolvedGameCode },
            preorder: {
                isPreorder: true,
                scheduledDeliveryAt: scheduledDeliveryAt ? new Date(scheduledDeliveryAt) : null,
                // Use the scheduled time as releaseAt so auto-process can trigger
                releaseAt: scheduledDeliveryAt ? new Date(scheduledDeliveryAt) : null,
                autoProcessEligible: true
            }
        });

        if (paymentMethod === 'Wallet') {
            const customer = await Customer.findOneAndUpdate(
                { _id: customer_id, walletBalance: { $gte: price } },
                { $inc: { walletBalance: -price } },
                { new: true }
            );
            if (!customer) return res.status(400).json({ error: 'Insufficient wallet balance' });

            preorder.paymentStatus = 'PAID';
            preorder.auditTrail = [{
                actorType: 'CUSTOMER',
                actorId: customer_id,
                action: 'PREORDER_WALLET_PAID',
                fromStatus: null,
                toStatus: 'PAID',
                note: `Wallet prepaid ${price}`,
                createdAt: new Date()
            }];
            await preorder.save();
            return res.status(200).json({ status: 'PAID', orderId: preorder._id, redirect_url: `${process.env.USER_CLIENT_URL}/orders` });
        }

        // QR / UPI via existing PG
        const PG_URL = CacheManager.getInstance().getKey('PG_URL');
        const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');
        if (!PG_URL || !PG_TOKEN) return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });

        const orderResponse = await axios.post(
            `${PG_URL}/api/create-order`,
            qs.stringify({ user_token: PG_TOKEN, amount: price }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );
        if (!orderResponse.data.status) return res.status(400).json({ error: 'Failed to create QR code' });

        const paymentResponse = await axios.get(orderResponse.data.result.payment_url);
        const html = paymentResponse.data;
        const qrMatch = html.match(/src=["'](https:\/\/api\.qrserver\.com\/[^"']+)["']/i);
        const postUrlMatch = html.match(/url\s*:\s*['"](https?:\/\/[^'"]*payment-status[^'"]*)['"]/i);
        const upiIntentMatch = html.match(/window\.location\.href=['"](paytmmp:\/\/[^'"]+)['"]/i);
        const tnMatch = upiIntentMatch?.[1]?.match(/(?:[?&])tn=([^&]+)/);

        if (!(qrMatch && postUrlMatch && upiIntentMatch && tnMatch)) return res.status(400).json({ error: 'Failed to fetch QR code' });

        preorder.preorderPayment = {
            provider: 'PG',
            order_id: orderResponse.data.result.orderId,
            verify_url: postUrlMatch[1],
            intent: upiIntentMatch[1],
            price
        };
        preorder.gateway = { order_id: orderResponse.data.result.orderId, verify_url: postUrlMatch[1], byte_id: tnMatch[1], price };
        await preorder.save();

        return res.status(200).json({
            status: 'PENDING',
            orderId: preorder._id,
            order_id: orderResponse.data.result.orderId,
            svg: qrMatch[1],
            intent: upiIntentMatch[1],
            price
        });
    } catch (error) {
        return res.status(500).json({ error: error?.response?.data?.error || 'Failed to start preorder payment' });
    }
};

// Verify preorder QR payment
exports.verifyPreorderPayment = async (req, res) => {
    try {
        const { orderId } = req.params;
        const order = await Order.findOne({ _id: orderId, flowType: 'PREORDER' });
        if (!order) return res.status(404).json({ error: 'Order not found' });
        if (order.paymentStatus === 'PAID') return res.status(200).json({ status: 'PAID' });

        if (!order.preorderPayment?.verify_url || !order.gateway?.order_id) {
            return res.status(400).json({ error: 'No payment in progress' });
        }

        // ownership guard
        if (String(order.customer_id) !== String(req.customer._id)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        const verifyUrl = order.preorderPayment.verify_url;
        const verifyRes = await axios.get(verifyUrl);
        const html = verifyRes.data;
        const statusMatch = html.match(/status\s*:\s*['"](SUCCESS|PENDING|FAILED)['"]/i);
        const status = statusMatch?.[1] || 'PENDING';

        if (status === 'SUCCESS') {
            order.paymentStatus = 'PAID';
            await order.save();
            return res.status(200).json({ status: 'PAID', redirect_url: `${process.env.USER_CLIENT_URL}/orders` });
        }
        if (status === 'FAILED') {
            order.paymentStatus = 'REFUNDED';
            order.status = 'FAILED';
            await order.save();
            return res.status(200).json({ status: 'FAILED' });
        }
        return res.status(200).json({ status: 'PENDING' });
    } catch (error) {
        return res.status(500).json({ error: 'Verify failed' });
    }
};

// Get preorder status and details
exports.getPreorderStatus = async (req, res) => {
    try {
        const { orderId } = req.params;
        const customer_id = req.customer._id;

        const order = await Order.findOne({
            _id: orderId,
            customer_id,
            flowType: 'PREORDER'
        });

        if (!order) {
            return res.status(404).json({ error: 'Preorder not found' });
        }

        const gameConfig = await GameConfig.findOne({ code: order.game?.code });

        const daysUntilRelease = gameConfig?.releaseAt
            ? Math.ceil((new Date(gameConfig.releaseAt) - new Date()) / (1000 * 60 * 60 * 24))
            : null;

        return res.status(200).json({
            orderId: order._id,
            status: order.status,
            gameCode: order.game?.code,
            gameName: order.game?.name,
            releaseDate: gameConfig?.releaseAt,
            daysUntilRelease,
            autoProcessEligible: order.preorder.autoProcessEligible,
            autoProcessAttempts: order.preorder.autoProcessAttempts,
            lastAutoProcessAt: order.preorder.lastAutoProcessAt,
            createdAt: order.createdAt
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_PREORDER_STATUS_ERROR',
            customerId: req.customer._id,
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch preorder status' });
    }
};

// List all preorders for customer
exports.getCustomerPreorders = async (req, res) => {
    try {
        const customer_id = req.customer._id;
        const { status } = req.query;

        let query = {
            customer_id,
            flowType: 'PREORDER'
        };

        if (status && ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'].includes(status)) {
            query.status = status;
        }

        const preorders = await Order.find(query)
            .select('_id status game createdAt preorder details')
            .sort({ createdAt: -1 });

        // Fetch game configs for additional info
        const gameConfigs = await GameConfig.find({
            code: { $in: preorders.map(p => p.game?.code).filter(Boolean) }
        });

        const gameConfigMap = gameConfigs.reduce((acc, gc) => {
            acc[gc.code] = gc;
            return acc;
        }, {});

        const preordersWithGameInfo = preorders.map(preorder => ({
            orderId: preorder._id,
            status: preorder.status,
            gameName: preorder.game?.name,
            gameCode: preorder.game?.code,
            releaseDate: gameConfigMap[preorder.game?.code]?.releaseAt,
            createdAt: preorder.createdAt
        }));

        return res.status(200).json({
            total: preordersWithGameInfo.length,
            preorders: preordersWithGameInfo
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_CUSTOMER_PREORDERS_ERROR',
            customerId: req.customer._id,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch preorders' });
    }
};

// Retry helper: retries `fn` up to `maxAttempts` times with exponential back-off
async function callWithRetry(fn, maxAttempts = 3, baseDelayMs = 2000) {
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            if (attempt < maxAttempts) {
                await new Promise(r => setTimeout(r, baseDelayMs * attempt));
            }
        }
    }
    throw lastError;
}

// Internal: Auto-process preorders when scheduled delivery time is reached
exports.autoProcessPreorders = async (req, res) => {
    try {
        const readyPreorders = await Order.find({
            flowType: 'PREORDER',
            status: 'PENDING',
            paymentStatus: 'PAID',
            'preorder.isPreorder': true,
            'preorder.autoProcessEligible': true,
            'preorder.releaseAt': { $lte: new Date() }
        });

        if (readyPreorders.length === 0) {
            return res.status(200).json({ message: 'No preorders ready for processing', processed: 0 });
        }

        const SMILE_ONE_UID    = CacheManager.getInstance().getKey('SMILE_ONE_UID');
        const SMILE_ONE_EMAIL  = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
        const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');
        const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
        const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

        let processed = 0;
        let failed = 0;

        for (const preorder of readyPreorders) {
            // Declare here so it is accessible in the outer catch block
            let lockedOrder = null;

            try {
                // ── 1. Atomic lock: PENDING → PROCESSING ──────────────────────────────
                lockedOrder = await Order.findOneAndUpdate(
                    { _id: preorder._id, status: 'PENDING', 'preorder.isPreorder': true },
                    {
                        $set: { status: 'PROCESSING', 'preorder.lastAutoProcessAt': new Date() },
                        $inc: { 'preorder.autoProcessAttempts': 1 },
                        $push: {
                            auditTrail: {
                                actorType: 'SYSTEM',
                                action: 'AUTO_PROCESS_ATTEMPT',
                                fromStatus: 'PENDING',
                                toStatus: 'PROCESSING',
                                note: `Scheduled delivery triggered at ${preorder.preorder.scheduledDeliveryAt || preorder.preorder.releaseAt}`,
                                createdAt: new Date()
                            }
                        }
                    },
                    { new: true }
                );

                // Another process already locked this order — skip
                if (!lockedOrder) continue;

                // ── 2. Resolve API provider ────────────────────────────────────────
                const productInfo = await Product.findOne({
                    $or: [
                        { href: new RegExp(`^${lockedOrder.details.product}(?:/|$)`, 'i') },
                        { product_id: lockedOrder.details.product }
                    ]
                });
                const apiProvider = productInfo?.api;

                const combo   = lockedOrder.topup.items;
                const userid  = lockedOrder.topup.user_id;
                const zoneid  = lockedOrder.topup.server_id;

                // ── 3. Deliver each combo item with per-item retry ───────────────────
                // Track already-delivered items so partial delivery is visible.
                const orderResponses = [];
                let deliveryError = null;
                // combo items delivered in order — used for partial refund
                // orderResponses.length === number of items successfully delivered

                try {
                    if (apiProvider === 'smile') {
                        if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
                            throw new Error('Smile.One credentials not configured');
                        }
                        for (const comboProductId of combo) {
                            const data = await callWithRetry(async () => {
                                const requestParams = {
                                    email: SMILE_ONE_EMAIL,
                                    uid: SMILE_ONE_UID,
                                    userid,
                                    zoneid,
                                    product: lockedOrder.details.product,
                                    productid: comboProductId,
                                    time: Date.now()
                                };
                                requestParams.sign = generateSmileSign(requestParams);
                                const resp = await axios.post(
                                    `${SMILE_ONE_DOMAIN}/smilecoin/api/createorder`,
                                    new URLSearchParams(requestParams).toString(),
                                    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
                                );
                                const smileStatus = resp?.data?.status;
                                const smileMsg    = resp?.data?.message ?? '';
                                if (smileStatus !== 200 && smileStatus !== 204) {
                                    throw new Error(`Smile.One: ${smileMsg} (status ${smileStatus})`);
                                }
                                return resp.data;
                            });
                            orderResponses.push({ status: data.status, order_id: data.order_id, price: data.price, api: 'smile' });
                        }

                    } else if (apiProvider === 'moogold') {
                        if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
                            throw new Error('Moogold credentials not configured');
                        }
                        const path = 'order/create_order';
                        for (const comboProductId of combo) {
                            const data = await callWithRetry(async () => {
                                const timestamp = Math.floor(Date.now() / 1000);
                                const payload = JSON.stringify({
                                    path,
                                    data: { 'category': '1', 'product-id': comboProductId, 'quantity': 1, 'User ID': userid, 'Server ID': zoneid }
                                });
                                const STRING_TO_SIGN = payload + timestamp + path;
                                const auth = crypto.createHmac('sha256', MOOGOLD_SECRET_KEY).update(STRING_TO_SIGN).digest('hex');
                                const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');
                                const resp = await axios.post(
                                    `https://moogold.com/wp-json/v1/api/${path}`,
                                    payload,
                                    { headers: { timestamp, auth, Authorization: `Basic ${auth_basic}`, 'Content-Type': 'application/json' } }
                                );
                                const d = resp?.data;
                                if (d?.err_code === '111' || !d?.order_id || d?.status === 'refunded') {
                                    throw new Error(`Moogold: err_code=${d?.err_code}`);
                                }
                                return d;
                            });
                            orderResponses.push({ api: 'moogold', order_id: data.order_id, price: data.total });
                        }

                    } else {
                        throw new Error(`Unknown or missing API provider for product: ${lockedOrder.details.product}`);
                    }
                } catch (err) {
                    deliveryError = err;
                }

                // ── 4. Handle delivery failure (including partial) ───────────────────
                if (deliveryError) {
                    const isPartial = orderResponses.length > 0;
                    const action    = isPartial ? 'AUTO_PROCESS_PARTIAL_DELIVERY' : 'AUTO_PROCESS_FAILED';
                    const note      = isPartial
                        ? `PARTIAL DELIVERY: ${orderResponses.length}/${combo.length} items sent. ` +
                          `Delivered: ${JSON.stringify(orderResponses)}. Failed: ${deliveryError.message}`
                        : deliveryError.message;

                    await Order.findByIdAndUpdate(lockedOrder._id, {
                        $set: { status: 'FAILED', 'topup.delivered': 'FAILED', orders: orderResponses },
                        $push: { auditTrail: { actorType: 'SYSTEM', action, fromStatus: 'PROCESSING', toStatus: 'FAILED', note, createdAt: new Date() } }
                    });

                    logger.error(JSON.stringify({
                        type: isPartial ? 'PREORDER_PARTIAL_DELIVERY' : 'PREORDER_AUTO_PROCESS_FAILED',
                        critical: isPartial,
                        orderId: lockedOrder._id,
                        deliveredItems: orderResponses,
                        error: deliveryError.message
                    }));

                    // ── Auto-refund customer wallet ──────────────────────────────────
                    // Guard: only refund once (refundAmount not yet set on this order)
                    try {
                        // Items are delivered in combo order, so first N = delivered
                        const deliveredProductIds = combo.slice(0, orderResponses.length).map(String);
                        const refundAmount = await calculateComboRefund(lockedOrder, deliveredProductIds, combo);

                        if (refundAmount > 0) {
                            const refundClaimed = await Order.findOneAndUpdate(
                                { _id: lockedOrder._id, refundAmount: null },
                                { $set: { refundAmount: parseFloat(refundAmount.toFixed(2)), refundNote: `[Preorder-Auto-Refund] ${note}` } }
                            );
                            if (refundClaimed) {
                                const updatedCustomer = await Customer.findOneAndUpdate(
                                    { _id: lockedOrder.customer_id },
                                    { $inc: { walletBalance: parseFloat(refundAmount.toFixed(2)) } },
                                    { new: true }
                                );
                                logger.info(JSON.stringify({
                                    type: 'PREORDER_REFUND_SUCCESS',
                                    orderId: lockedOrder._id,
                                    customerId: lockedOrder.customer_id,
                                    refundAmount: parseFloat(refundAmount.toFixed(2)),
                                    newWalletBalance: updatedCustomer?.walletBalance
                                }));
                            }
                        }
                    } catch (refundErr) {
                        logger.error(JSON.stringify({
                            type: 'PREORDER_REFUND_ERROR',
                            critical: true,
                            message: 'PREORDER FAILED BUT REFUND ALSO FAILED — ADMIN MANUAL REFUND REQUIRED',
                            orderId: lockedOrder._id,
                            customerId: lockedOrder.customer_id,
                            error: refundErr.message
                        }));
                    }

                    failed++;
                    continue;
                }

                // ── 5. Delivery succeeded — update DB to COMPLETED (with retry) ───────
                let dbUpdateSuccess = false;
                try {
                    await callWithRetry(async () => {
                        await Order.findByIdAndUpdate(lockedOrder._id, {
                            $set: { status: 'COMPLETED', 'topup.delivered': 'COMPLETED', orders: orderResponses },
                            $push: {
                                auditTrail: {
                                    actorType: 'SYSTEM',
                                    action: 'AUTO_PROCESSED',
                                    fromStatus: 'PROCESSING',
                                    toStatus: 'COMPLETED',
                                    note: 'Preorder delivered at scheduled time',
                                    createdAt: new Date()
                                }
                            }
                        });
                    }, 3, 1000);
                    dbUpdateSuccess = true;
                } catch (dbErr) {
                    // CRITICAL: diamonds were sent but DB still shows PROCESSING.
                    // Do NOT mark FAILED (would be wrong). Admin must manually complete.
                    logger.error(JSON.stringify({
                        type: 'PREORDER_DB_UPDATE_FAILED_AFTER_DELIVERY',
                        critical: true,
                        message: 'DIAMONDS DELIVERED BUT ORDER NOT MARKED COMPLETED — ADMIN FIX REQUIRED',
                        orderId: lockedOrder._id,
                        customerId: lockedOrder.customer_id,
                        deliveredOrders: orderResponses,
                        error: dbErr.message
                    }));
                }

                // Count as processed regardless — diamonds were delivered
                processed++;
                logger.info(JSON.stringify({
                    type: 'PREORDER_AUTO_PROCESSED',
                    orderId: lockedOrder._id,
                    customerId: lockedOrder.customer_id,
                    dbUpdateSuccess
                }));

            } catch (error) {
                failed++;
                // Unexpected error (e.g. DB down during lock step)
                const targetId = lockedOrder?._id || preorder._id;
                await Order.findByIdAndUpdate(targetId, {
                    $set: { status: 'FAILED', 'topup.delivered': 'FAILED' },
                    $push: {
                        auditTrail: {
                            actorType: 'SYSTEM',
                            action: 'AUTO_PROCESS_FAILED',
                            fromStatus: 'PROCESSING',
                            toStatus: 'FAILED',
                            note: error.message,
                            createdAt: new Date()
                        }
                    }
                }).catch(() => {});
                logger.error(JSON.stringify({
                    type: 'PREORDER_AUTO_PROCESS_FAILED',
                    orderId: preorder._id,
                    error: error.message
                }));
            }
        }

        return res.status(200).json({
            message: 'Preorder auto-processing completed',
            total: readyPreorders.length,
            processed,
            failed
        });
    } catch (error) {
        logger.error(JSON.stringify({ type: 'AUTO_PROCESS_PREORDERS_ERROR', error: error.message }));
        return res.status(500).json({ error: 'Failed to auto-process preorders' });
    }
};

// Get preorder analytics (admin)
exports.getPreorderAnalytics = async (req, res) => {
    try {
        const { gameCode, status } = req.query;

        let matchStage = { flowType: 'PREORDER' };
        if (gameCode) matchStage['game.code'] = gameCode.toLowerCase();
        if (status) matchStage.status = status;

        const stats = await Order.aggregate([
            { $match: matchStage },
            {
                $group: {
                    _id: '$status',
                    count: { $sum: 1 },
                    totalValue: { $sum: '$details.price' }
                }
            }
        ]);

        const totalPreorders = await Order.countDocuments({ flowType: 'PREORDER' });
        const totalValue = await Order.aggregate([
            { $match: { flowType: 'PREORDER' } },
            { $group: { _id: null, total: { $sum: '$details.price' } } }
        ]);

        return res.status(200).json({
            totalPreorders,
            totalValue: totalValue[0]?.total || 0,
            breakdown: stats
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_PREORDER_ANALYTICS_ERROR',
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch analytics' });
    }
};
