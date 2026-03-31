const mongoose = require('mongoose');

const ManualOrderActionLogSchema = new mongoose.Schema(
    {
        orderId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Order',
            required: true,
            index: true
        },
        adminId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Customer',
            required: true,
            index: true
        },
        action: {
            type: String,
            enum: ['COMPLETE', 'REJECT', 'REPROCESS'],
            required: true
        },
        fromStatus: {
            type: String,
            required: true
        },
        toStatus: {
            type: String,
            required: true
        },
        reason: {
            type: String,
            required: true
        },
        source: {
            type: String,
            enum: ['ADMIN_PANEL', 'API'],
            required: true
        },
        ip: {
            type: String
        },
        userAgent: {
            type: String
        }
    },
    { timestamps: true }
);

// Compound index for order audit trail queries
ManualOrderActionLogSchema.index({ orderId: 1, createdAt: -1 });

module.exports = mongoose.model('ManualOrderActionLog', ManualOrderActionLogSchema);
