const qs = require('qs');
const axios = require('axios');
const crypto = require('crypto');
const Order = require('../models/Order');
const Customer = require('../models/Customer');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');
const processSmileBalance = require('../services/smile');
const processMoogoldBalance = require('../services/moogold');
const { isWeeklyLimitError } = require('../services/weeklyLimitBreaker');
const logger = require('../utils/logger');

const USER_CLIENT_URL = process.env.USER_CLIENT_URL;

// Retry helper: retries `fn` up to `maxAttempts` times with exponential back-off
async function callWithRetry(fn, maxAttempts = 3, baseDelayMs = 500) {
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

exports.verifySmileMLOrder = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const { order_id } = req.query;
    if (!order_id) return res.status(400).json({ message: 'Order ID is required' });

    let order = await Order.findOne({ 'gateway.order_id': order_id });
    if (!order) return res.status(400).json({ message: 'Order not found' });

    if (order.status === 'PROCESSING') {
        return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
    }
    if (order.status !== 'PENDING') {
        return res.status(200).json({
            status: order.status,
            redirect_url: `${USER_CLIENT_URL}/order-status?status=ALREADY_${order.status}`
        });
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
            // Atomic lock: PENDING → PROCESSING (prevents duplicate delivery on concurrent verify calls)
            const lockedOrder = await Order.findOneAndUpdate(
                { _id: order._id, status: 'PENDING' },
                { $set: { status: 'PROCESSING' } },
                { new: true }
            );
            if (!lockedOrder) {
                return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
            }

            if (Number(lockedOrder.details.price).toFixed(2) !== Number(paymentResponse.data.result.amount).toFixed(2)) {
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                await lockedOrder.save();

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=AMOUNT_UNEQUAL`
                });
            }

            const combo = lockedOrder.topup.items;
            const userid = lockedOrder.topup.user_id;
            const zoneid = lockedOrder.topup.server_id;
            const product = lockedOrder.details.product;

            try {
                const orderResponses = [];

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
                            type: 'VERIFY_SMILE_ORDER_FAILED',
                            message: isLimitError ? 'Smile weekly limit reached during verify' : 'Smile order failed during verify',
                            orderId: lockedOrder._id,
                            comboProductId,
                            smileStatus: status,
                            smileMessage
                        }));

                        // Log partial delivery if some combo items were already sent
                        if (orderResponses.length > 0) {
                            logger.error(JSON.stringify({
                                type: 'VERIFY_SMILE_PARTIAL_DELIVERY',
                                critical: true,
                                message: `PARTIAL DELIVERY: ${orderResponses.length}/${combo.length} items sent — ADMIN FIX REQUIRED`,
                                orderId: lockedOrder._id,
                                deliveredItems: orderResponses,
                                failedProductId: comboProductId
                            }));
                        }

                        lockedOrder.status = 'FAILED';
                        lockedOrder.topup.delivered = isLimitError ? 'LIMIT_REACHED' : 'FAILED';
                        lockedOrder.orders = orderResponses;
                        lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                        lockedOrder.gateway.price = paymentResponse.data.result.amount;
                        await lockedOrder.save();

                        return res.status(200).json({
                            status: 'FAILED',
                            redirect_url: `${USER_CLIENT_URL}/order-status?status=${isLimitError ? 'LIMIT_REACHED' : 'FAILED'}`
                        });
                    }

                    orderResponses.push({
                        status,
                        order_id: smileResponse?.data?.order_id,
                        price: smileResponse?.data?.price,
                        api: 'smile'
                    });
                }

                lockedOrder.status = 'COMPLETED';
                lockedOrder.topup.delivered = 'COMPLETED';
                lockedOrder.orders = orderResponses;
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                // Retry DB update — if save fails after 3 attempts, diamonds were still delivered
                try {
                    await callWithRetry(() => lockedOrder.save(), 3, 500);
                } catch (saveErr) {
                    logger.error(JSON.stringify({
                        type: 'VERIFY_DB_UPDATE_FAILED_AFTER_DELIVERY',
                        critical: true,
                        message: 'DIAMONDS DELIVERED BUT ORDER NOT MARKED COMPLETED — ADMIN FIX REQUIRED',
                        orderId: lockedOrder._id,
                        deliveredOrders: orderResponses,
                        error: saveErr.message
                    }));
                    return res.status(200).json({
                        status: 'COMPLETED',
                        redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                    });
                }

                const purchasingCustomer = await Customer.findById(lockedOrder.customer_id);
                if (purchasingCustomer && purchasingCustomer.referredBy) {
                    let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
                    if (referrer) {
                        const referralReward = parseFloat(((lockedOrder.details.price * 0.20) * 0.05).toFixed(2));

                        referrer.walletBalance += referralReward;
                        await referrer.save();

                        const newOrder = new Order({
                            customer_id: referrer._id,
                            type: 'wallet',
                            status: 'REWARD',
                            details: {
                                item: `Referral Reward for Order ${lockedOrder._id}`,
                                price: referralReward
                            }
                        });
                        await newOrder.save();
                    }
                }

                setImmediate(() => processSmileBalance(lockedOrder._id));

                return res.status(200).json({
                    status: 'COMPLETED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                });
            }
            catch (error) {
                logger.error(JSON.stringify({
                    type: 'VERIFY_SMILE_ORDER_EXCEPTION',
                    message: 'Unexpected error during Smile verify order',
                    orderId: lockedOrder._id,
                    error: error.message
                }));
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                await lockedOrder.save();
                return res.status(500).json({ error: 'Internal Server Error' });
            }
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

exports.verifyMoogoldMLOrder = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const { order_id } = req.query;
    if (!order_id) return res.status(400).json({ message: 'Order ID is required' });

    let order = await Order.findOne({ 'gateway.order_id': order_id });
    if (!order) return res.status(400).json({ message: 'Order not found' });

    if (order.status === 'PROCESSING') {
        return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
    }
    if (order.status !== 'PENDING') {
        return res.status(200).json({
            status: order.status,
            redirect_url: `${USER_CLIENT_URL}/order-status?status=ALREADY_${order.status}`
        });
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
            // Atomic lock: PENDING → PROCESSING (prevents duplicate delivery on concurrent verify calls)
            const lockedOrder = await Order.findOneAndUpdate(
                { _id: order._id, status: 'PENDING' },
                { $set: { status: 'PROCESSING' } },
                { new: true }
            );
            if (!lockedOrder) {
                return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
            }

            if (Number(lockedOrder.details.price).toFixed(2) !== Number(paymentResponse.data.result.amount).toFixed(2)) {
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                await lockedOrder.save();

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=AMOUNT_UNEQUAL`
                });
            }

            const combo = lockedOrder.topup.items;
            const userid = lockedOrder.topup.user_id;
            const zoneid = lockedOrder.topup.server_id;

            try {
                const path = 'order/create_order';
                const orderResponses = [];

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
                            type: 'VERIFY_MOOGOLD_ML_ORDER_FAILED',
                            message: 'Moogold ML order failed during verify',
                            orderId: lockedOrder._id,
                            comboItem: combo[i],
                            errCode: data?.err_code
                        }));

                        // Log partial delivery if some combo items were already sent
                        if (orderResponses.length > 0) {
                            logger.error(JSON.stringify({
                                type: 'VERIFY_MOOGOLD_ML_PARTIAL_DELIVERY',
                                critical: true,
                                message: `PARTIAL DELIVERY: ${orderResponses.length}/${combo.length} items sent — ADMIN FIX REQUIRED`,
                                orderId: lockedOrder._id,
                                deliveredItems: orderResponses,
                                failedComboItem: combo[i]
                            }));
                        }

                        lockedOrder.status = 'FAILED';
                        lockedOrder.topup.delivered = 'FAILED';
                        lockedOrder.orders = orderResponses;
                        lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                        lockedOrder.gateway.price = paymentResponse.data.result.amount;
                        await lockedOrder.save();

                        return res.status(200).json({
                            status: 'FAILED',
                            redirect_url: `${USER_CLIENT_URL}/order-status?status=FAILED`
                        });
                    }

                    orderResponses.push({
                        api: 'moogold',
                        order_id: data.order_id,
                        price: data.total
                    });
                }

                lockedOrder.status = 'COMPLETED';
                lockedOrder.topup.delivered = 'COMPLETED';
                lockedOrder.orders = orderResponses;
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                // Retry DB update — if save fails after 3 attempts, diamonds were still delivered
                try {
                    await callWithRetry(() => lockedOrder.save(), 3, 500);
                } catch (saveErr) {
                    logger.error(JSON.stringify({
                        type: 'VERIFY_DB_UPDATE_FAILED_AFTER_DELIVERY',
                        critical: true,
                        message: 'DIAMONDS DELIVERED BUT ORDER NOT MARKED COMPLETED — ADMIN FIX REQUIRED',
                        orderId: lockedOrder._id,
                        deliveredOrders: orderResponses,
                        error: saveErr.message
                    }));
                    return res.status(200).json({
                        status: 'COMPLETED',
                        redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                    });
                }

                const purchasingCustomer = await Customer.findById(lockedOrder.customer_id);
                if (purchasingCustomer && purchasingCustomer.referredBy) {
                    let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
                    if (referrer) {
                        const referralReward = parseFloat(((lockedOrder.details.price * 0.20) * 0.05).toFixed(2));

                        referrer.walletBalance += referralReward;
                        await referrer.save();

                        const newOrder = new Order({
                            customer_id: referrer._id,
                            type: 'wallet',
                            status: 'REWARD',
                            details: {
                                item: `Referral Reward for Order ${lockedOrder._id}`,
                                price: referralReward
                            }
                        });
                        await newOrder.save();
                    }
                }

                setImmediate(() => processMoogoldBalance(lockedOrder._id));

                return res.status(200).json({
                    status: 'COMPLETED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                });
            }
            catch (error) {
                logger.error(JSON.stringify({
                    type: 'VERIFY_MOOGOLD_ML_ORDER_EXCEPTION',
                    message: 'Unexpected error during Moogold ML verify order',
                    orderId: lockedOrder._id,
                    error: error.message
                }));
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                await lockedOrder.save();
                return res.status(500).json({ error: 'Internal Server Error' });
            }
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

exports.verifyMoogoldOtherProductOrder = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const { order_id } = req.query;
    if (!order_id) return res.status(400).json({ message: 'Order ID is required' });

    let order = await Order.findOne({ 'gateway.order_id': order_id });
    if (!order) return res.status(400).json({ message: 'Order not found' });

    if (order.status === 'PROCESSING') {
        return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
    }
    if (order.status !== 'PENDING') {
        return res.status(200).json({
            status: order.status,
            redirect_url: `${USER_CLIENT_URL}/order-status?status=ALREADY_${order.status}`
        });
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
            // Atomic lock: PENDING → PROCESSING (prevents duplicate delivery on concurrent verify calls)
            const lockedOrder = await Order.findOneAndUpdate(
                { _id: order._id, status: 'PENDING' },
                { $set: { status: 'PROCESSING' } },
                { new: true }
            );
            if (!lockedOrder) {
                return res.status(200).json({ status: 'PENDING', message: 'Payment is being processed, please wait...' });
            }

            if (Number(lockedOrder.details.price).toFixed(2) !== Number(paymentResponse.data.result.amount).toFixed(2)) {
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                await lockedOrder.save();

                return res.status(200).json({
                    status: 'FAILED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=AMOUNT_UNEQUAL`
                });
            }

            const combo = lockedOrder.topup.items;

            let parsedUser = JSON.parse(lockedOrder.topup.user);
            const userObj = Object.fromEntries(parsedUser);

            try {
                const path = 'order/create_order';
                const orderResponses = [];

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
                            type: 'VERIFY_MOOGOLD_OTHER_ORDER_FAILED',
                            message: 'Moogold other product order failed during verify',
                            orderId: lockedOrder._id,
                            comboItem: combo[i],
                            errCode: data?.err_code
                        }));

                        // Log partial delivery if some combo items were already sent
                        if (orderResponses.length > 0) {
                            logger.error(JSON.stringify({
                                type: 'VERIFY_MOOGOLD_OTHER_PARTIAL_DELIVERY',
                                critical: true,
                                message: `PARTIAL DELIVERY: ${orderResponses.length}/${combo.length} items sent — ADMIN FIX REQUIRED`,
                                orderId: lockedOrder._id,
                                deliveredItems: orderResponses,
                                failedComboItem: combo[i]
                            }));
                        }

                        lockedOrder.status = 'FAILED';
                        lockedOrder.topup.delivered = 'FAILED';
                        lockedOrder.orders = orderResponses;
                        lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                        lockedOrder.gateway.price = paymentResponse.data.result.amount;
                        await lockedOrder.save();

                        return res.status(200).json({
                            status: 'FAILED',
                            redirect_url: `${USER_CLIENT_URL}/order-status?status=FAILED`
                        });
                    }

                    orderResponses.push({
                        api: 'moogold',
                        order_id: data.order_id,
                        price: data.total
                    });
                }

                lockedOrder.status = 'COMPLETED';
                lockedOrder.topup.delivered = 'COMPLETED';
                lockedOrder.orders = orderResponses;
                lockedOrder.gateway.utr = paymentResponse.data.result.utr;
                lockedOrder.gateway.price = paymentResponse.data.result.amount;
                // Retry DB update — if save fails after 3 attempts, diamonds were still delivered
                try {
                    await callWithRetry(() => lockedOrder.save(), 3, 500);
                } catch (saveErr) {
                    logger.error(JSON.stringify({
                        type: 'VERIFY_DB_UPDATE_FAILED_AFTER_DELIVERY',
                        critical: true,
                        message: 'DIAMONDS DELIVERED BUT ORDER NOT MARKED COMPLETED — ADMIN FIX REQUIRED',
                        orderId: lockedOrder._id,
                        deliveredOrders: orderResponses,
                        error: saveErr.message
                    }));
                    return res.status(200).json({
                        status: 'COMPLETED',
                        redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                    });
                }

                const purchasingCustomer = await Customer.findById(lockedOrder.customer_id);
                if (purchasingCustomer && purchasingCustomer.referredBy) {
                    let referrer = await Customer.findOne({ referralCode: purchasingCustomer.referredBy });
                    if (referrer) {
                        const referralReward = parseFloat(((lockedOrder.details.price * 0.20) * 0.05).toFixed(2));

                        referrer.walletBalance += referralReward;
                        await referrer.save();

                        const newOrder = new Order({
                            customer_id: referrer._id,
                            type: 'wallet',
                            status: 'REWARD',
                            details: {
                                item: `Referral Reward for Order ${lockedOrder._id}`,
                                price: referralReward
                            }
                        });
                        await newOrder.save();
                    }
                }

                setImmediate(() => processMoogoldBalance(lockedOrder._id));

                return res.status(200).json({
                    status: 'COMPLETED',
                    redirect_url: `${USER_CLIENT_URL}/order-status?status=COMPLETED&item=${lockedOrder.details.item}`
                });
            }
            catch (error) {
                logger.error(JSON.stringify({
                    type: 'VERIFY_MOOGOLD_OTHER_ORDER_EXCEPTION',
                    message: 'Unexpected error during Moogold other product verify order',
                    orderId: lockedOrder._id,
                    error: error.message
                }));
                lockedOrder.status = 'FAILED';
                lockedOrder.topup.delivered = 'FAILED';
                await lockedOrder.save();
                return res.status(500).json({ error: 'Internal Server Error' });
            }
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
        logger.error(JSON.stringify({
            type: 'VERIFY_MOOGOLD_OTHER_ORDER_EXCEPTION',
            message: 'Unexpected error during Moogold other product verify order',
            orderId: order?._id,
            error: error.message
        }));
        return res.status(500).json({ error: error?.response?.data?.error || 'Internal Server Error' });
    }
}
