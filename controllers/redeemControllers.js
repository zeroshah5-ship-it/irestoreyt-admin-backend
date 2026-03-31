const axios = require('axios');
const crypto = require('crypto');
const Redeem = require('../models/Redeem');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');
const getMLAccount = require('../utils/get-ml-account');
const countryData = require('../data/country-data');
const codeToNameMap = Object.fromEntries(
    Object.entries(countryData).map(([name, code]) => [code, name])
);

function normalizeFields(fieldsData) {
    return Object.keys(fieldsData)
        .sort()
        .map(key => `${key}:${String(fieldsData[key]).trim()}`)
        .join('|');
}

exports.fetchRedeems = async (req, res) => {
    try {
        const customerId = req.customer?._id;

        if (!customerId) {
            return res.status(401).json({ message: 'Unauthorized' });
        }

        const redeems = await Redeem.find({
            'redeemedBy.customer': customerId
        })
            .populate('product', 'name publisher logo href')
            .select('code product pack redeemedBy')
            .sort({ updatedAt: -1 })
            .lean();

        const result = redeems.map(redeem => {
            const entry = redeem.redeemedBy.find(
                r => r.customer.toString() === customerId.toString()
            );

            return {
                redeemCode: redeem.code,
                product: redeem.product,
                pack: redeem.pack,
                fieldsData: entry.fieldsData,
                redeemedAt: entry.redeemedAt
            };
        });

        res.json(result);
    }
    catch (err) {
        res.status(500).json({ message: 'Failed to fetch redeems' });
    }
};

exports.verifyRedeem = async (req, res) => {
    try {
        const { code } = req.body;
        const customerId = req.customer?._id;

        if (!code) {
            return res.status(400).json({ message: 'Redeem code required' });
        }

        if (!customerId) {
            return res.status(400).json({ message: 'Unauthorized' });
        }

        const redeem = await Redeem.findOne({ code: code.toUpperCase() })
            .populate('product', 'product_id href name publisher fields logo');

        if (!redeem) {
            return res.status(400).json({ message: 'Invalid redeem code' });
        }

        if (!redeem.isActive) {
            return res.status(400).json({ message: 'Redeem code inactive' });
        }

        if (redeem.expiresAt && redeem.expiresAt < new Date()) {
            return res.status(400).json({ message: 'Redeem code expired' });
        }

        if (redeem.redeemedCount >= redeem.quantity) {
            return res.status(400).json({ message: 'Redeem limit reached' });
        }

        const alreadyRedeemedByCustomer = redeem.redeemedBy.some(
            entry => entry.customer.toString() === customerId.toString()
        );

        if (alreadyRedeemedByCustomer) {
            return res.status(400).json({ message: 'You have already redeemed this code' });
        }

        return res.status(200).json({
            redeemId: redeem._id,
            product: redeem.product,
            pack: {
                name: redeem.pack.name,
                logo: redeem.pack.logo
            }
        });
    }
    catch (err) {
        return res.status(500).json({ message: 'Verification failed' });
    }
};

