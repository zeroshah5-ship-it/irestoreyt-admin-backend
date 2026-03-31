const axios = require('axios');
const Badge = require('../models/Badge');
const Banner = require('../models/Banner');
const Order = require('../models/Order');
const Account = require('../models/Account');
const Pack = require('../models/Pack');
const Product = require('../models/Product');
const Gift = require('../models/Gift');
const FeatureToggle = require('../models/FeatureToggle');
const CacheManager = require('../utils/cache');
const getMLAccount = require('../utils/get-ml-account');

exports.getHome = async (req, res) => {
    try {
        // Fetch all data in parallel
        const [banners, offers, products, toggles, rankBoost, accounts] = await Promise.all([
            Banner.find(),
            Pack.find({ type: 'Offer Packs' }),
            Product.find({}).sort({ order: 1 }).select('-createdAt -updatedAt -__v'),
            FeatureToggle.find().lean(), // Feature toggles for visibility control
            Pack.findOne({ name: 'Rank Boost' }), // Rank boost data
            Account.find() // Accounts data
        ]);

        // Create a map for quick toggle lookup
        const toggleMap = {};
        toggles.forEach(toggle => {
            toggleMap[toggle.featureName] = toggle.isVisible;
        });

        // Build response with conditional features
        const response = {
            banners,
            offers,
            products,
            contact: {
                WhatsApp: CacheManager.getInstance().getKey('WHATSAPP_NUMBER')
            }
        };

        // Add rank_boost only if visible
        if (toggleMap['RANK_BOOST'] !== false && rankBoost) {
            response.rank_boost = rankBoost.packs || [];
        }

        // Add accounts only if visible
        if (toggleMap['ACCOUNTS'] !== false && accounts && accounts.length > 0) {
            response.accounts = accounts;
        }

        res.status(200).json(response);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getBadges = async (req, res) => {
    try {
        const badges = await Badge.find();

        if (!badges || badges.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(badges);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getBanners = async (req, res) => {
    try {
        const banners = await Banner.find();

        if (!banners || banners.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(banners);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getLeaderboard = async (req, res) => {
    try {
        const leaderboard = await Order.aggregate([
            {
                $match: {
                    status: 'COMPLETED',
                    $or: [
                        { type: 'topup' },
                        {
                            type: 'wallet',
                            'details.item': { $not: { $regex: /Wallet Topup/i } }
                        }
                    ]
                }
            },
            {
                $group: {
                    _id: '$customer_id',
                    amount: {
                        $sum: {
                            $cond: [
                                { $ifNull: ['$gateway.price', false] },
                                { $toDouble: '$gateway.price' },
                                { $toDouble: '$details.price' }
                            ]
                        }
                    }
                }
            },
            { $match: { amount: { $gt: 0 } } },
            { $sort: { amount: -1 } },
            { $limit: 50 },
            {
                $lookup: {
                    from: 'customers',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'customer'
                }
            },
            { $unwind: '$customer' },
            {
                $project: {
                    _id: 0,
                    name: '$customer.name',
                    avatar: {
                        $ifNull: ['$customer.googleAvatar', '$customer.avatar']
                    },
                    amount: 1
                }
            }
        ]);

        res.status(200).json(leaderboard);
    }
    catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getAccounts = async (req, res) => {
    try {
        const accounts = await Account.find();

        if (!accounts || accounts.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(accounts);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getSearchItems = async (req, res) => {
    try {
        const searches = await Pack.findOne({ name: 'Search Items' });

        if (!searches || searches.packs.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(searches.packs);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getGifts = async (req, res) => {
    try {
        const gifts = await Gift.find();

        if (!gifts || gifts.length === 0) {
            return res.status(200).json([]);
        }

        res.status(200).json(gifts);
    }
    catch (err) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getHeroes = async (req, res) => {
    try {
        const requestBody = {
            pageSize: 200,
            fields: [
                'hero.data.name',
                'hero.data.smallmap'
            ]
        }

        const response = await axios.post('https://api.gms.moontontech.com/api/gms/source/2669606/2756564', requestBody, {
            headers: { 'Content-Type': 'application/json' }
        });

        if (response.data.code === 0 && response.data.message === 'OK') {
            const heroes = response.data.data.records.map(item => ({
                name: item.data.hero.data.name,
                image: item.data.hero.data.smallmap
            }));
            res.status(200).json(heroes);
        }
        else {
            res.status(400).json([]);
        }
    }
    catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.getHeroRank = async (req, res) => {
    const API_URLS = {
        1: 'https://api.gms.moontontech.com/api/gms/source/2669606/2756567',
        3: 'https://api.gms.moontontech.com/api/gms/source/2669606/2756568',
        7: 'https://api.gms.moontontech.com/api/gms/source/2669606/2756569',
        15: 'https://api.gms.moontontech.com/api/gms/source/2669606/2756565',
        30: 'https://api.gms.moontontech.com/api/gms/source/2669606/2756570'
    };

    const CATEGORY_VALUES = {
        all: '101',
        epic: '5',
        legend: '6',
        mythic: '7',
        mythic_honor: '8',
        mythic_glory: '9'
    };

    try {
        const { day, category, page = 1 } = req.query;

        if (!API_URLS[day] || !CATEGORY_VALUES[category]) {
            return res.status(400).json({ error: 'Invalid day or category parameter' });
        }

        const requestBody = {
            pageSize: 20,
            pageIndex: parseInt(page, 10),
            filters: [
                {
                    field: 'bigrank',
                    operator: 'eq',
                    value: CATEGORY_VALUES[category]
                },
                {
                    field: 'match_type',
                    operator: 'eq',
                    value: 0
                }
            ],
            sorts: [
                {
                    data: {
                        field: 'main_hero_win_rate',
                        order: 'desc'
                    },
                    type: 'sequence'
                },
                {
                    data: {
                        field: 'main_heroid',
                        order: 'desc'
                    },
                    type: 'sequence'
                }
            ],
            fields: [
                'main_hero',
                'main_hero_appearance_rate',
                'main_hero_win_rate',
                'main_hero_ban_rate',
                // 'main_hero_channel',
                // 'main_heroid',
                'data.sub_hero.hero',
                // 'data.sub_hero.hero_channel',
                // 'data.sub_hero.increase_win_rate',
                // 'data.sub_hero.heroid'
            ]
        };

        const response = await axios.post(API_URLS[day], requestBody, {
            headers: { 'Content-Type': 'application/json' }
        });

        if (response.data.code === 0 && response.data.message === 'OK') {
            res.status(200).json(response.data.data.records);
        }
        else {
            res.status(400).json([]);
        }
    }
    catch (error) {
        res.status(500).json({ error: 'Internal Server Error' });
    }
}

exports.checkMLUser = async (req, res) => {
    const { userid, zoneid } = req.query;
    if (!userid) return res.status(400).json({ error: 'User ID is required' });
    else if (!zoneid) return res.status(400).json({ error: 'Server ID is required' });

    const accountData = await getMLAccount(userid, zoneid);
    if (!accountData) {
        return res.status(400).json({
            error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.',
        });
    }

    const { username: nickname, countryCode: country } = accountData;

    if (!nickname || !country) return res.status(400).json({ error: 'Invalid Mobile Legends account! Please check your User ID and Server ID.' });
    else return res.status(200).json({ message: 'Account found' });
}