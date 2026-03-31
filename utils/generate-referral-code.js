const Customer = require('../models/Customer');

const generateReferralCode = async () => {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code;
    let exists = true;

    while (exists) {
        code = Array.from({ length: 7 }, () => characters[Math.floor(Math.random() * characters.length)]).join('');
        const existingCustomer = await Customer.findOne({ referralCode: code });
        if (!existingCustomer) exists = false;
    }

    return code;
}

module.exports = generateReferralCode;