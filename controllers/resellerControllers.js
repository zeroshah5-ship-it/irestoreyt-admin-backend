const qs = require('qs');
const axios = require('axios');
const Reseller = require('../models/Reseller');
const CacheManager = require('../utils/cache');

function addMonthsSafe(date, months) {
    const d = new Date(date);
    const day = d.getDate();
    d.setMonth(d.getMonth() + months);
    if (d.getDate() < day) d.setDate(0);
    return d;
}

exports.redirectPayment = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).send(`Couldn't process your request at moment. Try again later...'`);
    }

    try {
        const email = req.params.email?.toLowerCase();
        if (!email) {
            return res.status(404).send('Email is required');
        }

        let reseller = await Reseller.findOne({ SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(404).send('Reseller not found');
        }

        if (reseller.type !== 'subscription') {
            return res.status(403).send('This reseller is not on a subscription plan');
        }

        const sub = reseller.subscription || {};
        const now = Date.now();

        if (sub.valid_till && new Date(sub.valid_till).getTime() > now + 604800000) {
            return res.status(403).send('Subscription still active');
        }

        if (sub.last_order_id && !sub.last_utr_id && sub.last_payment_url) {
            return res.redirect(sub.last_payment_url);
        }

        const orderResponse = await axios.post(
            `${PG_URL}/api/create-order`,
            qs.stringify({
                user_token: PG_TOKEN,
                amount: 299,
                redirect_url: `${process.env.USER_SERVER_URL}/api/reseller/${email}/verify`
            }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );
        const data = orderResponse.data;

        if (!data?.result?.orderId || !data?.result?.payment_url) {
            return res.status(403).send('Failed to generate payment link');
        }

        reseller.subscription.last_order_id = data.result.orderId;
        reseller.subscription.last_payment_url = data.result.payment_url;
        reseller.subscription.last_utr_id = undefined;
        await reseller.save();

        return res.redirect(data.result.payment_url);
    }
    catch {
        return res.status(500).send('Server error');
    }
};

exports.verifyPayment = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).send(`Couldn't process your request at moment. Try again later...`);
    }

    try {
        const email = req.params.email?.toLowerCase();
        if (!email) {
            return res.status(404).send('Email is required');
        }

        let reseller = await Reseller.findOne({ SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(404).send('Reseller not found');
        }

        if (reseller.type !== 'subscription') {
            return res.status(403).send('This reseller is not on a subscription plan');
        }

        const sub = reseller.subscription;
        if (!sub?.last_order_id) {
            return res.status(404).send('Order not created yet');
        }

        const paymentResponse = await axios.post(
            `${PG_URL}/api/check-order-status`,
            qs.stringify({
                user_token: PG_TOKEN,
                order_id: sub.last_order_id
            }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );
        const data = paymentResponse.data;

        if (data?.status !== 'COMPLETED' || data?.result?.txnStatus !== 'COMPLETED') {
            return res.status(200).send('Waiting for payment');
        }

        if (data?.result?.orderId !== sub.last_order_id) {
            return res.status(400).send('Order mismatch');
        }

        const utr = data.result.utr;

        if (sub.last_utr_id === utr) {
            return res.status(200).send('Payment already verified');
        }

        if (Number(data.result.amount).toFixed(2) !== '299.00') {
            return res.status(400).send('Payment amount mismatched');
        }

        const now = new Date();
        const baseDate =
            sub.valid_till && new Date(sub.valid_till) > now
                ? new Date(sub.valid_till)
                : now;

        const newExpiry = addMonthsSafe(baseDate, 1);

        sub.last_utr_id = utr;
        sub.valid_till = newExpiry;
        sub.last_order_id = undefined;
        sub.last_payment_url = undefined;

        await reseller.save();

        const readableDate = newExpiry.toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            dateStyle: 'medium',
            timeStyle: 'short'
        });

        return res.status(200).send(`Subscription active until ${readableDate}`);
    }
    catch (err) {
        return res.status(500).send('Server error');
    }
};

exports.getWallet = async (req, res) => {
    try {
        const { SMILE_ONE_UID, SMILE_ONE_EMAIL, SMILE_ONE_KEY, SMILE_ONE_DOMAIN } = req.body ?? {};

        if (!SMILE_ONE_UID) return res.status(401).json({ message: "[iRestoreYT]: Missing SMILE_ONE_UID" });
        if (!SMILE_ONE_EMAIL) return res.status(401).json({ message: "[iRestoreYT]: Missing SMILE_ONE_EMAIL" });
        if (!SMILE_ONE_KEY) return res.status(401).json({ message: "[iRestoreYT]: Missing SMILE_ONE_KEY" });
        if (!SMILE_ONE_DOMAIN) return res.status(401).json({ message: "[iRestoreYT]: Missing SMILE_ONE_DOMAIN" });

        const resellerData = await Reseller.aggregate([
            {
                $match: {
                    SMILE_ONE_UID,
                    SMILE_ONE_EMAIL,
                    SMILE_ONE_KEY,
                    SMILE_ONE_DOMAIN
                }
            },
            {
                $addFields: {
                    walletHistory: {
                        $sortArray: {
                            input: "$walletHistory",
                            sortBy: { actionAt: -1 }
                        }
                    }
                }
            }
        ]);
        if (!resellerData.length) {
            return res.status(403).json({ message: "[iRestoreYT]: Reseller not found" });
        }

        const reseller = resellerData[0];

        return res.status(200).json({
            walletBalance: reseller.walletBalance,
            walletHistory: reseller.walletHistory
        });
    }
    catch (err) {
        return res.status(500).send('Server error');
    }
};