const express = require('express');
const router = express.Router();
const verifyAdmin = require('../middlewares/verify-admin');
const verifyCustomer = require('../middlewares/verify-customer');
const Complaint = require('../models/Complaint');

// Helper: Generate unique ticket ID
const generateTicketId = () => {
    return `CMP-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
};

// POST /api/complaint - Create new complaint (logged-in users only)
router.post('/', verifyCustomer, async (req, res) => {
    try {
        const { orderId, uid, phone, issue, description } = req.body;

        // Validate required fields
        if (!orderId || !description) {
            return res.status(400).json({ error: 'Order ID and description are required' });
        }

        if (orderId.length < 6) {
            return res.status(400).json({ error: 'Order ID must be at least 6 characters' });
        }

        if (description.length < 5) {
            return res.status(400).json({ error: 'Description must be at least 5 characters' });
        }

        const userId = req.customer._id;
        const ticketId = generateTicketId();
        const userName = req.customer.name || 'User';

        const complaint = await Complaint.create({
            ticketId,
            userId,
            userName,
            orderId,
            uid: uid || undefined,
            phone: phone || undefined,
            issue: issue || 'pending',
            description,
            status: 'open'
        });

        res.status(201).json({
            success: true,
            ticketId: complaint.ticketId,
            message: 'Complaint submitted successfully. Admin will review it soon.'
        });
    } catch (error) {
        console.error('[Create Complaint Error]:', error.message);
        res.status(500).json({ error: 'Failed to create complaint' });
    }
});

// GET /api/complaint/admin - Get all complaints (admin only)
router.get('/admin', verifyAdmin, async (req, res) => {
    try {
        const { status, search, page = 1, limit = 20 } = req.query;
        const skip = (page - 1) * limit;

        let filter = {};

        if (status) {
            filter.status = status;
        }

        if (search) {
            filter.$or = [
                { ticketId: { $regex: search, $options: 'i' } },
                { orderId: { $regex: search, $options: 'i' } },
                { userName: { $regex: search, $options: 'i' } },
                { description: { $regex: search, $options: 'i' } }
            ];
        }

        const complaints = await Complaint.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit))
            .lean();

        const total = await Complaint.countDocuments(filter);

        res.json({
            complaints,
            pagination: {
                page: parseInt(page),
                limit: parseInt(limit),
                total,
                pages: Math.ceil(total / limit)
            }
        });
    } catch (error) {
        console.error('[Get Complaints Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch complaints' });
    }
});

// GET /api/complaint/admin/:ticketId - Get specific complaint (admin only)
router.get('/admin/:ticketId', verifyAdmin, async (req, res) => {
    try {
        const { ticketId } = req.params;

        const complaint = await Complaint.findOne({ ticketId }).lean();

        if (!complaint) {
            return res.status(404).json({ error: 'Complaint not found' });
        }

        res.json(complaint);
    } catch (error) {
        console.error('[Get Complaint Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch complaint' });
    }
});

// PATCH /api/complaint/admin/:ticketId - Update complaint status (admin only)
router.patch('/admin/:ticketId', verifyAdmin, async (req, res) => {
    try {
        const { ticketId } = req.params;
        const { status } = req.body;

        if (!status || !['open', 'in-progress', 'resolved', 'closed'].includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        const complaint = await Complaint.findOneAndUpdate(
            { ticketId },
            { status, updatedAt: new Date() },
            { new: true }
        );

        if (!complaint) {
            return res.status(404).json({ error: 'Complaint not found' });
        }

        res.json({
            success: true,
            complaint,
            message: 'Complaint status updated successfully'
        });
    } catch (error) {
        console.error('[Update Complaint Error]:', error.message);
        res.status(500).json({ error: 'Failed to update complaint' });
    }
});

// GET /api/complaint/my - Get logged-in customer's own complaints
router.get('/my', verifyCustomer, async (req, res) => {
    try {
        const complaints = await Complaint.find({ userId: req.customer._id })
            .sort({ createdAt: -1 })
            .limit(20)
            .select('ticketId status issue orderId createdAt updatedAt')
            .lean();
        res.json(complaints);
    } catch (error) {
        console.error('[My Complaints Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch your complaints' });
    }
});

// GET /api/complaint/status/:ticketId - Check complaint status (logged-in users, own complaints only)
router.get('/status/:ticketId', verifyCustomer, async (req, res) => {
    try {
        const { ticketId } = req.params;

        const complaint = await Complaint.findOne({ ticketId })
            .select('ticketId userId status issue orderId createdAt updatedAt')
            .lean();

        if (!complaint) {
            return res.status(404).json({ error: 'Complaint not found. Please check your ticket ID.' });
        }

        // Ensure the complaint belongs to the requesting user
        if (complaint.userId.toString() !== req.customer._id.toString()) {
            return res.status(403).json({ error: 'You are not authorized to view this complaint.' });
        }

        // Omit userId from response
        const { userId: _uid, ...safeComplaint } = complaint;
        res.json(safeComplaint);
    } catch (error) {
        console.error('[Check Complaint Status Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch complaint status' });
    }
});

// DELETE /api/complaint/admin/bulk - Delete multiple complaints (admin only) — must be before /:ticketId
router.delete('/admin/bulk', verifyAdmin, async (req, res) => {
    try {
        const { ticketIds } = req.body;
        if (!Array.isArray(ticketIds) || ticketIds.length === 0) {
            return res.status(400).json({ error: 'ticketIds array is required' });
        }
        const result = await Complaint.deleteMany({ ticketId: { $in: ticketIds } });
        res.json({ success: true, deleted: result.deletedCount });
    } catch (error) {
        console.error('[Bulk Delete Error]:', error.message);
        res.status(500).json({ error: 'Failed to delete complaints' });
    }
});

// DELETE /api/complaint/admin/:ticketId - Delete single complaint (admin only)
router.delete('/admin/:ticketId', verifyAdmin, async (req, res) => {
    try {
        const { ticketId } = req.params;
        const result = await Complaint.findOneAndDelete({ ticketId });
        if (!result) return res.status(404).json({ error: 'Complaint not found' });
        res.json({ success: true, message: 'Complaint deleted' });
    } catch (error) {
        console.error('[Delete Complaint Error]:', error.message);
        res.status(500).json({ error: 'Failed to delete complaint' });
    }
});

// GET /api/complaint/stats - Get complaint statistics (admin only)
router.get('/stats', verifyAdmin, async (req, res) => {
    try {
        const stats = await Complaint.aggregate([
            {
                $group: {
                    _id: '$status',
                    count: { $sum: 1 }
                }
            }
        ]);

        const total = await Complaint.countDocuments();

        res.json({
            total,
            byStatus: Object.fromEntries(stats.map(s => [s._id, s.count]))
        });
    } catch (error) {
        console.error('[Get Stats Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch statistics' });
    }
});

module.exports = router;
