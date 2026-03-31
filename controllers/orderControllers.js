const qs = require('qs');
const axios = require('axios');
const Product = require('../models/Product');
const Order = require('../models/Order');
const Pack = require('../models/Pack');
const CacheManager = require('../utils/cache');
const getMLAccount = require('../utils/get-ml-account');
const countryData = require('../data/country-data');
const { updateCustomerActivity } = require('../../../admin/backend/controllers/customerAnalyticsControllers');
const codeToNameMap = Object.fromEntries(
    Object.entries(countryData).map(([name, code]) => [code, name])
);

const comboMap = {
    22590: '50+50',
    22591: '150+150',
    22592: '250+250',
    22593: '500+500',
    16642: 'Weekly Diamond Pass',
    26555: 'Weekly Elite Bundle',
    26556: 'Monthly Epic Bundle'
};

function validateEligiblePack({ name, combo, eligiblePacks }) {
    const comboId = combo?.[0];
    const packId = comboMap[comboId];

    if (!eligiblePacks?.length || !packId) {
        return { ok: true };
    }

    const isFirstDiamondPack = ['50+50', '150+150', '250+250', '500+500'].includes(packId);

    const shouldValidate = isFirstDiamondPack ? name?.includes('First') : true;

    if (shouldValidate) {
        const packEligibility = eligiblePacks.find(p => p.id === packId);

        if (!packEligibility?.eligible) {
            return { ok: false };
        }
    }

    return { ok: true };
}
exports.orderManual = async (req, res) => {
    const customer_id = req.customer?._id;
    const {
        productId,
        manualProvider = 'MANUAL_APPROVAL',
        whatsappNumber,
        userId,
        serverId,
        customFields,
        itemName,
        price
    } = req.body;

    try {
        if (!productId) return res.status(400).json({ error: 'productId is required' });

        const product = await Product.findById(productId);
        if (!product) return res.status(404).json({ error: 'Product not found' });
        if (product.flowType !== 'MANUAL')
            return res.status(400).json({ error: 'This product is not manual' });

        const allowedProviders = product.manualProvider?.length ? product.manualProvider : ['MANUAL_APPROVAL', 'WHATSAPP'];
        if (!allowedProviders.includes(manualProvider))
            return res.status(400).json({ error: 'Manual provider not allowed for this product' });

        if (!userId && !customFields)
            return res.status(400).json({ error: 'User details are required' });

        const manualTopup = {
            user_id: userId || undefined,
            server_id: serverId || undefined,
            user: customFields ? JSON.stringify(customFields) : undefined,
            delivered: 'PENDING'
        };

        const newOrder = new Order({
            customer_id,
            type: 'topup',
            status: 'PENDING',
            topup: manualTopup,
            details: {
                product: product.href || product._id?.toString(),
                item: itemName || product.name,
                price: Number(price) || 0
            },
            flowType: 'MANUAL',
            manual: {
                isManual: true,
                provider: manualProvider,
                whatsappNumber: whatsappNumber || product.whatsappNumber || '',
                actionStatus: 'PENDING'
            }
        });

        await newOrder.save();

        return res.status(201).json({ message: 'Manual order placed', orderId: newOrder._id });
    }
    catch (error) {
        return res.status(500).json({ error: 'Internal Server Error' });
    }
};

