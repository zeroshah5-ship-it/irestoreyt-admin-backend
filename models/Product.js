const mongoose = require('mongoose');

const ProductSchema = new mongoose.Schema(
    {
        api: {
            type: String,
            required: false
        },
        product_id: {
            type: String,
            required: false
        },
        href: {
            type: String,
            required: false
        },
        name: {
            type: String,
            required: true
        },
        publisher: {
            type: String,
            required: true
        },
        packName: {
            type: String,
            required: false
        },
        fields: {
            type: [String],
            required: true
        },
        logo: {
            type: String,
            required: true
        },
        description: {
            type: String,
            required: false
        },
        whatsappNumber: {
            type: String,
            required: false
        },
        flowType: {
            type: String,
            enum: ['INSTANT', 'PREORDER', 'MANUAL'],
            default: 'INSTANT'
        },
        manualProvider: {
            type: [String],
            enum: ['MANUAL_APPROVAL', 'WHATSAPP'],
            default: undefined
        },
        order: {
            type: Number,
            default: 0
        }
    },
    { timestamps: true }
)

module.exports = mongoose.model('Product', ProductSchema);