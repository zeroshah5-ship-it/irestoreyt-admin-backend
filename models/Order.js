const mongoose = require('mongoose');

const OrderSchema = new mongoose.Schema(
    {
        customer_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Customer',
            required: true
        },
        type: {
            type: String,
            enum: ['topup', 'wallet'],
            required: true
        },
        status: {
            type: String,
            enum: ['PENDING', 'PROCESSING', 'CANCELLED', 'FAILED', 'REWARD', 'REFUNDED', 'COMPLETED'],
            required: true
        },
        topup: {
            user_id: { type: Number },
            server_id: { type: Number },
            user: { type: String },
            items: { type: [String], default: undefined },
            delivered: {
                type: String,
                enum: ['PENDING', 'LIMIT_REACHED', 'FAILED', 'COMPLETED'],
                default: 'PENDING'
            }
        },
        details: {
            product: { type: String },
            item: { type: String },
            price: { type: Number }
        },
        orders: {
            type: [
                {
                    status: { type: Number },
                    order_id: { type: String },
                    price: { type: String },
                    api: {
                        type: String,
                        enum: ['smile', 'moogold']
                    }
                }
            ],
            default: undefined
        },
        refundAmount: { type: Number, default: null },
        refundNote: { type: String, default: null },
        balance: { type: Number },
        gateway: {
            order_id: { type: String },
            verify_url: { type: String },
            byte_id: { type: String },
            utr: { type: String },
            price: { type: Number }
        },
        paymentStatus: {
            type: String,
            enum: ['PENDING', 'PAID', 'REFUNDED'],
            default: 'PENDING'
        },
        preorderPayment: {
            provider: { type: String },
            order_id: { type: String },
            verify_url: { type: String },
            intent: { type: String },
            price: { type: Number }
        },
        flowType: {
            type: String,
            enum: ['INSTANT', 'PREORDER', 'MANUAL'],
            default: 'INSTANT'
        },
        game: {
            code: { type: String },
            name: { type: String }
        },
        manual: {
            isManual: { type: Boolean, default: false },
            provider: { type: String, enum: ['MANUAL_APPROVAL', 'WHATSAPP'] },
            whatsappNumber: { type: String },
            actionStatus: { type: String, enum: ['PENDING', 'COMPLETED', 'CANCELLED'], default: 'PENDING' },
            updatedByAdmin: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
            updatedAt: { type: Date },
            actionReason: { type: String }
        },
        delivery: {
            message: { type: String },
            codes: { type: [String], default: undefined },
            credentials: {
                username: { type: String },
                password: { type: String }
            }
        },
        notes: {
            type: [
                {
                    message: { type: String, required: true },
                    visibility: { type: String, enum: ['ADMIN_ONLY', 'CUSTOMER'], default: 'ADMIN_ONLY' },
                    author: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
                    createdAt: { type: Date, default: Date.now }
                }
            ],
            default: undefined
        },
        preorder: {
            isPreorder: { type: Boolean, default: false },
            releaseAt: { type: Date },
            scheduledDeliveryAt: { type: Date },
            autoProcessEligible: { type: Boolean, default: false },
            autoProcessAttempts: { type: Number, default: 0 },
            lastAutoProcessAt: { type: Date }
        },
        auditTrail: [
            {
                actorType: { type: String, enum: ['SYSTEM', 'ADMIN', 'CUSTOMER'], default: 'SYSTEM' },
                actorId: { type: String },
                action: { type: String },
                fromStatus: { type: String },
                toStatus: { type: String },
                note: { type: String },
                createdAt: { type: Date, default: Date.now }
            }
        ]
    },
    { timestamps: true }
)

module.exports = mongoose.model('Order', OrderSchema);
