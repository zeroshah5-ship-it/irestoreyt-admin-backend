const axios = require('axios');
const crypto = require('crypto');
const Product = require('../models/Product');
const Pack = require('../models/Pack');
const CacheManager = require('../utils/cache');
const generateSmileSign = require('../utils/generate-sign');

exports.fetchSmileProduct = async (req, res) => {
    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const { product } = req.query;
        const isValidProduct = await Product.findOne({
            api: 'provider-1',
            href: new RegExp(`^${product}(?:/|$)`, 'i')
        });
        if (!isValidProduct?.packName) return res.status(404).json({ message: 'Product not allowed' });

        if (isValidProduct?.href) {
            const [allPacks, allowedPacks, offers] = await Promise.all([
                Pack.findOne({ name: isValidProduct.packName, type: 'All Packs' }),
                Pack.findOne({ name: isValidProduct.packName, type: 'Allowed Packs' }),
                Pack.findOne({ name: isValidProduct.packName, type: 'Offer Packs' }),
            ]);

            return res.status(200).json({
                packName: isValidProduct?.packName,
                product: allPacks?.packs ?? [],
                allowedPacks: allowedPacks?.packs ?? [],
                offers: offers?.packs ?? []
            });
        }
        return res.status(401).json({ message: 'href not found' });
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchMoogoldProduct = async (req, res) => {
    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const { product_id } = req.query;
        const isValidProduct = await Product.findOne({
            api: 'provider-2',
            product_id
        });
        if (!isValidProduct?.packName) return res.status(404).json({ message: 'Product not allowed' });

        if (isValidProduct?.product_id) {
            const [allPacks, allowedPacks, offers] = await Promise.all([
                Pack.findOne({ name: isValidProduct.packName, type: 'All Packs' }),
                Pack.findOne({ name: isValidProduct.packName, type: 'Allowed Packs' }),
                Pack.findOne({ name: isValidProduct.packName, type: 'Offer Packs' })
            ]);

            return res.status(200).json({
                packName: isValidProduct?.packName,
                product: allPacks?.packs ?? [],
                allowedPacks: allowedPacks?.packs ?? [],
                offers: offers?.packs ?? []
            });
        }
        return res.status(401).json({ message: 'product_id not found' });
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchSmileProducts = async (req, res) => {
    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const requestParams = {
            uid: SMILE_ONE_UID,
            email: SMILE_ONE_EMAIL,
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams);

        const response = await axios.post(`${SMILE_ONE_DOMAIN}/smilecoin/api/product`,
            new URLSearchParams(requestParams).toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        return res.status(200).json(response.data);
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchMoogoldProducts = async (req, res) => {
    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const category_id = 50;
        const path = 'product/list_product';
        const timestamp = Math.floor(Date.now() / 1000);
        const payload = JSON.stringify({ path, category_id });
        const STRING_TO_SIGN = payload + timestamp + path;
        const auth = crypto
            .createHmac('sha256', MOOGOLD_SECRET_KEY)
            .update(STRING_TO_SIGN)
            .digest('hex');
        const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');

        const response = await axios.post(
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

        res.status(200).json(response.data);
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchSmileAllPacks = async (req, res) => {
    const { game } = req.query;
    if (!game) return res.status(401).json({ error: 'game paramater is required' });

    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    if (!SMILE_ONE_UID || !SMILE_ONE_EMAIL || !SMILE_ONE_DOMAIN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const requestParams = {
            uid: SMILE_ONE_UID,
            email: SMILE_ONE_EMAIL,
            product: game,
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams);

        const response = await axios.post(`${SMILE_ONE_DOMAIN}/smilecoin/api/productlist`,
            new URLSearchParams(requestParams).toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        if (response.data.data.product) {
            return res.status(200).json(response.data.data.product);
        }
        else {
            return res.status(404).json({ message: 'Under maintenance' });
        }
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchMoogoldAllPacks = async (req, res) => {
    const { game } = req.query;
    if (!game) return res.status(401).json({ error: 'game paramater is required' });

    const MOOGOLD_PARTNER_ID = CacheManager.getInstance().getKey('MOOGOLD_PARTNER_ID');
    const MOOGOLD_SECRET_KEY = CacheManager.getInstance().getKey('MOOGOLD_SECRET_KEY');

    if (!MOOGOLD_PARTNER_ID || !MOOGOLD_SECRET_KEY) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    try {
        const path = 'product/product_detail';
        const timestamp = Math.floor(Date.now() / 1000);
        const payload = JSON.stringify({ path, product_id: game });
        const STRING_TO_SIGN = payload + timestamp + path;
        const auth = crypto
            .createHmac('sha256', MOOGOLD_SECRET_KEY)
            .update(STRING_TO_SIGN)
            .digest('hex');
        const auth_basic = Buffer.from(`${MOOGOLD_PARTNER_ID}:${MOOGOLD_SECRET_KEY}`).toString('base64');

        const response = await axios.post(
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

        if (response.data) {
            res.status(200).json(response.data);
        }
        else {
            return res.status(404).json({ message: 'Under maintenance' });
        }
    }
    catch (error) {
        return res.status(500).json({ message: 'Internal Server Error' });
    }
}

exports.fetchRanks = async (req, res) => {
    try {
        const packs = await Pack.findOne({ name: 'Rank Boost' });

        if (!packs || packs.packs.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(packs.packs);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}