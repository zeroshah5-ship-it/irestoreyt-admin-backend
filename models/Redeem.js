const mongoose = require('mongoose');

const RedeemSchema = new mongoose.Schema(
    {
        code: {
            type: String,
            required: true,
            unique: true,
            index: true,
            uppercase: true,
            trim: true
        },
        product: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Product',
            required: true
        },
        pack: {
            type: mongoose.Schema.Types.Mixed,
            required: true
        },
        quantity: {
            type: Number,
            required: true,
            min: 1
        },
        redeemedCount: {
            type: Number,
            default: 0
        },
        redeemedBy: [
            {
                customer: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: 'Customer',
                    required: true
                },
                fieldsData: {
                    type: Object,
                    required: true
                },
                fieldsSignature: {
                    type: String,
                    required: true,
                    index: true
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
                redeemedAt: {
                    type: Date,
                    default: Date.now
                }
            }
        ],
        isActive: {
            type: Boolean,
            default: true
        },
        expiresAt: {
            type: Date,
            default: null
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('Redeem', RedeemSchema);