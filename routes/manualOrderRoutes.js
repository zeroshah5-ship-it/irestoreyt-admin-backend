const express = require('express');
const verifyAdmin = require('../middlewares/verify-admin');
const {
    getPendingManualOrders,
    getManualOrderDetails,
    completeManualOrder,
    rejectManualOrder,
    reprocessManualOrder,
    getOrderAuditTrail
} = require('../controllers/manualOrderControllers');

const router = express.Router();

// All routes require admin authentication
router.use(verifyAdmin);

// Get all pending manual orders
router.get('/', getPendingManualOrders);

// Get single order details with audit trail
router.get('/:orderId', getManualOrderDetails);

// Complete manual order
router.post('/:orderId/complete', completeManualOrder);

// Reject manual order
router.post('/:orderId/reject', rejectManualOrder);

// Reprocess failed manual order
router.post('/:orderId/reprocess', reprocessManualOrder);

// Get audit trail for specific order
router.get('/:orderId/audit', getOrderAuditTrail);

module.exports = router;
