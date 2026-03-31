const axios = require("axios");
const crypto = require("crypto");
const Order = require("../models/Order");
const CacheManager = require("../utils/cache");

async function processMoogoldBalance(orderId) {
    try {
        const order = await Order.findOneAndUpdate(
            { _id: orderId, status: "COMPLETED", balance: { $exists: false } },
            { $set: { balance: null } },
            { new: true }
        );
        if (!order) return;

        const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
        const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');
        if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) throw new Error("Moogold credentials missing");

        const path = 'user/balance';
        const timestamp = Math.floor(Date.now() / 1000);
        const payload = JSON.stringify({ path });

        const STRING_TO_SIGN = payload + timestamp + path;

        const auth = crypto
            .createHmac('sha256', MOOGOLD_SECRET_KEY)
            .update(STRING_TO_SIGN)
            .digest('hex');

        const auth_basic = Buffer
            .from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`)
            .toString('base64');

        const response = await axios.post(
            `https://moogold.com/wp-json/v1/api/${path}`,
            payload,
            {
                headers: {
                    timestamp,
                    auth,
                    Authorization: `Basic ${auth_basic}`,
                    'Content-Type': 'application/json'
                },
                timeout: 10000
            }
        );

        const moogoldBalance = parseFloat(response.data.balance);

        if (isNaN(moogoldBalance)) throw new Error("Invalid MooGold balance");

        await Order.updateOne(
            { _id: order._id },
            { $set: { balance: moogoldBalance } }
        );

        console.log("Moogold balance snapshot saved:", moogoldBalance);
    }
    catch (err) {
        console.error("Moogold balance update failed:", err.message);
        await Order.updateOne(
            { _id: orderId, balance: null },
            { $unset: { balance: "" } }
        );
    }
}

module.exports = processMoogoldBalance;