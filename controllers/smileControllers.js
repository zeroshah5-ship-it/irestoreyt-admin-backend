const crypto = require('crypto');
const axios = require('axios');
const Reseller = require('../models/Reseller');
const ResellerOrder = require('../models/ResellerOrder');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');

const getClientIp = (req) => {
    let ip =
        req.headers['cf-connecting-ip'] ||
        req.headers['x-real-ip'] ||
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.socket?.remoteAddress ||
        req.ip ||
        'unknown';

    if (ip === '::1') ip = '127.0.0.1';
    if (ip?.startsWith('::ffff:')) ip = ip.replace('::ffff:', '');

    return ip;
};

const enforceResellerIp = (req, reseller) => {
    const allowedIp = reseller.ipAddress || '0.0.0.0';
    if (allowedIp === '0.0.0.0') return true;
    const clientIp = getClientIp(req);
    return clientIp === allowedIp;
};

const normalizePrice = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return null;
    return Number(num.toFixed(2));
};

exports.createOrder = async (req, res) => {
    try {
        const RESELLER_SMILE_ONE_UID = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_UID');
        const RESELLER_SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_EMAIL');
        const RESELLER_SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_DOMAIN');

        if (!RESELLER_SMILE_ONE_UID || !RESELLER_SMILE_ONE_EMAIL || !RESELLER_SMILE_ONE_DOMAIN) {
            return res.status(401).json({ error: `[iRestoreYT]: Couldn't process your request at moment` });
        }

        const {
            email,
            uid,
            userid,
            zoneid,
            product,
            productid,
            time,
            sign
        } = req.body;

        if (!email || !uid || !userid || !zoneid || !product || !productid || !time || !sign) {
            return res.status(400).json({ message: "[iRestoreYT]: Missing required parameters" });
        }

        if (product !== 'mobilelegends') {
            return res.status(400).json({ message: "[iRestoreYT]: Only Mobile Legends allowed" });
        }

        const reseller = await Reseller.findOne({ SMILE_ONE_UID: uid, SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_UID or SMILE_ONE_EMAIL" });
        }

        if (!enforceResellerIp(req, reseller)) {
            return res.status(403).json({
                message: "[iRestoreYT]: Request not allowed from this IP"
            });
        }

        const paramsToVerify = { email, uid, userid, zoneid, product, productid, time };
        const sortedKeys = Object.keys(paramsToVerify).sort();

        let signString = '';
        for (const key of sortedKeys) {
            signString += `${key}=${paramsToVerify[key]}&`;
        }
        signString += reseller.SMILE_ONE_KEY;

        const serverSign = crypto
            .createHash('md5')
            .update(crypto.createHash('md5').update(signString).digest('hex'))
            .digest('hex');

        if (serverSign !== sign) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_KEY" });
        }

        if (reseller.type === 'subscription') {
            const validTill = reseller.subscription?.valid_till;

            if (!validTill) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription inactive. No valid subscription found.' });
            }

            if (new Date() > new Date(validTill)) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription expired. Please renew to continue.' });
            }
        }

        const MAX_TIME_DRIFT = 5 * 60 * 1000;
        const clientTime = Number(time);

        if (!Number.isFinite(clientTime)) {
            return res.status(400).json({ message: "[iRestoreYT]: Invalid time format" });
        }

        if (Math.abs(Date.now() - clientTime) > MAX_TIME_DRIFT) {
            return res.status(400).json({ message: "[iRestoreYT]: Invalid or expired time" });
        }

        const orderKey = crypto
            .createHash('sha256')
            .update(`${reseller._id}|${userid}|${zoneid}|${product}|${productid}|${time}`)
            .digest('hex');

        const existingOrder = await ResellerOrder.findOne({ order_key: orderKey });
        if (existingOrder) {
            return res.status(200).json(existingOrder.smile);
        }

        const productListParams = {
            uid: RESELLER_SMILE_ONE_UID,
            email: RESELLER_SMILE_ONE_EMAIL,
            product,
            time: Date.now()
        };
        productListParams.sign = generateSmileSign(productListParams, true);

        const productResp = await axios.post(
            `${RESELLER_SMILE_ONE_DOMAIN}/smilecoin/api/productlist`,
            new URLSearchParams(productListParams).toString(),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );

        const products = productResp?.data?.data?.product || [];
        const selectedProduct = products.find(p => p.id === String(productid));

        if (!selectedProduct) {
            return res.status(404).json({ message: "[Smile.One]: Invalid productid" });
        }

        const basePrice = Number(selectedProduct.price);
        const discount = Number(selectedProduct.discount || 0);

        if (Number.isNaN(basePrice) || Number.isNaN(discount)) {
            return res.status(500).json({ message: "[Smile.One]: Invalid price data" });
        }

        let productPrice = Math.round(Math.max(basePrice - discount, 0) * 10);

        if (reseller.walletBalance < productPrice) {
            const data = {
                status: 43210,
                message: "[iRestoreYT]: Insufficient reseller wallet balance"
            };
            return res.status(200).json(data);
        }

        const orderParams = {
            email: RESELLER_SMILE_ONE_EMAIL,
            uid: RESELLER_SMILE_ONE_UID,
            userid,
            zoneid,
            product,
            productid,
            time
        };
        orderParams.sign = generateSmileSign(orderParams, true);

        const smileResponse = await axios.post(
            `${RESELLER_SMILE_ONE_DOMAIN}/smilecoin/api/createorder`,
            new URLSearchParams(orderParams).toString(),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );

        const data = smileResponse.data;

        if (data.status !== 200 || data.message !== 'success') {
            return res.status(400).json(data);
        }

        const smilePrice = normalizePrice(data.price);
        if (smilePrice === null) {
            const data = {
                status: 43210,
                message: "[Smile.One]: Invalid smilePrice"
            };
            return res.status(200).json(data);
        }

        productPrice = Number(smilePrice.toFixed(2));

        const walletUpdate = await Reseller.updateOne(
            {
                _id: reseller._id,
                walletBalance: { $gte: productPrice }
            },
            [
                {
                    $set: {
                        walletBalance: {
                            $round: [
                                { $subtract: ["$walletBalance", productPrice] },
                                2
                            ]
                        }
                    }
                }
            ]
        );

        if (walletUpdate.modifiedCount === 0) {
            const data = {
                status: 43210,
                message: "[iRestoreYT]: Insufficient reseller wallet balance"
            };
            return res.status(200).json(data);
        }

        try {
            await ResellerOrder.create({
                order_key: orderKey,
                reseller_id: reseller._id,
                userid,
                zoneid,
                product,
                productid,
                productprice: productPrice,
                smile: data
            });
        }
        catch (err) {
            if (err.code === 11000) {
                const saved = await ResellerOrder.findOne({ order_key: orderKey });
                return res.status(200).json(saved.smile);
            }
            throw err;
        }

        return res.status(200).json(data);
    }
    catch (error) {
        return res.status(500).json({ message: "[iRestoreYT]: Internal Server Error" });
    }
};

