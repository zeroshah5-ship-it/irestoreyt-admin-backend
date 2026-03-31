const mongoose = require('mongoose');

const giftSchema = new mongoose.Schema({
    name: { type: String },
    category: { type: String, enum: ['Starlight', 'Skin'] },
    image: { type: String },
    price: { type: Number },
});

module.exports = mongoose.model('Gift', giftSchema);