const qs = require('qs');
const axios = require('axios');
const crypto = require('crypto');
const Product = require('../models/Product');
const Pack = require('../models/Pack');
const Order = require('../models/Order');
const Customer = require('../models/Customer');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');
const processSmileBalance = require('../services/smile');
const processMoogoldBalance = require('../services/moogold');
const { autoRefund, calculateComboRefund } = require('../services/refund');
const { isWeeklyLimitError, WEEKLY_LIMIT_USER_MESSAGE } = require('../services/weeklyLimitBreaker');
const logger = require('../utils/logger');
const getMLAccount = require('../utils/get-ml-account');
const countryData = require('../data/country-data');
const codeToNameMap = Object.fromEntries(
    Object.entries(countryData).map(([name, code]) => [code, name])
);

const comboMap = {
    22590: '50+50',
    22591: '150+150',
    22592: '250+250',
    22593: '500+500',
    16642: 'Weekly Diamond Pass',
    26555: 'Weekly Elite Bundle',
    26556: 'Monthly Epic Bundle'
};

function validateEligiblePack({ name, combo, eligiblePacks }) {
    const comboId = combo?.[0];
    const packId = comboMap[comboId];

    if (!eligiblePacks?.length || !packId) {
        return { ok: true };
    }

    const isFirstDiamondPack = ['50+50', '150+150', '250+250', '500+500'].includes(packId);

    const shouldValidate = isFirstDiamondPack ? name?.includes('First') : true;

    if (shouldValidate) {
        const packEligibility = eligiblePacks.find(p => p.id === packId);

        if (!packEligibility?.eligible) {
            return { ok: false };
        }
    }

    return { ok: true };
}

const USER_CLIENT_URL = process.env.USER_CLIENT_URL;

