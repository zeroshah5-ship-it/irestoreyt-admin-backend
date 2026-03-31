const Customer = require('../models/Customer');
const Order = require('../models/Order');

exports.changeAvatar = async (req, res) => {
    try {
        const { avatar } = req.body;
        if (!avatar) {
            return res.status(404).json({ message: 'Avatar not provided' });
        }

        await Customer.findByIdAndUpdate(req.customer._id, { avatar });

        res.status(200).json({ avatar });
    }
    catch (error) {
        res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.changeInfo = async (req, res) => {
    try {
        const { name, email, phone } = req.body;

        const isEmailEmpty = email === undefined || email === null || email.trim() === '';
        const isPhoneEmpty = phone === undefined || phone === null || phone.trim() === '';

        if (isEmailEmpty && isPhoneEmpty) {
            return res.status(400).json({ message: 'Either email or phone is required' });
        }

        const customer = await Customer.findById(req.customer._id);

        let updateFields = {};
        let authUpdates = { ...customer.auth };
        let contactUpdates = { ...customer.contact };

        updateFields.name = name;

        if (phone !== undefined) {
            if (phone && phone.length !== 10) {
                return res.status(400).json({ message: 'Invalid phone number' });
            }
            authUpdates.phone = phone || null;
            contactUpdates.phone = phone || null;
        }

        if (email !== undefined) {
            authUpdates.email = email || null;
            contactUpdates.email = email || null;
        }

        updateFields.auth = authUpdates;
        updateFields.contact = contactUpdates;

        await Customer.findByIdAndUpdate(req.customer._id, updateFields, { new: true });

        res.status(200).json({ ...updateFields });
    }
    catch (error) {
        res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.addReferredBy = async (req, res) => {
    try {
        const { referred_by_code } = req.body;
        if (!referred_by_code) {
            return res.status(400).json({ message: 'Referral code not provided' });
        }

        const customer = await Customer.findById(req.customer._id);

        if (customer.referralCode === referred_by_code) {
            return res.status(400).json({ message: 'You cannot use your own referral code' });
        }

        const referrer = await Customer.findOne({ referralCode: referred_by_code });
        if (!referrer) {
            return res.status(400).json({ message: 'Invalid referral code' });
        }

        await Customer.findByIdAndUpdate(req.customer._id, { referredBy: referred_by_code });

        res.status(200).json({ referredBy: referred_by_code });
    }
    catch (error) {
        res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.getOrders = async (req, res) => {
    try {
        const allOrders = await Order
            .find({ customer_id: req.customer._id })
            .sort({ createdAt: -1 })
            .select('-topup.items -orders -gateway')
            .lean();

        // Refund orders are wallet type with details.item = Refund for Order <id>
        const refundMap = {};
        for (const o of allOrders.filter(o => o.type === 'wallet' && o.details?.item?.startsWith('Refund for Order'))) {
            const match = o.details.item.match(/Refund for Order ([a-f0-9]+)/i);
            if (match) {
                refundMap[match[1]] = {
                    amount: o.details.price,
                    refundedAt: o.createdAt,
                    status: 'REFUNDED'
                };
            }
        }

        const enriched = allOrders
            .filter(o => o.type !== 'wallet')
            .map(o => ({
                ...o,
                refundInfo: refundMap[o._id?.toString()] || null
            }));

        return res.status(200).json({ orders: enriched });
    }
    catch (error) {
        return res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getInvoice = async (req, res) => {
    try {
        const { invoice_id } = req.params;

        const order = await Order
            .findOne({ _id: invoice_id, customer_id: req.customer._id })
            .select('-topup.items -orders -gateway');

        if (!order || order.status !== 'COMPLETED') return res.status(404).json({ error: 'Invoice not found' });

        res.status(200).json(order);
    }
    catch (error) {
        return res.status(500).json({ error: 'Internal Server Error' });
    }
}
