/**
 * One-time fix: Refund all FAILED preorders that were never refunded.
 * Run once: node scripts/fix-preorder-refunds.js
 */

require('dotenv').config();
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Customer = require('../models/Customer');

async function run() {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('Connected to MongoDB');

    // Find all FAILED preorders that have no refundAmount set
    const stuckOrders = await Order.find({
        flowType: 'PREORDER',
        status: 'FAILED',
        paymentStatus: 'PAID',
        refundAmount: null
    });

    console.log(`Found ${stuckOrders.length} stuck preorder(s) to refund`);

    for (const order of stuckOrders) {
        const refundAmount = parseFloat(order.details?.price ?? 0);
        if (!refundAmount || refundAmount <= 0) {
            console.log(`Skipping order ${order._id} — no price found`);
            continue;
        }

        // Guard: claim refund slot (prevent double-refund)
        const claimed = await Order.findOneAndUpdate(
            { _id: order._id, refundAmount: null },
            { $set: { refundAmount, refundNote: '[Manual-Fix] Refund for failed preorder delivery' } }
        );

        if (!claimed) {
            console.log(`Order ${order._id} — already refunded, skipping`);
            continue;
        }

        const updatedCustomer = await Customer.findOneAndUpdate(
            { _id: order.customer_id },
            { $inc: { walletBalance: refundAmount } },
            { new: true }
        );

        console.log(`✅ Refunded ₹${refundAmount} for order ${order._id} — new wallet: ₹${updatedCustomer?.walletBalance}`);
    }

    console.log('Done.');
    await mongoose.disconnect();
}

run().catch(err => {
    console.error('Error:', err.message);
    process.exit(1);
});
