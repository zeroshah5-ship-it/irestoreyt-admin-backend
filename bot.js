const TelegramBot = require('node-telegram-bot-api');
const CacheManager = require('./utils/cache');

const token = CacheManager.getInstance().getKey('TELEGRAM_BOT_TOKEN');

if (!token) {
    console.warn('⚠️ TELEGRAM_BOT_TOKEN not found in cache. Telegram bot will not start.');
}

const bot = new TelegramBot(
    token || 'INVALID_TOKEN_PLACEHOLDER',
    { polling: !!token }
);

module.exports = bot;
