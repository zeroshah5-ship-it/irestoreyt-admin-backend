const NodeCache = require('node-cache');
const mongoose = require('mongoose');
const EnvKey = require('../models/EnvKey');

class CacheManager {
    static instance;

    constructor() {
        this.cache = new NodeCache({ stdTTL: 0 });

        mongoose.connection.on('connected', () => {
            this.loadEnvironmentKeys();
        });

        mongoose.connection.on('disconnected', () => {
            console.log('MongoDB disconnected. Will refresh cache on next connection.');
        });
    }

    static getInstance() {
        if (!CacheManager.instance) {
            CacheManager.instance = new CacheManager();
        }
        return CacheManager.instance;
    }

    async loadEnvironmentKeys() {
        try {
            const envData = await EnvKey.findOne();

            if (envData && envData.keys) {
                const keysObj = Object.fromEntries(envData.keys);
                this.cache.set('environmentKeys', keysObj);
                console.log('Environment keys loaded into cache');
                return true;
            } else {
                console.warn('⚠️ No environment keys found in database.');
                return false;
            }
        }
        catch (error) {
            console.error('Error loading environment keys:', error);
            return false;
        }
    }

    getKeys() {
        return this.cache.get('environmentKeys') || {};
    }

    getKey(keyName) {
        const allKeys = this.getKeys();
        return allKeys[keyName];
    }

    refreshCache() {
        console.log('Refreshing cache...');
        return this.loadEnvironmentKeys();
    }
}

module.exports = CacheManager;