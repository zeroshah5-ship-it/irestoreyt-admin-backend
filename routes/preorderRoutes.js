const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const verifyAdmin = require('../middlewares/verify-admin');
const GameConfig = require('../models/GameConfig');
const {
    createPreorder,
    payPreorder,
    verifyPreorderPayment,
    getPreorderStatus,
    getCustomerPreorders,
    autoProcessPreorders,
    getPreorderAnalytics
} = require('../controllers/preorderControllers');

const router = express.Router();

// Public: check if a product/game supports preorder
router.get('/info', async (req, res) => {
    try {
        const { product } = req.query;
        if (!product) return res.json({ supportsPreorder: false });

        const gameCode = product.toLowerCase().split('/')[0];
        const gameConfig = await GameConfig.findOne({ code: gameCode, isActive: true });

        let daysLeft = null;
        let releaseAt = gameConfig?.releaseAt || null;
        if (releaseAt && new Date(releaseAt) > new Date()) {
            daysLeft = Math.ceil((new Date(releaseAt) - new Date()) / (1000 * 60 * 60 * 24));
        }

        // If config missing, default to allowing preorder with optimistic defaults
        if (!gameConfig) {
            return res.json({
                supportsPreorder: true,
                gameCode,
                gameName: gameCode,
                releaseAt: null,
                daysLeft: null,
                minMinutes: 20,
                maxDays: 30
            });
        }

        return res.json({
            supportsPreorder: gameConfig.supportsPreorder !== false,
            gameCode: gameConfig.code,
            gameName: gameConfig.name,
            releaseAt,
            daysLeft,
            minMinutes: 20,
            maxDays: 30
        });
    } catch {
        return res.json({ supportsPreorder: false });
    }
});

// Customer endpoints (require authentication)
router.post('/', verifyCustomer, createPreorder);
router.post('/pay', verifyCustomer, payPreorder);
router.get('/verify/:orderId', verifyCustomer, verifyPreorderPayment);
router.get('/:orderId', verifyCustomer, getPreorderStatus);
router.get('/', verifyCustomer, getCustomerPreorders);

// Admin endpoints
router.post('/admin/auto-process', verifyAdmin, autoProcessPreorders);
router.get('/admin/analytics', verifyAdmin, getPreorderAnalytics);

module.exports = router;
