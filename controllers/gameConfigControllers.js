const GameConfig = require('../models/GameConfig');
const logger = require('../utils/logger');

// Create new game config
exports.createGameConfig = async (req, res) => {
    try {
        const { code, name, publisher, orderMode, supportsPreorder, releaseAt, meta, notes } = req.body;

        if (!code || !name || !publisher) {
            return res.status(400).json({ error: 'Code, name, and publisher are required' });
        }

        const existingConfig = await GameConfig.findOne({ code: code.toLowerCase() });
        if (existingConfig) {
            return res.status(409).json({ error: 'Game config with this code already exists' });
        }

        const newConfig = new GameConfig({
            code: code.toLowerCase(),
            name,
            publisher,
            orderMode: orderMode || 'AUTO',
            supportsPreorder: supportsPreorder || false,
            releaseAt,
            meta,
            notes
        });

        await newConfig.save();

        logger.info(JSON.stringify({
            type: 'GAME_CONFIG_CREATED',
            adminId: req.admin._id,
            gameCode: code,
            orderMode: orderMode || 'AUTO'
        }));

        return res.status(201).json({
            message: 'Game config created successfully',
            config: newConfig
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'CREATE_GAME_CONFIG_ERROR',
            adminId: req.admin._id,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to create game config' });
    }
};

// Update game config
exports.updateGameConfig = async (req, res) => {
    try {
        const { configId } = req.params;
        const { name, publisher, orderMode, supportsPreorder, releaseAt, meta, notes } = req.body;

        const config = await GameConfig.findByIdAndUpdate(
            configId,
            {
                $set: {
                    ...(name && { name }),
                    ...(publisher && { publisher }),
                    ...(orderMode && { orderMode }),
                    ...(supportsPreorder !== undefined && { supportsPreorder }),
                    ...(releaseAt && { releaseAt }),
                    ...(meta && { meta }),
                    ...(notes && { notes })
                }
            },
            { new: true, runValidators: true }
        );

        if (!config) {
            return res.status(404).json({ error: 'Game config not found' });
        }

        logger.info(JSON.stringify({
            type: 'GAME_CONFIG_UPDATED',
            adminId: req.admin._id,
            gameCode: config.code,
            updates: { name, publisher, orderMode, supportsPreorder }
        }));

        return res.status(200).json({
            message: 'Game config updated successfully',
            config
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'UPDATE_GAME_CONFIG_ERROR',
            adminId: req.admin._id,
            configId: req.params.configId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to update game config' });
    }
};

// Toggle game active/inactive
exports.toggleGameActive = async (req, res) => {
    try {
        const { configId } = req.params;

        const config = await GameConfig.findById(configId);
        if (!config) {
            return res.status(404).json({ error: 'Game config not found' });
        }

        config.isActive = !config.isActive;
        await config.save();

        logger.info(JSON.stringify({
            type: 'GAME_CONFIG_TOGGLED',
            adminId: req.admin._id,
            gameCode: config.code,
            newStatus: config.isActive ? 'ACTIVE' : 'INACTIVE'
        }));

        return res.status(200).json({
            message: `Game config ${config.isActive ? 'activated' : 'deactivated'} successfully`,
            config
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'TOGGLE_GAME_CONFIG_ERROR',
            adminId: req.admin._id,
            configId: req.params.configId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to toggle game config' });
    }
};

// Get all game configs (admin)
exports.getAllGameConfigs = async (req, res) => {
    try {
        const { isActive } = req.query;

        let query = {};
        if (isActive !== undefined) {
            query.isActive = isActive === 'true';
        }

        const configs = await GameConfig.find(query).sort({ createdAt: -1 });

        return res.status(200).json({
            total: configs.length,
            configs
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_GAME_CONFIGS_ERROR',
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch game configs' });
    }
};

// Get active game configs (public/for ordering)
exports.getActiveGameConfigs = async (req, res) => {
    try {
        const configs = await GameConfig.find({ isActive: true }).select('-__v').sort({ createdAt: -1 });

        return res.status(200).json({
            total: configs.length,
            configs
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_ACTIVE_GAME_CONFIGS_ERROR',
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch game configs' });
    }
};

// Get single game config by code
exports.getGameConfigByCode = async (req, res) => {
    try {
        const { code } = req.params;

        const config = await GameConfig.findOne({ code: code.toLowerCase() });

        if (!config) {
            return res.status(404).json({ error: 'Game config not found' });
        }

        return res.status(200).json({ config });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_GAME_CONFIG_ERROR',
            gameCode: req.params.code,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch game config' });
    }
};

// Delete game config
exports.deleteGameConfig = async (req, res) => {
    try {
        const { configId } = req.params;

        const config = await GameConfig.findByIdAndDelete(configId);

        if (!config) {
            return res.status(404).json({ error: 'Game config not found' });
        }

        logger.info(JSON.stringify({
            type: 'GAME_CONFIG_DELETED',
            adminId: req.admin._id,
            gameCode: config.code
        }));

        return res.status(200).json({
            message: 'Game config deleted successfully',
            config
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'DELETE_GAME_CONFIG_ERROR',
            adminId: req.admin._id,
            configId: req.params.configId,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to delete game config' });
    }
};
