const mongoose = require('mongoose');

const FeatureToggleSchema = new mongoose.Schema(
    {
        featureName: {
            type: String,
            enum: ['RANK_BOOST', 'ACCOUNTS'],
            required: true,
            unique: true,
            index: true
        },
        isVisible: {
            type: Boolean,
            default: true,
            description: 'Controls whether this feature appears on homepage'
        },
        description: {
            type: String,
            default: ''
        },
        lastToggleBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Customer'
        },
        lastToggleAt: {
            type: Date
        },
        notes: {
            type: String
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('FeatureToggle', FeatureToggleSchema);