exports.fetchProduct = async (req, res) => {
    try {
        const RESELLER_SMILE_ONE_UID = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_UID');
        const RESELLER_SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_EMAIL');
        const RESELLER_SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_DOMAIN');

        if (!RESELLER_SMILE_ONE_UID || !RESELLER_SMILE_ONE_EMAIL || !RESELLER_SMILE_ONE_DOMAIN) {
            return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
        }

        const {
            email,
            uid,
            time,
            sign
        } = req.body;

        if (!email) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_EMAIL" });
        else if (!uid) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_UID" });
        else if (!time) return res.status(400).json({ message: "[iRestoreYT]: Missing time" });
        else if (!sign) return res.status(400).json({ message: "[iRestoreYT]: Missing sign" });

        let reseller = await Reseller.findOne({ SMILE_ONE_UID: uid, SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_UID or SMILE_ONE_EMAIL" });
        }

        if (!enforceResellerIp(req, reseller)) {
            return res.status(403).json({
                message: "[iRestoreYT]: Request not allowed from this IP"
            });
        }

        const SMILE_ONE_KEY = reseller.SMILE_ONE_KEY;

        const paramsToVerify = { email, uid, time };
        const sortedKeys = Object.keys(paramsToVerify).sort();

        let signString = '';
        sortedKeys.forEach(key => {
            signString += `${key}=${paramsToVerify[key]}&`;
        });
        signString += SMILE_ONE_KEY;

        const serverSign = crypto
            .createHash('md5')
            .update(crypto.createHash('md5').update(signString).digest('hex'))
            .digest('hex');

        if (serverSign !== sign) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_KEY" });
        }

        if (reseller.type === 'subscription') {
            const validTill = reseller.subscription?.valid_till;

            if (!validTill) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription inactive. No valid subscription found.' });
            }

            if (new Date() > new Date(validTill)) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription expired. Please renew to continue.' });
            }
        }

        const requestParams = {
            uid: RESELLER_SMILE_ONE_UID,
            email: RESELLER_SMILE_ONE_EMAIL,
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams, true);

        const response = await axios.post(
            `${RESELLER_SMILE_ONE_DOMAIN}/smilecoin/api/product`,
            new URLSearchParams(requestParams).toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        return res.status(200).json(response.data);
    }
    catch (error) {
        return res.status(500).json({ message: "[iRestoreYT]: Internal Server Error" });
    }
}

