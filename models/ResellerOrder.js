const mongoose = require('mongoose');

const ResellerOrderSchema = new mongoose.Schema(
    {
        order_key: {
            type: String,
            required: true,
            unique: true
        },
        reseller_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Reseller',
            required: true
        },
        userid: {
            type: Number,
            required: true
        },
        zoneid: {
            type: Number,
            required: true
        },
        product: {
            type: String,
            required: true
        },
        productid: {
            type: Number,
            required: true
        },
        productprice: {
            type: Number,
            required: true
        },
        smile: {
            status: { type: Number },
            message: { type: String },
            order_id: { type: String },
            price: { type: String },
            info: { type: String }
        }
    },
    { timestamps: true }
);

module.exports = mongoose.model('ResellerOrder', ResellerOrderSchema);