const mongoose = require('mongoose');

const accountSchema = new mongoose.Schema({
    level: String,
    current_rank: String,
    heroes: String,
    skins: String,
    collection_points: String,
    diamonds: String,
    platforms: String,
    image: String,
    price: String,
    status: {
        type: String,
        enum: ['available', 'sold'],
        default: 'available'
    }
});

module.exports = mongoose.model('Account', accountSchema);