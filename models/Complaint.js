const mongoose = require('mongoose');
const { Schema } = mongoose;

const complaintSchema = new Schema({
    ticketId: {
        type: String,
        unique: true,
        required: true
    },
    userId: {
        type: Schema.Types.Mixed, // supports ObjectId for logged-in users, string for guests
        required: true
    },
    userName: {
        type: String,
        required: true
    },
    orderId: {
        type: String,
        required: true
    },
    uid: {
        type: String
    },
    phone: {
        type: String
    },
    issue: {
        type: String,
        enum: ['pending', 'no_diamonds', 'wrong_uid', 'refund', 'other'],
        default: 'pending'
    },
    description: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['open', 'in-progress', 'resolved', 'closed'],
        default: 'open'
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('Complaint', complaintSchema);
