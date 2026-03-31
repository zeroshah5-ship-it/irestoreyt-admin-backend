const mongoose = require('mongoose');

const resellerSchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ['free', 'subscription'],
        required: true,
        default: 'free'
    },
    ipAddress: {
        type: String,
        required: true,
        default: '0.0.0.0',
        trim: true
    },
    walletBalance: {
        type: Number,
        required: true,
        default: 0
    },
    SMILE_ONE_UID: {
        type: String,
        required: true,
        unique: true
    },
    SMILE_ONE_EMAIL: {
        type: String,
        required: true,
        unique: true,
        lowercase: true
    },
    SMILE_ONE_KEY: {
        type: String,
        required: true,
        unique: true
    },
    SMILE_ONE_DOMAIN: {
        type: String,
        required: true
    },
    subscription: {
        last_order_id: { type: String },
        last_utr_id: { type: String, unique: true, sparse: true },
        last_payment_url: { type: String },
        valid_till: { type: Date }
    },
    walletHistory: [
        {
            actionType: {
                type: String,
                enum: [
                    'ADD_WALLET_BALANCE',
                    'SET_WALLET_BALANCE'
                ],
                required: true
            },
            previousBalance: {
                type: Number,
                required: true
            },
            addedAmount: {
                type: Number
            },
            newBalance: {
                type: Number,
                required: true
            },
            actionAt: {
                type: Date,
                default: Date.now
            }
        }
    ]
}, { timestamps: true });

module.exports = mongoose.model('Reseller', resellerSchema);