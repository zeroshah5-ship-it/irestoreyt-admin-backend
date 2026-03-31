const jwt = require('jsonwebtoken');
const Customer = require('../models/Customer');

const JWT_SECRET = process.env.JWT_USER_SECRET;

const verifyCustomer = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ message: 'Login again to proceed...' });
    }

    const token = authHeader.split(' ')[1];

    try {
        const decoded = jwt.verify(token, JWT_SECRET);

        const customer = await Customer.findOne({ _id: decoded.id, 'auth.token': token });
        if (!customer) {
            return res.status(401).json({ message: 'Invalid token or session expired' });
        }

        req.customer = (({ auth, ...rest }) => ({
            ...rest,
            auth: { telegram: auth?.telegram }
        }))(customer.toObject());
        req.token = token;

        next();
    }
    catch (error) {
        return res.status(401).json({ message: 'Invalid token' });
    }
}

module.exports = verifyCustomer;