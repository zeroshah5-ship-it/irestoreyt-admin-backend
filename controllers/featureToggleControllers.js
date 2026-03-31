const FeatureToggle = require('../models/FeatureToggle');
const logger = require('../utils/logger');

// Initialize default feature toggles if not exist
const initializeDefaultToggles = async () => {
    try {
        const count = await FeatureToggle.countDocuments();
        if (count === 0) {
            await FeatureToggle.insertMany([
                {
                    featureName: 'RANK_BOOST',
                    isVisible: true,
                    description: 'Hero Rank Boost service'
                },
                {
                    featureName: 'ACCOUNTS',
                    isVisible: true,
                    description: 'Account Buy/Sale service'
                }
            ]);
            logger.info('FeatureToggle: Default toggles initialized');
        }
    } catch (error) {
        logger.error(`FeatureToggle initialization error: ${error.message}`);
    }
};

// Initialize on load
initializeDefaultToggles();

// Get all feature toggles
exports.getAllToggles = async (req, res) => {
    try {
        const toggles = await FeatureToggle.find()
            .populate('lastToggleBy', 'name email')
            .sort({ featureName: 1 });

        if (!toggles || toggles.length === 0) {
            // Initialize if empty
            await initializeDefaultToggles();
            const freshToggles = await FeatureToggle.find()
                .populate('lastToggleBy', 'name email')
                .sort({ featureName: 1 });
            return res.status(200).json({ toggles: freshToggles });
        }

        return res.status(200).json({ toggles });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_FEATURE_TOGGLES_ERROR',
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch toggles' });
    }
};

// Get specific feature toggle status
exports.getToggle = async (req, res) => {
    try {
        const { feature } = req.params;

        // Validate feature name
        const validFeatures = ['RANK_BOOST', 'ACCOUNTS'];
        if (!validFeatures.includes(feature.toUpperCase())) {
            return res.status(400).json({ error: 'Invalid feature name' });
        }

        let toggle = await FeatureToggle.findOne({ featureName: feature.toUpperCase() })
            .populate('lastToggleBy', 'name email');

        // Initialize if not found
        if (!toggle) {
            toggle = await FeatureToggle.create({
                featureName: feature.toUpperCase(),
                isVisible: true
            });
        }

        return res.status(200).json({
            featureName: toggle.featureName,
            isVisible: toggle.isVisible,
            lastToggleAt: toggle.lastToggleAt,
            lastToggleBy: toggle.lastToggleBy
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'GET_FEATURE_TOGGLE_ERROR',
            feature: req.params.feature,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to fetch toggle status' });
    }
};

// Toggle feature visibility (SHOW/HIDE)
exports.toggleFeature = async (req, res) => {
    try {
        const { feature } = req.params;
        const { action } = req.query; // 'show' or 'hide'

        // Validate inputs
        const validFeatures = ['RANK_BOOST', 'ACCOUNTS'];
        if (!validFeatures.includes(feature.toUpperCase())) {
            return res.status(400).json({ error: 'Invalid feature name' });
        }

        if (!action || !['show', 'hide'].includes(action.toLowerCase())) {
            return res.status(400).json({ error: 'Action must be "show" or "hide"' });
        }

        const newVisibilityState = action.toLowerCase() === 'show';

        // Update toggle
        const toggle = await FeatureToggle.findOneAndUpdate(
            { featureName: feature.toUpperCase() },
            {
                $set: {
                    isVisible: newVisibilityState,
                    lastToggleBy: req.admin._id,
                    lastToggleAt: new Date()
                }
            },
            { new: true, upsert: true }
        ).populate('lastToggleBy', 'name email');

        logger.info(JSON.stringify({
            type: 'FEATURE_TOGGLE_CHANGED',
            adminId: req.admin._id,
            feature: feature.toUpperCase(),
            newState: newVisibilityState ? 'VISIBLE' : 'HIDDEN',
            action: action.toUpperCase()
        }));

        return res.status(200).json({
            message: `Feature ${feature.toUpperCase()} is now ${newVisibilityState ? 'VISIBLE' : 'HIDDEN'}`,
            toggle: {
                featureName: toggle.featureName,
                isVisible: toggle.isVisible,
                lastToggleAt: toggle.lastToggleAt,
                lastToggleBy: toggle.lastToggleBy
            }
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'TOGGLE_FEATURE_ERROR',
            adminId: req.admin._id,
            feature: req.params.feature,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to toggle feature' });
    }
};

// Batch toggle multiple features
exports.toggleMultiple = async (req, res) => {
    try {
        const { features } = req.body; // { RANK_BOOST: 'show', ACCOUNTS: 'hide' }

        if (!features || typeof features !== 'object' || Object.keys(features).length === 0) {
            return res.status(400).json({ error: 'Features object is required' });
        }

        const validFeatures = ['RANK_BOOST', 'ACCOUNTS'];
        const results = [];
        const errors = [];

        for (const [featureName, action] of Object.entries(features)) {
            try {
                if (!validFeatures.includes(featureName)) {
                    errors.push(`${featureName}: Invalid feature name`);
                    continue;
                }

                if (!['show', 'hide'].includes(action.toLowerCase())) {
                    errors.push(`${featureName}: Action must be "show" or "hide"`);
                    continue;
                }

                const newState = action.toLowerCase() === 'show';

                const toggle = await FeatureToggle.findOneAndUpdate(
                    { featureName },
                    {
                        $set: {
                            isVisible: newState,
                            lastToggleBy: req.admin._id,
                            lastToggleAt: new Date()
                        }
                    },
                    { new: true, upsert: true }
                );

                results.push({
                    featureName,
                    isVisible: toggle.isVisible,
                    action: newState ? 'SHOWN' : 'HIDDEN'
                });

                logger.info(JSON.stringify({
                    type: 'FEATURE_TOGGLE_BATCH',
                    adminId: req.admin._id,
                    feature: featureName,
                    action: newState ? 'SHOW' : 'HIDE'
                }));
            }
            catch (error) {
                errors.push(`${featureName}: ${error.message}`);
            }
        }

        return res.status(errors.length === 0 ? 200 : 207).json({
            message: `${results.length} feature(s) updated successfully${errors.length > 0 ? `, ${errors.length} error(s)` : ''}`,
            results,
            errors: errors.length > 0 ? errors : undefined
        });
    }
    catch (error) {
        logger.error(JSON.stringify({
            type: 'TOGGLE_MULTIPLE_ERROR',
            adminId: req.admin._id,
            error: error.message
        }));
        return res.status(500).json({ error: 'Failed to toggle features' });
    }
};
