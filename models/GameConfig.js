const mongoose = require('mongoose');

const GameConfigSchema = new mongoose.Schema(
    {
        code: {
            type: String,
            required: true,
            unique: true,
            index: true,
            lowercase: true
        },
        name: {
            type: String,
            required: true
        },
        publisher: {
            type: String,
            required: true
        },
        isActive: {
            type: Boolean,
            default: true,
            index: true
        },
        orderMode: {
            type: String,
            enum: ['AUTO', 'MANUAL', 'HYBRID'],
            default: 'AUTO',
            description: 'AUTO: instant processing, MANUAL: requires admin action, HYBRID: can be both'
        },
        supportsPreorder: {
            type: Boolean,
            default: false
        },
        releaseAt: {
            type: Date,
            description: 'When the game/feature becomes available for preorders'
        },
        meta: {
            logo: { type: String },
            description: { type: String },
            category: { type: String },
            tags: [{ type: String }]
        },
        notes: {
            type: String
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('GameConfig', GameConfigSchema);
