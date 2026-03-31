const express = require('express');
const verifyAdmin = require('../middlewares/verify-admin');
const {
    getAllToggles,
    getToggle,
    toggleFeature,
    toggleMultiple
} = require('../controllers/featureToggleControllers');

const router = express.Router();

// All routes require admin authentication
router.use(verifyAdmin);

// Get all feature toggles status
router.get('/', getAllToggles);

// Get specific feature toggle status
router.get('/:feature', getToggle);

// Toggle single feature (SHOW/HIDE)
// Usage: PATCH /api/feature-toggles/RANK_BOOST?action=hide
router.patch('/:feature', toggleFeature);

// Toggle multiple features at once
// Usage: PATCH /api/feature-toggles/batch
// Body: { features: { RANK_BOOST: 'hide', ACCOUNTS: 'show' } }
router.patch('/', toggleMultiple);

module.exports = router;
