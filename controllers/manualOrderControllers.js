const Order = require('../models/Order');
const ManualOrderActionLog = require('../models/ManualOrderActionLog');
const logger = require('../utils/logger');

const getClientIp = (req) => {
    return req.headers['x-forwarded-for']?.split(',')[0].trim() ||
        req.connection.remoteAddress ||
        'UNKNOWN';
};

// Get all pending manual orders (admin view)
exports.getPendingManualOrders = async (req, res) => {
    try {
        const { limit = 20, page = 1, status } = req.query;

        let query = { flowType: 'MANUAL', 'manual.isManual': true };

        if (status && ['PENDING', 'PROCESSING', 'FAILED'].includes(status)) {
            query.status = status;
        }

        const skip = (parseInt(page) - 1) * parseInt(limit);

        const [orders, total] = await Promise.all([
            Order.find(query)
                .populate('customer_id', 'name auth.email walletBalance')
                .sort({ createdAt: -1 })
                .limit(parseInt(limit))
                .skip(skip),
            Order.countDocuments(query)
        ]);

        return res.status(200).json({
            total,
            page: parseInt(page),
            limit: parseInt(limit),
            orders
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_PENDING_MANUAL_ORDERS_ERROR',
            adminId: req.admin._id,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch manual orders' });
    }
};

// Get single manual order with audit trail
exports.getManualOrderDetails = async (req, res) => {
    try {
        const { orderId } = req.params;

        const order = await Order.findById(orderId)
            .populate('customer_id', 'name auth.email walletBalance')
            .populate('manual.updatedByAdmin', 'name auth.email');

        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        if (order.flowType !== 'MANUAL') {
            return res.status(400).json({ error: 'This is not a manual order' });
        }

        const auditLog = await ManualOrderActionLog.find({ orderId })
            .populate('adminId', 'name auth.email')
            .sort({ createdAt: -1 });

        return res.status(200).json({
            order,
            auditLog
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_MANUAL_ORDER_DETAILS_ERROR',
            adminId: req.admin._id,
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch order details' });
    }
};

// Complete manual order (PENDING/PROCESSING → COMPLETED)
exports.completeManualOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body;

        if (!reason || reason.trim().length === 0) {
            return res.status(400).json({ error: 'Reason for completion is required' });
        }

        // Atomic update: only update if current status is PENDING or PROCESSING
        const order = await Order.findOneAndUpdate(
            {
                _id: orderId,
                flowType: 'MANUAL',
                'manual.isManual': true,
                status: { $in: ['PENDING', 'PROCESSING'] }
            },
            {
                $set: { status: 'COMPLETED' },
                $push: {
                    auditTrail: {
                        actorType: 'ADMIN',
                        actorId: req.admin._id,
                        action: 'COMPLETE',
                        fromStatus: '$status',
                        toStatus: 'COMPLETED',
                        note: reason.trim(),
                        createdAt: new Date()
                    }
                }
            },
            { new: true }
        );

        if (!order) {
            return res.status(400).json({ error: 'Order not found or not eligible for completion' });
        }

        // Fetch updated order with populated fields
        const updatedOrder = await Order.findById(orderId)
            .populate('customer_id', 'name auth.email walletBalance');

        // Write immutable audit log
        const actionLog = new ManualOrderActionLog({
            orderId,
            adminId: req.admin._id,
            action: 'COMPLETE',
            fromStatus: order.status === 'COMPLETED' ? 'PROCESSING' : 'PENDING',
            toStatus: 'COMPLETED',
            reason: reason.trim(),
            source: 'API',
            ip: getClientIp(req),
            userAgent: req.headers['user-agent']
        });
        await actionLog.save();

        logger.info(JSON.stringify({
            type: 'MANUAL_ORDER_COMPLETED',
            adminId: req.admin._id,
            orderId,
            previousStatus: order.status,
            reason: reason.trim()
        }));

        return res.status(200).json({
            message: 'Order completed successfully',
            order: updatedOrder
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'COMPLETE_MANUAL_ORDER_ERROR',
            adminId: req.admin._id,
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to complete order' });
    }
};

// Reject manual order (PENDING/PROCESSING → FAILED)
exports.rejectManualOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body;

        if (!reason || reason.trim().length === 0) {
            return res.status(400).json({ error: 'Reason for rejection is required' });
        }

        // Atomic update: only update if current status is PENDING or PROCESSING
        const order = await Order.findOneAndUpdate(
            {
                _id: orderId,
                flowType: 'MANUAL',
                'manual.isManual': true,
                status: { $in: ['PENDING', 'PROCESSING'] }
            },
            {
                $set: {
                    status: 'FAILED',
                    'manual.actionStatus': 'REJECTED'
                },
                $push: {
                    auditTrail: {
                        actorType: 'ADMIN',
                        actorId: req.admin._id,
                        action: 'REJECT',
                        fromStatus: '$status',
                        toStatus: 'FAILED',
                        note: reason.trim(),
                        createdAt: new Date()
                    }
                }
            },
            { new: true }
        );

        if (!order) {
            return res.status(400).json({ error: 'Order not found or not eligible for rejection' });
        }

        // Fetch updated order with populated fields
        const updatedOrder = await Order.findById(orderId)
            .populate('customer_id', 'name auth.email walletBalance');

        // Write immutable audit log
        const actionLog = new ManualOrderActionLog({
            orderId,
            adminId: req.admin._id,
            action: 'REJECT',
            fromStatus: order.status === 'FAILED' ? 'PROCESSING' : 'PENDING',
            toStatus: 'FAILED',
            reason: reason.trim(),
            source: 'API',
            ip: getClientIp(req),
            userAgent: req.headers['user-agent']
        });
        await actionLog.save();

        logger.info(JSON.stringify({
            type: 'MANUAL_ORDER_REJECTED',
            adminId: req.admin._id,
            orderId,
            previousStatus: order.status,
            reason: reason.trim()
        }));

        return res.status(200).json({
            message: 'Order rejected successfully',
            order: updatedOrder
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'REJECT_MANUAL_ORDER_ERROR',
            adminId: req.admin._id,
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to reject order' });
    }
};

// Reprocess manual order (FAILED → PROCESSING)
exports.reprocessManualOrder = async (req, res) => {
    try {
        const { orderId } = req.params;
        const { reason } = req.body;

        if (!reason || reason.trim().length === 0) {
            return res.status(400).json({ error: 'Reason for reprocessing is required' });
        }

        // Atomic update: only update if status is FAILED
        const order = await Order.findOneAndUpdate(
            {
                _id: orderId,
                flowType: 'MANUAL',
                'manual.isManual': true,
                status: 'FAILED'
            },
            {
                $set: { status: 'PROCESSING' },
                $push: {
                    auditTrail: {
                        actorType: 'ADMIN',
                        actorId: req.admin._id,
                        action: 'REPROCESS',
                        fromStatus: 'FAILED',
                        toStatus: 'PROCESSING',
                        note: reason.trim(),
                        createdAt: new Date()
                    }
                }
            },
            { new: true }
        );

        if (!order) {
            return res.status(400).json({ error: 'Order not found or not in FAILED status' });
        }

        // Fetch updated order with populated fields
        const updatedOrder = await Order.findById(orderId)
            .populate('customer_id', 'name auth.email walletBalance');

        // Write immutable audit log
        const actionLog = new ManualOrderActionLog({
            orderId,
            adminId: req.admin._id,
            action: 'REPROCESS',
            fromStatus: 'FAILED',
            toStatus: 'PROCESSING',
            reason: reason.trim(),
            source: 'API',
            ip: getClientIp(req),
            userAgent: req.headers['user-agent']
        });
        await actionLog.save();

        logger.info(JSON.stringify({
            type: 'MANUAL_ORDER_REPROCESSED',
            adminId: req.admin._id,
            orderId,
            reason: reason.trim()
        }));

        return res.status(200).json({
            message: 'Order reprocessed successfully',
            order: updatedOrder
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'REPROCESS_MANUAL_ORDER_ERROR',
            adminId: req.admin._id,
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to reprocess order' });
    }
};

// Get audit trail for order
exports.getOrderAuditTrail = async (req, res) => {
    try {
        const { orderId } = req.params;

        const logs = await ManualOrderActionLog.find({ orderId })
            .populate('adminId', 'name auth.email')
            .sort({ createdAt: -1 });

        if (logs.length === 0) {
            return res.status(404).json({ error: 'No audit logs found for this order' });
        }

        return res.status(200).json({
            orderId,
            total: logs.length,
            logs
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_ORDER_AUDIT_TRAIL_ERROR',
            orderId: req.params.orderId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch audit trail' });
    }
};
