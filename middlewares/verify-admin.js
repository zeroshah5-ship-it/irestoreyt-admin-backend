const jwt = require('jsonwebtoken');
const Customer = require('../models/Customer');

const ADMIN_EMAILS = require('../admin');
const JWT_SECRET = process.env.JWT_ADMIN_SECRET;

const verifyAdmin = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Login to proceed...' });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, JWT_SECRET);

        const customer = await Customer.findOne({ _id: decoded.id, 'auth.admin_token': token });
        if (!customer || !ADMIN_EMAILS.includes(customer.auth.email)) {
            return res.status(401).json({ message: 'Invalid token or session expired' });
        }

        req.admin = {
            _id: customer.id,
            name: customer.name,
            avatar: customer.avatar,
            email: customer.auth.email
        }

        next();
    }
    catch (error) {
        return res.status(401).json({ message: 'Invalid token' });
    }
}

module.exports = verifyAdmin;