exports.fetchProductList = async (req, res) => {
    try {
        const RESELLER_SMILE_ONE_UID = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_UID');
        const RESELLER_SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_EMAIL');
        const RESELLER_SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_DOMAIN');

        if (!RESELLER_SMILE_ONE_UID || !RESELLER_SMILE_ONE_EMAIL || !RESELLER_SMILE_ONE_DOMAIN) {
            return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
        }

        const {
            email,
            uid,
            product,
            time,
            sign
        } = req.body;

        if (!email) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_EMAIL" });
        else if (!uid) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_UID" });
        else if (!product) return res.status(400).json({ message: "[iRestoreYT]: Missing product" });
        else if (product !== "mobilelegends") return res.status(400).json({ message: "[iRestoreYT]: Only Mobile Legends allowed" });
        else if (!time) return res.status(400).json({ message: "[iRestoreYT]: Missing time" });
        else if (!sign) return res.status(400).json({ message: "[iRestoreYT]: Missing sign" });

        let reseller = await Reseller.findOne({ SMILE_ONE_UID: uid, SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_UID or SMILE_ONE_EMAIL" });
        }

        if (!enforceResellerIp(req, reseller)) {
            return res.status(403).json({
                message: "[iRestoreYT]: Request not allowed from this IP"
            });
        }

        const SMILE_ONE_KEY = reseller.SMILE_ONE_KEY;

        const paramsToVerify = { email, uid, product, time };
        const sortedKeys = Object.keys(paramsToVerify).sort();

        let signString = '';
        sortedKeys.forEach(key => {
            signString += `${key}=${paramsToVerify[key]}&`;
        });
        signString += SMILE_ONE_KEY;

        const serverSign = crypto
            .createHash('md5')
            .update(crypto.createHash('md5').update(signString).digest('hex'))
            .digest('hex');

        if (serverSign !== sign) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_KEY" });
        }

        if (reseller.type === 'subscription') {
            const validTill = reseller.subscription?.valid_till;

            if (!validTill) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription inactive. No valid subscription found.' });
            }

            if (new Date() > new Date(validTill)) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription expired. Please renew to continue.' });
            }
        }

        const requestParams = {
            uid: RESELLER_SMILE_ONE_UID,
            email: RESELLER_SMILE_ONE_EMAIL,
            product,
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams, true);

        const response = await axios.post(`${RESELLER_SMILE_ONE_DOMAIN}/smilecoin/api/productlist`,
            new URLSearchParams(requestParams).toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        return res.status(200).json(response.data);
    }
    catch (error) {
        return res.status(500).json({ message: "[iRestoreYT]: Internal Server Error" });
    }
}

