const mongoose = require('mongoose');

const badgeSchema = new mongoose.Schema({
    name: { type: String },
    image: { type: String },
    amount: { type: Number },
});

module.exports = mongoose.model('Badge', badgeSchema);