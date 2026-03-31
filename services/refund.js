const Order = require('../models/Order');
const Customer = require('../models/Customer');
const Pack = require('../models/Pack');
const Product = require('../models/Product');
const logger = require('../utils/logger');

// ─────────────────────────────────────────────────────────────────────────────
// autoRefund
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Atomically refund a wallet order back to the customer.
 *
 * SECURITY GUARDS (mirrors PHP's double-refund prevention):
 *  1. Order status lock — `findOneAndUpdate` with `{ status: 'PENDING' }` condition:
 *     only succeeds if nobody else has already started a refund.
 *  2. If the lock fails (order already REFUNDED/COMPLETED/FAILED by another path),
 *     we log a warning and return false without touching the wallet.
 *
 * @param {object} order         - Mongoose Order document
 * @param {number} refundAmount  - Amount to refund (must be > 0)
 * @param {string} note          - Human-readable refund reason for logs/order record
 * @returns {Promise<boolean>}   - true if refund succeeded, false if blocked/skipped
 */
async function autoRefund(order, refundAmount, note) {
    if (!order || !refundAmount || refundAmount <= 0) {
        logger.warn(JSON.stringify({
            type: 'REFUND_SKIPPED',
            message: 'autoRefund called with invalid arguments',
            orderId: order?._id,
            refundAmount
        }));
        return false;
    }

    try {
        // ── STEP 1: Atomically claim the order for refund ─────────────────────
        // Only transitions PENDING → REFUNDED. If already REFUNDED/COMPLETED/etc,
        // the update returns null and we abort — preventing double-refund.
        const claimed = await Order.findOneAndUpdate(
            { _id: order._id, status: 'PENDING' },
            {
                $set: {
                    status: 'REFUNDED',
                    refundAmount: parseFloat(refundAmount.toFixed(2)),
                    refundNote: note || 'Auto-refund'
                }
            },
            { new: true }
        );

        if (!claimed) {
            logger.warn(JSON.stringify({
                type: 'REFUND_BLOCKED',
                message: 'Refund blocked — order not in PENDING state (already processed by another path)',
                orderId: order._id,
                currentStatus: order.status
            }));
            return false;
        }

        // ── STEP 2: Atomically add refund amount back to customer wallet ───────
        // Using $inc ensures safety even under concurrent requests.
        const updatedCustomer = await Customer.findOneAndUpdate(
            { _id: order.customer_id },
            { $inc: { walletBalance: parseFloat(refundAmount.toFixed(2)) } },
            { new: true }
        );

        if (!updatedCustomer) {
            // Customer not found — very unusual, log as error
            logger.error(JSON.stringify({
                type: 'REFUND_CUSTOMER_NOT_FOUND',
                message: 'Refund: Customer not found — wallet NOT updated, manual action needed',
                orderId: order._id,
                customerId: order.customer_id,
                refundAmount
            }));
            return false;
        }

        // ── STEP 3: Log success ───────────────────────────────────────────────
        logger.info(JSON.stringify({
            type: 'REFUND_SUCCESS',
            message: 'Auto-refund processed successfully',
            orderId: order._id,
            customerId: order.customer_id,
            refundAmount: parseFloat(refundAmount.toFixed(2)),
            note,
            newWalletBalance: updatedCustomer.walletBalance
        }));

        return true;

    } catch (err) {
        logger.error(JSON.stringify({
            type: 'REFUND_ERROR',
            message: 'Auto-refund threw an exception',
            orderId: order._id,
            refundAmount,
            error: err.message
        }));
        return false;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// calculateComboRefund
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Calculate proportional refund amount for a combo order where some items
 * were delivered and some failed.
 *
 * Strategy (mirrors PHP's calculateComboPartialRefund):
 *  1. Look up individual prices for each combo productId from the Pack DB.
 *  2. Refund = (failedItemsPriceSum / totalItemsPriceSum) * orderAmount
 *  3. Fallback: if prices not found, use equal-split:
 *     Refund = (failedCount / totalCount) * orderAmount
 *
 * @param {object}   order           - Mongoose Order document
 * @param {string[]} deliveredItems  - productIds successfully delivered
 * @param {string[]} allItems        - all productIds in the combo (may have duplicates for multi-qty)
 * @returns {Promise<number>}        - refund amount, rounded to 2 decimal places
 */
async function calculateComboRefund(order, deliveredItems, allItems) {
    const totalAmount = parseFloat(order.details?.price ?? 0);
    const totalCount = allItems.length;
    const deliveredCount = deliveredItems.length;
    const failedCount = totalCount - deliveredCount;

    // Full order failed — return full amount, no DB lookup needed
    if (deliveredCount === 0) {
        return totalAmount;
    }

    // Everything delivered — nothing to refund
    if (failedCount <= 0) {
        return 0;
    }

    // ── Try to find individual prices from Pack model ─────────────────────────
    let codePrices = {};
    try {
        // Find the product to get the packName
        const productInfo = await Product.findOne({
            $or: [
                { href: new RegExp(`^${order.details?.product}(?:/|$)`, 'i') },
                { product_id: order.details?.product }
            ]
        });

        if (productInfo?.packName) {
            const packDoc = await Pack.findOne({
                name: productInfo.packName,
                type: 'All Packs'
            });

            if (packDoc?.packs) {
                // Build a map: combo productId → price
                for (const pack of packDoc.packs) {
                    if (Array.isArray(pack.combo)) {
                        // Only map single-item combos (standalone items) to avoid
                        // using combo-pack total price as individual price
                        if (pack.combo.length === 1) {
                            const pid = String(pack.combo[0]);
                            if (!codePrices[pid]) {
                                codePrices[pid] = parseFloat(pack.price ?? 0);
                            }
                        }
                    }
                }
            }
        }
    } catch (lookupErr) {
        logger.warn(JSON.stringify({
            type: 'REFUND_PRICE_LOOKUP_ERROR',
            message: 'Could not look up combo item prices — will use equal-split fallback',
            orderId: order._id,
            error: lookupErr.message
        }));
    }

    // ── Calculate proportional refund ─────────────────────────────────────────
    const allItemsStr = allItems.map(String);
    const deliveredItemsStr = deliveredItems.map(String);
    const failedItems = arrayDiffCounted(allItemsStr, deliveredItemsStr);

    let totalPrice = 0;
    let failedPrice = 0;

    for (const pid of allItemsStr) {
        totalPrice += codePrices[pid] ?? 0;
    }
    for (const pid of failedItems) {
        failedPrice += codePrices[pid] ?? 0;
    }

    let refundAmount;

    if (totalPrice > 0 && failedPrice > 0) {
        // Proportional refund based on item prices
        refundAmount = parseFloat(((failedPrice / totalPrice) * totalAmount).toFixed(2));

        logger.info(JSON.stringify({
            type: 'REFUND_COMBO_PROPORTIONAL',
            message: 'Combo partial refund — proportional calculation',
            orderId: order._id,
            orderAmount: totalAmount,
            deliveredItems,
            failedItems,
            codePrices,
            totalPrice,
            failedPrice,
            refundAmount
        }));
    } else {
        // Fallback: equal-split
        refundAmount = parseFloat(((failedCount / totalCount) * totalAmount).toFixed(2));

        logger.warn(JSON.stringify({
            type: 'REFUND_COMBO_EQUAL_SPLIT',
            message: 'Combo partial refund — prices not found, using equal-split fallback',
            orderId: order._id,
            orderAmount: totalAmount,
            deliveredCount,
            failedCount,
            totalCount,
            refundAmount
        }));
    }

    return refundAmount;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Count-aware array diff: handles duplicate values correctly.
 * e.g. arrayDiffCounted(['A','A','A'], ['A','A']) → ['A']
 * Mirrors PHP's arrayDiffCounted().
 */
function arrayDiffCounted(all, delivered) {
    const counts = {};
    for (const item of delivered) {
        counts[item] = (counts[item] ?? 0) + 1;
    }

    const failed = [];
    for (const item of all) {
        if (counts[item] && counts[item] > 0) {
            counts[item]--;
        } else {
            failed.push(item);
        }
    }
    return failed;
}

module.exports = { autoRefund, calculateComboRefund };