exports.getRole = async (req, res) => {
    try {
        const RESELLER_SMILE_ONE_UID = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_UID');
        const RESELLER_SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_EMAIL');
        const RESELLER_SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_DOMAIN');

        if (!RESELLER_SMILE_ONE_UID || !RESELLER_SMILE_ONE_EMAIL || !RESELLER_SMILE_ONE_DOMAIN) {
            return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
        }

        const {
            email,
            uid,
            userid,
            zoneid,
            product,
            productid,
            time,
            sign
        } = req.body;

        if (!email) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_EMAIL" });
        else if (!uid) return res.status(400).json({ message: "[iRestoreYT]: Missing SMILE_ONE_UID" });
        else if (!userid) return res.status(400).json({ message: "[iRestoreYT]: Missing Mobile Legends userid" });
        else if (!zoneid) return res.status(400).json({ message: "[iRestoreYT]: Missing Mobile Legends zoneid" });
        else if (!product) return res.status(400).json({ message: "[iRestoreYT]: Missing product" });
        else if (product !== "mobilelegends") return res.status(400).json({ message: "[iRestoreYT]: Only Mobile Legends allowed" });
        else if (!productid) return res.status(400).json({ message: "[iRestoreYT]: Missing productid" });
        else if (!time) return res.status(400).json({ message: "[iRestoreYT]: Missing time" });
        else if (!sign) return res.status(400).json({ message: "[iRestoreYT]: Missing sign" });

        let reseller = await Reseller.findOne({ SMILE_ONE_UID: uid, SMILE_ONE_EMAIL: email });

        if (!reseller) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_UID or SMILE_ONE_EMAIL" });
        }

        if (!enforceResellerIp(req, reseller)) {
            return res.status(403).json({
                message: "[iRestoreYT]: Request not allowed from this IP"
            });
        }

        const SMILE_ONE_KEY = reseller.SMILE_ONE_KEY;

        const paramsToVerify = { email, uid, userid, zoneid, product, productid, time };
        const sortedKeys = Object.keys(paramsToVerify).sort();

        let signString = '';
        sortedKeys.forEach(key => {
            signString += `${key}=${paramsToVerify[key]}&`;
        });
        signString += SMILE_ONE_KEY;

        const serverSign = crypto
            .createHash('md5')
            .update(crypto.createHash('md5').update(signString).digest('hex'))
            .digest('hex');

        if (serverSign !== sign) {
            return res.status(403).json({ message: "[iRestoreYT]: Invalid SMILE_ONE_KEY" });
        }

        if (reseller.type === 'subscription') {
            const validTill = reseller.subscription?.valid_till;

            if (!validTill) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription inactive. No valid subscription found.' });
            }

            if (new Date() > new Date(validTill)) {
                return res.status(403).json({ message: '[iRestoreYT]: Subscription expired. Please renew to continue.' });
            }
        }

        const requestParams = {
            uid: RESELLER_SMILE_ONE_UID,
            email: RESELLER_SMILE_ONE_EMAIL,
            userid,
            zoneid,
            product,
            productid,
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams, true);

        const response = await axios.post(
            `${RESELLER_SMILE_ONE_DOMAIN}/smilecoin/api/getrole`,
            new URLSearchParams(requestParams).toString(),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        return res.status(200).json(response.data);
    }
    catch (error) {
        return res.status(500).json({ message: "[iRestoreYT]: Internal Server Error" });
    }
};

// const data = {
//     status: 200,
//     message: 'success',
//     order_id: 'S260202163029767LZML',
//     price: productPrice,
//     info: null
// }