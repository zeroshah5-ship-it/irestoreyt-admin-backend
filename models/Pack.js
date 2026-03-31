const mongoose = require('mongoose');

const packSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true
    },
    type: {
        type: String,
        enum: ['All Packs', 'Allowed Packs', 'Offer Packs'],
        required: true
    },
    href: { type: String },
    packs: {
        type: Array,
        default: []
    }
});

module.exports = mongoose.model('Pack', packSchema);