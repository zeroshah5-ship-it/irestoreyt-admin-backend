const express = require('express');
const verifyAdmin = require('../middlewares/verify-admin');
const {
    createGameConfig,
    updateGameConfig,
    toggleGameActive,
    getAllGameConfigs,
    getActiveGameConfigs,
    getGameConfigByCode,
    deleteGameConfig
} = require('../controllers/gameConfigControllers');

const router = express.Router();

// Admin endpoints (protected)
router.post('/', verifyAdmin, createGameConfig);
router.get('/admin/all', verifyAdmin, getAllGameConfigs);
router.put('/:configId', verifyAdmin, updateGameConfig);
router.patch('/:configId/toggle', verifyAdmin, toggleGameActive);
router.delete('/:configId', verifyAdmin, deleteGameConfig);

// Public endpoints
router.get('/active', getActiveGameConfigs);
router.get('/code/:code', getGameConfigByCode);

module.exports = router;
