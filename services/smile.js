const axios = require("axios");
const Order = require("../models/Order");

async function processSmileBalance(orderId) {
    try {
        const order = await Order.findOneAndUpdate(
            { _id: orderId, status: "COMPLETED", balance: { $exists: false } },
            { $set: { balance: null } },
            { new: true }
        );
        if (!order) return;

        const response = await axios.get(
            "https://www.smile.one/customer/order",
            {
                headers: { Cookie: 'PHPSESSID=jrk4b0g14aaaser2af67h4ni90' },
                timeout: 10000
            }
        );

        const html = response.data;
        const match = html.match(
            /<div class="balance-coins">[\s\S]*?<p>\s*([\d.]+)\s*<\/p>/
        );

        if (!match) throw new Error("Smile balance not found");

        const smileBalance = parseFloat(match[1]);

        await Order.updateOne(
            { _id: order._id },
            { $set: { balance: smileBalance } }
        );

        console.log("Smile balance snapshot saved:", smileBalance);
    }
    catch (err) {
        console.error("Balance update failed:", err.message);
        await Order.updateOne(
            { _id: orderId, balance: null },
            { $unset: { balance: "" } }
        );
    }
}


module.exports = processSmileBalance;