exports.orderWalletTopup = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    let { amount } = req.body;

    if (!amount) return res.status(400).json({ error: 'Amount is required' });
    amount = Number(amount).toFixed(2);
    if (isNaN(amount) || amount < 100) {
        return res.status(400).json({ error: 'Minimum topup amount is ₹100' });
    }

    try {
        const orderResponse = await axios.post(
            `${PG_URL}/api/create-order`,
            qs.stringify({
                user_token: PG_TOKEN,
                amount
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        if (!orderResponse.data.status) {
            return res.status(400).json({ error: 'Failed to create QR code' });
        }

        const paymentResponse = await axios.get(orderResponse.data.result.payment_url);
        const html = paymentResponse.data;

        const qrMatch = html.match(/src=["'](https:\/\/api\.qrserver\.com\/[^"']+)["']/i);
        const postUrlMatch = html.match(/url\s*:\s*['"](https?:\/\/[^'"]*payment-status[^'"]*)['"]/i);
        const upiIntentMatch = html.match(/window\.location\.href=['"](paytmmp:\/\/[^'"]+)['"]/i);
        const tnMatch = upiIntentMatch?.[1]?.match(/(?:[?&])tn=([^&]+)/);
        const logoMatch = html.match(/<div\s+class=["']qr-overlay["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']+)["']/i);

        if (qrMatch[1] && postUrlMatch[1] && upiIntentMatch[1] && tnMatch?.[1]) {
            const newOrder = new Order({
                customer_id,
                type: 'wallet',
                status: 'PENDING',
                topup: null,
                details: {
                    item: `₹${amount} Wallet Topup`,
                    price: amount
                },
                gateway: {
                    order_id: orderResponse.data.result.orderId,
                    verify_url: postUrlMatch[1],
                    byte_id: tnMatch[1]
                }
            });
            await newOrder.save();

            return res.status(200).json({
                order_id: orderResponse.data.result.orderId,
                svg: qrMatch[1],
                intent: upiIntentMatch[1],
                logo: logoMatch?.[1] || null,
                price: amount
            });
        }
        else {
            return res.status(400).json({ error: 'Failed to fetch QR code' });
        }
    }
    catch (error) {
        return res.status(500).json({ error: error?.response?.data?.error || 'Internal Server Error' });
    }
}

exports.verifyWalletTopup = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const { order_id } = req.query;
    if (!order_id) return res.status(400).json({ message: 'Order ID is required' });

    let order = await Order.findOne({ 'gateway.order_id': order_id });
    if (!order) return res.status(400).json({ message: 'Order not found' });

    if (order.customer_id.toString() !== req.customer._id.toString()) {
        return res.status(403).json({ error: 'Unauthorized' });
    }

    if (order.status === 'PROCESSING') {
        return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
    }
    if (order.status !== 'PENDING') {
        return res.status(400).json({ error: `ALREADY_${order.status}` });
    }

    try {
        await axios.post(
            order.gateway.verify_url,
            qs.stringify({
                byte_order_status: order.gateway.byte_id
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        const paymentResponse = await axios.post(
            `${PG_URL}/api/check-order-status`,
            qs.stringify({
                user_token: PG_TOKEN,
                order_id: order_id
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        if (paymentResponse.data.status && paymentResponse.data.result.status === 'SUCCESS') {
            // Atomic lock: PENDING → PROCESSING (prevents double wallet credit on concurrent verify calls)
            const lockedWalletOrder = await Order.findOneAndUpdate(
                { _id: order._id, status: 'PENDING' },
                { $set: { status: 'PROCESSING' } },
                { new: true }
            );
            if (!lockedWalletOrder) {
                return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
            }

            if (Number(lockedWalletOrder.details.price).toFixed(2) !== Number(paymentResponse.data.result.amount).toFixed(2)) {
                lockedWalletOrder.status = 'FAILED';
                lockedWalletOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedWalletOrder.gateway.price = paymentResponse.data.result.amount;
                await lockedWalletOrder.save();

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=AMOUNT_UNEQUAL`
                });
            }

            let customer = await Customer.findById(lockedWalletOrder.customer_id);
            customer.walletBalance += lockedWalletOrder.details.price;
            await customer.save();

            lockedWalletOrder.status = 'COMPLETED';
            lockedWalletOrder.gateway.utr = paymentResponse.data.result.utr;
            lockedWalletOrder.gateway.price = paymentResponse.data.result.amount;
            await lockedWalletOrder.save();

            return res.status(200).json({ message: 'Money added to your wallet' });
        }
        else if (paymentResponse.data.status && paymentResponse.data.result.status === 'PENDING') {
            return res.status(200).json({
                status: 'PENDING',
                message: 'Payment Pending...'
            });
        }
        else {
            order.status = 'FAILED';
            order.topup.delivered = 'FAILED';
            await order.save();

            return res.status(200).json({
                status: 'FAILED',
                redirect_url: `${USER_CLIENT_URL}/order-status?status=FAILED`
            });
        }
    }
    catch (error) {
        return res.status(500).json({ error: error?.response?.data?.error || 'Internal Server Error' });
    }
}

exports.cancelWalletTopup = async (req, res) => {
    const { order_id } = req.query;
    if (!order_id) return res.status(400).json({ error: 'Order ID is required' });

    try {
        let order = await Order.findOne({ 'gateway.order_id': order_id });
        if (!order) return res.status(400).json({ error: 'Order not found' });

        if (order.customer_id.toString() !== req.customer._id.toString()) {
            return res.status(403).json({ error: 'Unauthorized' });
        }

        order.status = 'CANCELLED';
        await order.save();

        return res.status(200).json({ message: 'Order cancelled successfully!' });
    }
    catch (error) {
        return res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.orderSmileML = async (req, res) => {
    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    const { userid, zoneid, product, name, combo, price } = req.body;

    if (!userid) return res.status(400).json({ error: 'User ID is required' });
    else if (!zoneid) return res.status(400).json({ error: 'Server ID is required' });
    else if (!product) return res.status(400).json({ error: 'Product is required' });
    else if (!name) return res.status(400).json({ error: 'Pack name is required' });
    else if (!combo || !combo.length) return res.status(400).json({ error: 'Pack combo is required' });
    else if (!price) return res.status(400).json({ error: 'Pack price is required' });

    const productInfo = await Product.findOne({
        api: 'provider-1',
        href: new RegExp(`^${product}(?:/|$)`, 'i')
    });
    if (!productInfo?.packName) return res.status(404).json({ error: 'Product not allowed' });

    const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
    const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });

    const mlAllPacks = allPacks?.packs ?? [];
    const mlAllowedPacks = allowedPacks?.packs ?? [];

    if (!mlAllowedPacks.some(pack => JSON.stringify(pack.combo) === JSON.stringify(combo))) {
        return res.status(400).json({ error: 'This pack is not allowed for this product' });
    }

    const matchingPack = mlAllPacks.find(pack => pack.name === name && JSON.stringify(pack.combo) === JSON.stringify(combo));
    if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
    if (parseFloat(req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price) !== parseFloat(price)) {
        return res.status(400).json({ error: 'Invalid price' });
    }

    const accountData = await getMLAccount(userid, zoneid);
    if (!accountData) {
        return res.status(400).json({
            error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.',
        });
    }

    const { countryCode: country, eligiblePacks } = accountData;

    const validation = validateEligiblePack({ name, combo, eligiblePacks });
    if (!validation.ok) {
        return res.status(400).json({ error: 'Not available at the moment for your account' });
    }

    const href = productInfo.href.toLowerCase();

    if (href.includes('global')) {
        const disallowedCountries = ['PH', 'ID', 'MY', 'SG', 'RU'];
        if (disallowedCountries.includes(country)) {
            const countryName = codeToNameMap[country] || country;
            return res.status(400).json({
                error: `This topup is not available for ${countryName} account`,
            });
        }
    }
    else {
        const regionRestrictions = {
            philippine: ['PH'],
            indonesia: ['ID'],
            malaysia: ['MY'],
            singapore: ['SG'],
        };

        for (const [key, allowedCountries] of Object.entries(regionRestrictions)) {
            if (href.includes(key) && !allowedCountries.includes(country)) {
                const allowedCountryName = codeToNameMap[allowedCountries[0]] || allowedCountries[0];
                return res.status(400).json({
                    error: `This topup is available only for ${allowedCountryName} account`,
                });
            }
        }
    }

    let amount = Number(price);

    if (!req.customer?.isReseller) {
        const validDiscount = req.customer?.discount > 0 && req.customer?.discount <= 99;
        if (validDiscount) {
            const discountAmount = amount * (req.customer.discount / 100);
            if (amount - discountAmount >= 1) {
                amount = Math.round(amount - discountAmount);
            }
        }
    }

    let customer = await Customer.findById(customer_id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    if (customer.walletBalance < amount) {
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    // ── Create order & atomically deduct wallet ───────────────────────────────
    let order = new Order({
        customer_id,
        type: 'wallet',
        status: 'PENDING',
        topup: {
            user_id: userid,
            server_id: zoneid,
            items: combo
        },
        details: {
            product,
            item: name,
            price: amount
        }
    });
    await order.save();

    // Atomic deduction with $gte guard — prevents double-spend under concurrent requests
    const deductedSmile = await Customer.findOneAndUpdate(
        { _id: customer_id, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true }
    );
    if (!deductedSmile) {
        order.status = 'CANCELLED';
        await order.save();
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    // Track which combo items were successfully delivered (for partial refund)
    const deliveredItems = [];
    const orderResponses = [];

    try {
        for (let i = 0; i < combo.length; i++) {
            const comboProductId = combo[i];

            const requestParams = {
                email: SMILE_ONE_EMAIL,
                uid: SMILE_ONE_UID,
                userid,
                zoneid,
                product,
                productid: comboProductId,
                time: Date.now()
            };
            requestParams.sign = generateSmileSign(requestParams);

            const smileResponse = await axios.post(
                `${SMILE_ONE_DOMAIN}/smilecoin/api/createorder`,
                new URLSearchParams(requestParams).toString(),
                { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
            );

            const status = smileResponse?.data?.status;
            const smileMessage = smileResponse?.data?.message ?? '';
            const isLimitError = isWeeklyLimitError(status, smileMessage);

            if (isLimitError || (status !== 200 && status !== 204)) {
                logger.error(JSON.stringify({
                    type: 'SMILE_ORDER_FAILED',
                    message: isLimitError ? 'Smile weekly limit reached' : 'Smile order failed',
                    orderId: order._id,
                    customerId: customer_id,
                    comboProductId,
                    smileStatus: status,
                    smileMessage,
                    deliveredSoFar: deliveredItems.length,
                    totalComboItems: combo.length
                }));

                // Calculate refund: full if 0 delivered, partial if some delivered
                const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
                const refundNote = isLimitError
                    ? `[Weekly-Limit-Refund] Item ${comboProductId} hit weekly limit. Delivered: [${deliveredItems.join(', ')}], Failed: [${combo.slice(i).join(', ')}]`
                    : `[Auto-Refund] Smile order failed at item ${i + 1}/${combo.length} (status: ${status}). Delivered: [${deliveredItems.join(', ')}]`;

                // Save failure state (for audit trail)
                order.topup.delivered = isLimitError ? 'LIMIT_REACHED' : 'FAILED';
                order.orders = orderResponses;
                await order.save();

                await autoRefund(order, refundAmount, refundNote);

                // Return response in the same 200-with-status format the frontend expects.
                // For limit errors, include the MaxOut message so the frontend can show it.
                return res.status(200).json({
                    status: 'FAILED',
                    message: isLimitError ? WEEKLY_LIMIT_USER_MESSAGE : null,
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=${isLimitError ? 'LIMIT_REACHED' : 'FAILED'}`
                });
            }

            // Item delivered successfully
            deliveredItems.push(comboProductId);
            orderResponses.push({
                status,
                order_id: smileResponse?.data?.order_id,
                price: smileResponse?.data?.price,
                api: 'smile'
            });
        }

        // ── All combo items delivered ─────────────────────────────────────────
        order.status = 'COMPLETED';
        order.topup.delivered = 'COMPLETED';
        order.orders = orderResponses;
        await order.save();

        // Referral reward
        const purchasingCustomer = await Customer.findById(order.customer_id);
        if (purchasingCustomer && purchasingCustomer.referredBy) {
            let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
            if (referrer) {
                const referralReward = parseFloat(((order.details.price * 0.20) * 0.05).toFixed(2));

                referrer.walletBalance += referralReward;
                await referrer.save();

                const newOrder = new Order({
                    customer_id: referrer._id,
                    type: 'wallet',
                    status: 'REWARD',
                    details: {
                        item: `Referral Reward for Order ${order._id}`,
                        price: referralReward
                    }
                });
                await newOrder.save();
            }
        }

        setImmediate(() => processSmileBalance(order._id));

        return res.status(200).json({
            status: 'COMPLETED',
            redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${order.details.item}`
        });
    }
    catch (error) {
        // ── Unexpected exception — always refund to protect customer ─────────
        logger.error(JSON.stringify({
            type: 'SMILE_ORDER_EXCEPTION',
            message: 'Unexpected error during Smile order — triggering full refund',
            orderId: order._id,
            customerId: customer_id,
            deliveredSoFar: deliveredItems.length,
            error: error.message
        }));

        const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
        await autoRefund(
            order,
            refundAmount,
            `[Exception-Refund] Unexpected error at item ${deliveredItems.length + 1}/${combo.length}: ${error.message}`
        );

        return res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.orderMoogoldML = async (req, res) => {
    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    const { userid, zoneid, product, name, combo, price } = req.body;

    if (!userid) return res.status(400).json({ error: 'User ID is required' });
    else if (!zoneid) return res.status(400).json({ error: 'Server ID is required' });
    else if (!product) return res.status(400).json({ error: 'Product is required' });
    else if (!name) return res.status(400).json({ error: 'Pack name is required' });
    else if (!combo || !combo.length) return res.status(400).json({ error: 'Pack combo is required' });
    else if (!price) return res.status(400).json({ error: 'Pack price is required' });

    const productInfo = await Product.findOne({
        api: 'provider-2',
        product_id: product
    });
    if (!productInfo?.packName) return res.status(404).json({ error: 'Product not allowed' });

    const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
    const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });

    const mlAllPacks = allPacks?.packs ?? [];
    const mlAllowedPacks = allowedPacks?.packs ?? [];

    if (!mlAllowedPacks.some(pack => JSON.stringify(pack.combo) === JSON.stringify(combo))) {
        return res.status(400).json({ error: 'This pack is not allowed for this product' });
    }

    const matchingPack = mlAllPacks.find(pack => pack.name === name && JSON.stringify(pack.combo) === JSON.stringify(combo));
    if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
    if (parseFloat(req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price) !== parseFloat(price)) {
        return res.status(400).json({ error: 'Invalid price' });
    }

    const accountData = await getMLAccount(userid, zoneid);
    if (!accountData) {
        return res.status(400).json({
            error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.',
        });
    }

    const { countryCode: country } = accountData;

    const href = productInfo.href.toLowerCase();

    if (href.includes('global')) {
        const disallowedCountries = ['PH', 'ID', 'MY', 'SG', 'RU'];
        if (disallowedCountries.includes(country)) {
            const countryName = codeToNameMap[country] || country;
            return res.status(400).json({
                error: `This topup is not available for ${countryName} account`,
            });
        }
    }
    else {
        const regionRestrictions = {
            philippine: ['PH'],
            indonesia: ['ID'],
            malaysia: ['MY'],
            singapore: ['SG'],
        };

        for (const [key, allowedCountries] of Object.entries(regionRestrictions)) {
            if (href.includes(key) && !allowedCountries.includes(country)) {
                const allowedCountryName = codeToNameMap[allowedCountries[0]] || allowedCountries[0];
                return res.status(400).json({
                    error: `This topup is available only for ${allowedCountryName} account`,
                });
            }
        }
    }

    let amount = Number(price);

    if (!req.customer?.isReseller) {
        const validDiscount = req.customer?.discount > 0 && req.customer?.discount <= 99;
        if (validDiscount) {
            const discountAmount = amount * (req.customer.discount / 100);
            if (amount - discountAmount >= 1) {
                amount = Math.round(amount - discountAmount);
            }
        }
    }

    let customer = await Customer.findById(customer_id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    if (customer.walletBalance < amount) {
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    let order = new Order({
        customer_id,
        type: 'wallet',
        status: 'PENDING',
        topup: {
            user_id: userid,
            server_id: zoneid,
            items: combo
        },
        details: {
            product,
            item: name,
            price: amount
        }
    });
    await order.save();

    // Atomic deduction with $gte guard — prevents double-spend under concurrent requests
    const deductedMoogoldML = await Customer.findOneAndUpdate(
        { _id: customer_id, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true }
    );
    if (!deductedMoogoldML) {
        order.status = 'CANCELLED';
        await order.save();
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    // Track delivered items for partial refund
    const deliveredItems = [];
    const orderResponses = [];

    try {
        const path = 'order/create_order';

        for (let i = 0; i < combo.length; i++) {
            const timestamp = Math.floor(Date.now() / 1000);
            const payload = JSON.stringify({
                path,
                data: {
                    'category': '1',
                    'product-id': combo[i],
                    'quantity': 1,
                    'User ID': userid,
                    'Server ID': zoneid
                }
            });

            const STRING_TO_SIGN = payload + timestamp + path;
            const auth = crypto
                .createHmac('sha256', MOOGOLD_SECRET_KEY)
                .update(STRING_TO_SIGN)
                .digest('hex');
            const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');

            const orderResponse = await axios.post(
                `https://moogold.com/wp-json/v1/api/${path}`,
                payload,
                {
                    headers: {
                        timestamp,
                        auth,
                        Authorization: `Basic ${auth_basic}`,
                        'Content-Type': 'application/json'
                    }
                }
            );

            const data = orderResponse?.data;

            if (data?.err_code === '111' || !data?.order_id || data?.status === 'refunded') {
                logger.error(JSON.stringify({
                    type: 'MOOGOLD_ORDER_FAILED',
                    message: 'Moogold order failed',
                    orderId: order._id,
                    customerId: customer_id,
                    comboItem: combo[i],
                    errCode: data?.err_code,
                    deliveredSoFar: deliveredItems.length
                }));

                const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
                order.topup.delivered = 'FAILED';
                order.orders = orderResponses;
                await order.save();

                await autoRefund(
                    order,
                    refundAmount,
                    `[Auto-Refund] Moogold failed at item ${i + 1}/${combo.length}. Delivered: [${deliveredItems.join(', ')}]`
                );

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=FAILED`
                });
            }

            deliveredItems.push(combo[i]);
            orderResponses.push({
                api: 'moogold',
                order_id: data.order_id,
                price: data.total
            });
        }

        order.status = 'COMPLETED';
        order.topup.delivered = 'COMPLETED';
        order.orders = orderResponses;
        await order.save();

        const purchasingCustomer = await Customer.findById(order.customer_id);
        if (purchasingCustomer && purchasingCustomer.referredBy) {
            let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
            if (referrer) {
                const referralReward = parseFloat(((order.details.price * 0.20) * 0.05).toFixed(2));

                referrer.walletBalance += referralReward;
                await referrer.save();

                const newOrder = new Order({
                    customer_id: referrer._id,
                    type: 'wallet',
                    status: 'REWARD',
                    details: {
                        item: `Referral Reward for Order ${order._id}`,
                        price: referralReward
                    }
                });
                await newOrder.save();
            }
        }

        setImmediate(() => processMoogoldBalance(order._id));

        return res.status(200).json({
            status: 'COMPLETED',
            redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${order.details.item}`
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'MOOGOLD_ORDER_EXCEPTION',
            message: 'Unexpected error during Moogold ML order — triggering refund',
            orderId: order._id,
            customerId: customer_id,
            deliveredSoFar: deliveredItems.length,
            error: error.message
        }));

        const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
        await autoRefund(
            order,
            refundAmount,
            `[Exception-Refund] Moogold ML error at item ${deliveredItems.length + 1}/${combo.length}: ${error.message}`
        );

        return res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.orderMoogoldOtherProduct = async (req, res) => {
    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    const { user, product, name, combo, price } = req.body;

    let parsedUser;
    try {
        parsedUser = JSON.parse(user);
        if (!Array.isArray(parsedUser)) throw new Error('Invalid format');
    } catch {
        return res.status(400).json({ error: 'Invalid user data format' });
    }
    for (const [key, value] of parsedUser) {
        if (!value || value.trim() === '') {
            return res.status(400).json({ error: `${key} is required` });
        }
    }

    if (!product) return res.status(400).json({ error: 'Product is required' });
    else if (!name) return res.status(400).json({ error: 'Pack name is required' });
    else if (!combo || !combo.length) return res.status(400).json({ error: 'Pack combo is required' });
    else if (!price) return res.status(400).json({ error: 'Pack price is required' });

    const productInfo = await Product.findOne({
        api: 'provider-2',
        product_id: product
    });
    if (!productInfo?.packName) return res.status(404).json({ error: 'Product not allowed' });

    const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
    const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });

    const mlAllPacks = allPacks?.packs ?? [];
    const mlAllowedPacks = allowedPacks?.packs ?? [];

    if (!mlAllowedPacks.some(pack => JSON.stringify(pack.combo) === JSON.stringify(combo))) {
        return res.status(400).json({ error: 'This pack is not allowed for this product' });
    }

    const matchingPack = mlAllPacks.find(pack => pack.name === name && JSON.stringify(pack.combo) === JSON.stringify(combo));
    if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
    if (parseFloat(req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price) !== parseFloat(price)) {
        return res.status(400).json({ error: 'Invalid price' });
    }

    let amount = Number(price);

    if (!req.customer?.isReseller) {
        const validDiscount = req.customer?.discount > 0 && req.customer?.discount <= 99;
        if (validDiscount) {
            const discountAmount = amount * (req.customer.discount / 100);
            if (amount - discountAmount >= 1) {
                amount = Math.round(amount - discountAmount);
            }
        }
    }

    let customer = await Customer.findById(customer_id);
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    if (customer.walletBalance < amount) {
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    let order = new Order({
        customer_id,
        type: 'wallet',
        status: 'PENDING',
        topup: {
            user,
            items: combo
        },
        details: {
            product,
            item: name,
            price: amount
        }
    });
    await order.save();

    // Atomic deduction with $gte guard — prevents double-spend under concurrent requests
    const deductedMoogoldOther = await Customer.findOneAndUpdate(
        { _id: customer_id, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true }
    );
    if (!deductedMoogoldOther) {
        order.status = 'CANCELLED';
        await order.save();
        return res.status(400).json({ success: false, error: 'Not enough wallet balance' });
    }

    // Track delivered items for partial refund
    const deliveredItems = [];
    const orderResponses = [];

    try {
        const userObj = Object.fromEntries(parsedUser);
        const path = 'order/create_order';

        for (let i = 0; i < combo.length; i++) {
            const timestamp = Math.floor(Date.now() / 1000);
            const payload = JSON.stringify({
                path,
                data: {
                    'category': '1',
                    'product-id': combo[i],
                    'quantity': 1,
                    ...userObj
                }
            });

            const STRING_TO_SIGN = payload + timestamp + path;
            const auth = crypto
                .createHmac('sha256', MOOGOLD_SECRET_KEY)
                .update(STRING_TO_SIGN)
                .digest('hex');
            const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');

            const orderResponse = await axios.post(
                `https://moogold.com/wp-json/v1/api/${path}`,
                payload,
                {
                    headers: {
                        timestamp,
                        auth,
                        Authorization: `Basic ${auth_basic}`,
                        'Content-Type': 'application/json'
                    }
                }
            );

            const data = orderResponse?.data;

            if (data?.err_code === '111' || !data?.order_id || data?.status === 'refunded') {
                logger.error(JSON.stringify({
                    type: 'MOOGOLD_OTHER_ORDER_FAILED',
                    message: 'Moogold other product order failed',
                    orderId: order._id,
                    customerId: customer_id,
                    comboItem: combo[i],
                    errCode: data?.err_code,
                    deliveredSoFar: deliveredItems.length
                }));

                const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
                order.topup.delivered = 'FAILED';
                order.orders = orderResponses;
                await order.save();

                await autoRefund(
                    order,
                    refundAmount,
                    `[Auto-Refund] Moogold failed at item ${i + 1}/${combo.length}. Delivered: [${deliveredItems.join(', ')}]`
                );

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=FAILED`
                });
            }

            deliveredItems.push(combo[i]);
            orderResponses.push({
                api: 'moogold',
                order_id: data.order_id,
                price: data.total
            });
        }

        order.status = 'COMPLETED';
        order.topup.delivered = 'COMPLETED';
        order.orders = orderResponses;
        await order.save();

        const purchasingCustomer = await Customer.findById(order.customer_id);
        if (purchasingCustomer && purchasingCustomer.referredBy) {
            let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
            if (referrer) {
                const referralReward = parseFloat(((order.details.price * 0.20) * 0.05).toFixed(2));

                referrer.walletBalance += referralReward;
                await referrer.save();

                const newOrder = new Order({
                    customer_id: referrer._id,
                    type: 'wallet',
                    status: 'REWARD',
                    details: {
                        item: `Referral Reward for Order ${order._id}`,
                        price: referralReward
                    }
                });
                await newOrder.save();
            }
        }

        setImmediate(() => processMoogoldBalance(order._id));

        return res.status(200).json({
            status: 'COMPLETED',
            redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${order.details.item}`
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'MOOGOLD_OTHER_ORDER_EXCEPTION',
            message: 'Unexpected error during Moogold other product order — triggering refund',
            orderId: order._id,
            customerId: customer_id,
            deliveredSoFar: deliveredItems.length,
            error: error.message
        }));

        const refundAmount = await calculateComboRefund(order, deliveredItems, combo);
        await autoRefund(
            order,
            refundAmount,
            `[Exception-Refund] Moogold other product error at item ${deliveredItems.length + 1}/${combo.length}: ${error.message}`
        );

        return res.status(500).json({ error: 'Internal Server Error' });
    }
}
