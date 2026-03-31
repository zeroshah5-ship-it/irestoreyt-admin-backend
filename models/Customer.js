const mongoose = require('mongoose');

const CustomerSchema = new mongoose.Schema(
    {
        name: {
            type: String
        },
        avatar: {
            type: String,
            default: '/avatar/1.png'
        },
        googleAvatar: {
            type: String
        },
        auth: {
            email: {
                type: String,
                sparse: true,
                default: null
            },
            telegram: {
                type: String,
                sparse: true,
                default: null
            },
            phone: {
                type: String,
                sparse: true,
                default: null
            },
            password: {
                type: String
            },
            token: {
                type: String
            },
            admin_token: {
                type: String
            }
        },
        contact: {
            phone: {
                type: String
            },
            email: {
                type: String
            }
        },
        walletBalance: {
            type: Number,
            default: 0
        },
        discount: {
            type: Number,
            default: 0,
            min: [0, 'Discount must be at least 0'],
            max: [99, 'Discount cannot exceed 99']
        },
        isBanned: {
            type: Boolean,
            default: false
        },
        isReseller: {
            type: Boolean,
            default: false
        },
        referralCode: {
            type: String,
            unique: true
        },
        referredBy: {
            type: String
        },
        lastLogin: {
            type: Date,
            default: null,
            description: 'Last login timestamp'
        },
        lastOrder: {
            type: Date,
            default: null,
            description: 'Date of last completed order'
        },
        totalOrders: {
            type: Number,
            default: 0,
            description: 'Total completed orders count'
        }
    },
    { timestamps: true }
);

// Indexes for analytics queries
CustomerSchema.index({ lastLogin: -1 });
CustomerSchema.index({ lastOrder: -1 });
CustomerSchema.index({ totalOrders: -1 });
CustomerSchema.index({ walletBalance: -1 });
CustomerSchema.index({ 'contact.phone': 1 });
CustomerSchema.index({ isBanned: 1 });
CustomerSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Customer', CustomerSchema)