exports.orderML = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    const { userid, zoneid, provider, product, name, combo, price } = req.body;

    if (!userid) return res.status(400).json({ error: 'User ID is required' });
    else if (!zoneid) return res.status(400).json({ error: 'Server ID is required' });
    else if (!provider) return res.status(400).json({ error: 'Provider is required' });
    else if (!product) return res.status(400).json({ error: 'Product is required' });
    else if (!name) return res.status(400).json({ error: 'Pack name is required' });
    else if (!combo || !combo.length) return res.status(400).json({ error: 'Pack combo is required' });
    else if (!price) return res.status(400).json({ error: 'Pack price is required' });

    const productInfo = await Product.findOne({
        api: provider,
        $or: [
            { href: new RegExp(`^${product}(?:/|$)`, 'i') },
            { product_id: product }
        ]
    });
    if (!productInfo?.packName) return res.status(404).json({ error: 'Product not allowed' });

    const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
    const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });

    const mlAllPacks = allPacks?.packs ?? [];
    const mlAllowedPacks = allowedPacks?.packs ?? [];

    if (!mlAllowedPacks.some(pack => JSON.stringify(pack.combo) === JSON.stringify(combo))) {
        return res.status(400).json({ error: 'This pack is not allowed for this product' });
    }

    const matchingPack = mlAllPacks.find(pack => pack.name === name && JSON.stringify(pack.combo) === JSON.stringify(combo));
    if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
    if (parseFloat(req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price) !== parseFloat(price)) {
        return res.status(400).json({ error: 'Invalid price' });
    }

    const accountData = await getMLAccount(userid, zoneid);
    if (!accountData) {
        return res.status(400).json({
            error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.',
        });
    }

    const { countryCode: country, eligiblePacks } = accountData;

    const validation = validateEligiblePack({ name, combo, eligiblePacks });
    if (!validation.ok) {
        return res.status(400).json({ error: 'Not available at the moment for your account' });
    }

    const href = productInfo.href.toLowerCase();

    if (href.includes('global')) {
        const disallowedCountries = ['PH', 'ID', 'MY', 'SG', 'RU'];
        if (disallowedCountries.includes(country)) {
            const countryName = codeToNameMap[country] || country;
            return res.status(400).json({
                error: `This topup is not available for ${countryName} account`,
            });
        }
    }
    else {
        const regionRestrictions = {
            philippine: ['PH'],
            indonesia: ['ID'],
            malaysia: ['MY'],
            singapore: ['SG'],
        };

        for (const [key, allowedCountries] of Object.entries(regionRestrictions)) {
            if (href.includes(key) && !allowedCountries.includes(country)) {
                const allowedCountryName = codeToNameMap[allowedCountries[0]] || allowedCountries[0];
                return res.status(400).json({
                    error: `This topup is available only for ${allowedCountryName} account`,
                });
            }
        }
    }

    let amount = Number(price);

    if (!req.customer?.isReseller) {
        const validDiscount = req.customer?.discount > 0 && req.customer?.discount <= 99;
        if (validDiscount) {
            const discountAmount = amount * (req.customer.discount / 100);
            if (amount - discountAmount >= 1) {
                amount = Math.round(amount - discountAmount);
            }
        }
    }

    try {
        const orderResponse = await axios.post(
            `${PG_URL}/api/create-order`,
            qs.stringify({
                user_token: PG_TOKEN,
                amount
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        if (!orderResponse.data.status) {
            return res.status(400).json({ error: 'Failed to create QR code' });
        }

        const paymentResponse = await axios.get(orderResponse.data.result.payment_url);
        const html = paymentResponse.data;

        const qrMatch = html.match(/src=["'](https:\/\/api\.qrserver\.com\/[^"']+)["']/i);
        const postUrlMatch = html.match(/url\s*:\s*['"](https?:\/\/[^'"]*payment-status[^'"]*)['"]/i);
        const upiIntentMatch = html.match(/window\.location\.href=['"](paytmmp:\/\/[^'"]+)['"]/i);
        const tnMatch = upiIntentMatch?.[1]?.match(/(?:[?&])tn=([^&]+)/);
        const logoMatch = html.match(/<div\s+class=["']qr-overlay["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']+)["']/i);

        if (qrMatch[1] && postUrlMatch[1] && upiIntentMatch[1] && tnMatch?.[1]) {
            const newOrder = new Order({
                customer_id,
                type: 'topup',
                status: 'PENDING',
                topup: {
                    user_id: userid,
                    server_id: zoneid,
                    items: combo
                },
                details: {
                    product,
                    item: name,
                    price: amount
                },
                gateway: {
                    order_id: orderResponse.data.result.orderId,
                    verify_url: postUrlMatch[1],
                    byte_id: tnMatch[1]
                }
            });
            await newOrder.save();

            // Track order creation activity
            try {
                await updateCustomerActivity(customer_id, 'order');
            } catch (activityError) {
                console.error('Failed to update activity:', activityError);
            }

            return res.status(200).json({
                order_id: orderResponse.data.result.orderId,
                svg: qrMatch[1],
                intent: upiIntentMatch[1],
                logo: logoMatch?.[1] || null,
                price: amount
            });
        }
        else {
            return res.status(400).json({ error: 'Failed to fetch QR code' });
        }
    }
    catch (error) {
        return res.status(500).json({ error: error?.response?.data?.error || 'Internal Server Error' });
    }
}

exports.orderOtherProduct = async (req, res) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) {
        return res.status(401).json({ error: `Couldn't process your request at moment. Try again later...` });
    }

    const customer_id = req.customer._id;
    const { user, provider, product, name, combo, price } = req.body;

    let parsedUser;
    try {
        parsedUser = JSON.parse(user);
        if (!Array.isArray(parsedUser)) throw new Error('Invalid format');
    } catch {
        return res.status(400).json({ error: 'Invalid user data format' });
    }
    for (const [key, value] of parsedUser) {
        if (!value || value.trim() === '') {
            return res.status(400).json({ error: `${key} is required` });
        }
    }

    if (!provider) return res.status(400).json({ error: 'Provider is required' });
    else if (!product) return res.status(400).json({ error: 'Product is required' });
    else if (!name) return res.status(400).json({ error: 'Pack name is required' });
    else if (!combo || !combo.length) return res.status(400).json({ error: 'Pack combo is required' });
    else if (!price) return res.status(400).json({ error: 'Pack price is required' });

    const productInfo = await Product.findOne({
        api: provider,
        $or: [
            { href: new RegExp(`^${product}(?:/|$)`, 'i') },
            { product_id: product }
        ]
    });
    if (!productInfo?.packName) return res.status(404).json({ error: 'Product not allowed' });

    const allPacks = await Pack.findOne({ name: productInfo.packName, type: 'All Packs' });
    const allowedPacks = await Pack.findOne({ name: productInfo.packName, type: 'Allowed Packs' });

    const mlAllPacks = allPacks?.packs ?? [];
    const mlAllowedPacks = allowedPacks?.packs ?? [];

    if (!mlAllowedPacks.some(pack => JSON.stringify(pack.combo) === JSON.stringify(combo))) {
        return res.status(400).json({ error: 'This pack is not allowed for this product' });
    }

    const matchingPack = mlAllPacks.find(pack => pack.name === name && JSON.stringify(pack.combo) === JSON.stringify(combo));
    if (!matchingPack) return res.status(400).json({ error: 'Invalid pack selection' });
    if (parseFloat(req.customer?.isReseller ? matchingPack.reseller_price : matchingPack.price) !== parseFloat(price)) {
        return res.status(400).json({ error: 'Invalid price' });
    }

    let amount = Number(price);

    if (!req.customer?.isReseller) {
        const validDiscount = req.customer?.discount > 0 && req.customer?.discount <= 99;
        if (validDiscount) {
            const discountAmount = amount * (req.customer.discount / 100);
            if (amount - discountAmount >= 1) {
                amount = Math.round(amount - discountAmount);
            }
        }
    }

    try {
        const orderResponse = await axios.post(
            `${PG_URL}/api/create-order`,
            qs.stringify({
                user_token: PG_TOKEN,
                amount
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        if (!orderResponse.data.status) {
            return res.status(400).json({ error: 'Failed to create QR code' });
        }

        const paymentResponse = await axios.get(orderResponse.data.result.payment_url);
        const html = paymentResponse.data;

        const qrMatch = html.match(/src=["'](https:\/\/api\.qrserver\.com\/[^"']+)["']/i);
        const postUrlMatch = html.match(/url\s*:\s*['"](https?:\/\/[^'"]*payment-status[^'"]*)['"]/i);
        const upiIntentMatch = html.match(/window\.location\.href=['"](paytmmp:\/\/[^'"]+)['"]/i);
        const tnMatch = upiIntentMatch?.[1]?.match(/(?:[?&])tn=([^&]+)/);
        const logoMatch = html.match(/<div\s+class=["']qr-overlay["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']+)["']/i);

        if (qrMatch[1] && postUrlMatch[1] && upiIntentMatch[1] && tnMatch?.[1]) {
            const newOrder = new Order({
                customer_id,
                type: 'topup',
                status: 'PENDING',
                topup: {
                    user,
                    items: combo
                },
                details: {
                    product,
                    item: name,
                    price: amount
                },
                gateway: {
                    order_id: orderResponse.data.result.orderId,
                    verify_url: postUrlMatch[1],
                    byte_id: tnMatch[1]
                }
            });
            await newOrder.save();

            // Track order creation activity
            try {
                await updateCustomerActivity(customer_id, 'order');
            } catch (activityError) {
                console.error('Failed to update activity:', activityError);
            }

            return res.status(200).json({
                order_id: orderResponse.data.result.orderId,
                svg: qrMatch[1],
                intent: upiIntentMatch[1],
                logo: logoMatch?.[1] || null,
                price: amount
            });
        }
        else {
            return res.status(400).json({ error: 'Failed to fetch QR code' });
        }
    }
    catch (error) {
        return res.status(500).json({ error: error?.response?.data?.error || 'Internal Server Error' });
    }
}

exports.cancelOrder = async (req, res) => {
    const { id, order_id } = req.query;
    if (!id && !order_id) return res.status(400).json({ error: 'Document ID or Order ID is required' });

    try {
        let order;
        if (id) order = await Order.findById(id);
        else order = await Order.findOne({ 'gateway.order_id': order_id });

        if (!order) return res.status(400).json({ error: 'Order not found' });
        if (order.status !== 'PENDING') return res.status(400).json({ error: 'Only PENDING order can be cancelled' });

        order.status = 'CANCELLED';
        order.topup.delivered = 'FAILED';
        await order.save();

        return res.status(200).json({ message: 'Order cancelled successfully!' });
    }
    catch (error) {
        return res.status(500).json({ error: 'Internal Server Error' });
    }
}