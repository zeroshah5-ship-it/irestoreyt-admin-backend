const mongoose = require('mongoose');
const express = require('express');
const router = express.Router();
const verifyAdmin = require('../middlewares/verify-admin');
const verifyCustomer = require('../middlewares/verify-customer');
const Message = require('../models/Message');

router.get('/users', verifyAdmin, async (req, res) => {
    const users = await Message.aggregate([
        { $match: { recipient: 'admin' } },
        { $sort: { createdAt: -1 } },
        {
            $group: {
                _id: '$sender',
                lastMessageAt: { $first: '$createdAt' }
            }
        },
        {
            $lookup: {
                from: 'customers',
                localField: '_id',
                foreignField: '_id',
                as: 'user'
            }
        },
        { $unwind: '$user' },
        {
            $project: {
                _id: '$user._id',
                name: '$user.name',
                avatar: '$user.avatar',
                lastMessageAt: 1
            }
        }
    ]);

    const userIds = users.map(u => u._id);
    const counts = await Message.aggregate([
        {
            $match: {
                sender: { $in: userIds },
                recipient: 'admin',
                read: false
            }
        },
        {
            $group: {
                _id: '$sender',
                count: { $sum: 1 }
            }
        }
    ]);

    const countMap = {};
    counts.forEach(c => {
        countMap[c._id.toString()] = c.count;
    });

    res.json(users.map(user => ({
        ...user,
        unreadCount: countMap[user._id.toString()] || 0
    })));
});

router.get('/messages/:userId', verifyAdmin, async (req, res) => {
    const { userId } = req.params;

    let customerId;
    try {
        customerId = new mongoose.Types.ObjectId(userId);
    }
    catch (err) {
        return res.status(400).json({ error: 'Invalid user ID' });
    }

    const messages = await Message.find({
        $or: [
            { sender: customerId, recipient: 'admin' },
            { sender: 'admin', recipient: customerId }
        ]
    }).sort({ createdAt: 1 });

    res.json(messages);
});

router.get('/messages', verifyCustomer, async (req, res) => {
    const customerId = req.customer._id;

    const messages = await Message.find({
        $or: [
            { sender: customerId, recipient: 'admin' },
            { sender: 'admin', recipient: customerId }
        ]
    }).sort({ createdAt: 1 });

    res.json(messages);
});

module.exports = router;