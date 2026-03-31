const mongoose = require('mongoose');
const { Schema } = mongoose;

const aiMessageSchema = new Schema({
    userId: {
        type: Schema.Types.Mixed, // supports ObjectId for logged-in users, string for guests
        required: true
    },
    role: {
        type: String,
        enum: ['user', 'assistant'],
        required: true
    },
    message: {
        type: String,
        required: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('AiMessage', aiMessageSchema);