exports.topupRedeem = async (req, res) => {
    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');
    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN || !MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(400).json({ message: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const { redeemId, fieldsData } = req.body;
        const customerId = req.customer?._id;

        if (!customerId) {
            return res.status(400).json({ message: 'Unauthorized' });
        }

        if (!redeemId || !fieldsData || typeof fieldsData !== 'object') {
            return res.status(400).json({ message: 'Invalid request' });
        }

        const redeem = await Redeem.findById(redeemId)
            .populate('product', 'api href fields');

        if (!redeem) {
            return res.status(400).json({ message: 'Redeem not found' });
        }

        if (!redeem.isActive) {
            return res.status(400).json({ message: 'Redeem code inactive' });
        }

        if (redeem.expiresAt && redeem.expiresAt < new Date()) {
            return res.status(400).json({ message: 'Redeem code expired' });
        }

        const product = redeem.product;

        const requiredFields = product?.fields || [];

        for (const field of requiredFields) {
            const value = fieldsData[field];
            if (
                value === undefined ||
                value === null ||
                (typeof value === 'string' && value.trim() === '')
            ) {
                return res.status(400).json({ message: `Field "${field}" is required` });
            }
        }

        const isMobileLegends = product?.href?.includes('mobilelegends');

        if (isMobileLegends) {
            const userId = fieldsData['User ID'];
            const serverId = fieldsData['Server ID'];

            if (!userId || !serverId) {
                return res.status(400).json({ message: 'User ID and Server ID are required' });
            }

            const accountData = await getMLAccount(userId, serverId);
            if (!accountData) {
                return res.status(400).json({
                    error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.',
                });
            }

            const { countryCode: country } = accountData;

            const href = product.href.toLowerCase();

            if (href.includes('global')) {
                const disallowedCountries = ['PH', 'ID', 'MY', 'SG', 'RU'];
                if (disallowedCountries.includes(country)) {
                    const countryName = codeToNameMap[country] || country;
                    return res.status(400).json({ message: `This topup is not available for ${countryName} accounts` });
                }
            }
            else {
                const regionRestrictions = {
                    philippine: ['PH'],
                    indonesia: ['ID'],
                    malaysia: ['MY'],
                    singapore: ['SG']
                };

                for (const [key, allowedCountries] of Object.entries(regionRestrictions)) {
                    if (href.includes(key) && !allowedCountries.includes(country)) {
                        const allowedCountryName = codeToNameMap[allowedCountries[0]] || allowedCountries[0];
                        return res.status(400).json({ message: `This topup is available only for ${allowedCountryName} accounts` });
                    }
                }
            }
        }

        const fieldsSignature = normalizeFields(fieldsData);

        const updatedRedeem = await Redeem.findOneAndUpdate(
            {
                _id: redeemId,
                isActive: true,
                'redeemedBy.customer': { $ne: customerId },
                'redeemedBy.fieldsSignature': { $ne: fieldsSignature },
                $expr: { $lt: ['$redeemedCount', '$quantity'] }
            },
            {
                $inc: { redeemedCount: 1 },
                $push: {
                    redeemedBy: {
                        customer: customerId,
                        fieldsData,
                        fieldsSignature
                    }
                }
            },
            { new: true }
        );

        if (!updatedRedeem) {
            return res.status(400).json({ message: 'This account has already redeemed or limit reached' });
        }

        const combo = redeem.pack?.combo || [];
        const orderResponses = [];

        if (product.api === 'provider-1') {
            if (isMobileLegends) {
                for (let i = 0; i < combo.length; i++) {
                    const comboProductId = combo[i];

                    const requestParams = {
                        email: SMILE_ONE_EMAIL,
                        uid: SMILE_ONE_UID,
                        userid: fieldsData['User ID'],
                        zoneid: fieldsData['Server ID'],
                        product: 'mobilelegends',
                        productid: comboProductId,
                        time: Date.now()
                    };
                    requestParams.sign = generateSmileSign(requestParams);

                    const smileResponse = await axios.post(
                        `${SMILE_ONE_DOMAIN}/smilecoin/api/createorder`,
                        new URLSearchParams(requestParams).toString(),
                        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
                    );

                    const status = smileResponse?.data?.status;
                    if (
                        status === 20001 ||
                        status === 20008 ||
                        (status !== 200 && status !== 204)
                    ) {
                        return res.status(400).json({ message: 'Failed to topup pack' });
                    }

                    orderResponses.push({
                        status,
                        order_id: smileResponse?.data?.order_id,
                        price: smileResponse?.data?.price,
                        api: 'smile'
                    });
                }
            }
            else {
                return res.status(400).json({ message: 'Topup not available for this pack' });
            }
        }
        else if (product.api === 'provider-2') {
            for (let i = 0; i < combo.length; i++) {
                const path = 'order/create_order';
                const timestamp = Math.floor(Date.now() / 1000);
                const payload = JSON.stringify({
                    path,
                    data: {
                        'category': '1',
                        'product-id': combo[i],
                        'quantity': 1,
                        ...fieldsData
                    }
                });

                const STRING_TO_SIGN = payload + timestamp + path;
                const auth = crypto
                    .createHmac('sha256', MOOGOLD_SECRET_KEY)
                    .update(STRING_TO_SIGN)
                    .digest('hex');
                const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');

                const orderResponse = await axios.post(
                    `https://moogold.com/wp-json/v1/api/${path}`,
                    payload,
                    {
                        headers: {
                            timestamp,
                            auth,
                            Authorization: `Basic ${auth_basic}`,
                            'Content-Type': 'application/json'
                        }
                    }
                );

                const data = orderResponse?.data;

                if (data?.err_code === '111') {
                    return res.status(400).json({ message: 'Failed to topup pack' });
                }

                if (!data?.order_id || data?.status === 'refunded') {
                    return res.status(400).json({ message: 'Failed to topup pack' });
                }

                orderResponses.push({
                    api: 'moogold',
                    order_id: data.order_id,
                    price: data.total
                });
            }
        }
        else {
            return res.status(400).json({ message: 'Topup not available for this product' });
        }

        await Redeem.updateOne(
            {
                _id: redeemId,
                'redeemedBy.customer': customerId,
                'redeemedBy.fieldsSignature': fieldsSignature
            },
            {
                $set: {
                    'redeemedBy.$.orders': orderResponses
                }
            }
        );

        return res.status(200).json({ message: 'Topup successful' });
    }
    catch (err) {
        return res.status(500).json({ message: 'Redeem failed' });
    }
};