// SmileOne API error codes that indicate weekly purchase limit reached.
// No database storage — limit is detected live from the SmileOne API response.
const WEEKLY_LIMIT_STATUS_CODES = [20001, 20008];

// Message keywords (Portuguese / Indonesian / English) that SmileOne returns
// when a player's weekly Diamond Pass purchase limit is reached.
const WEEKLY_LIMIT_KEYWORDS = [
    'weekly',
    'maxout',
    'purchase limit',
    'weekly limit',
    'limit reached',
    'batas pembelian',
    'batas mingguan',
    'limite de compras',
    'limite semanal',
    'atingiu o limite',
    'alcanzó el límite'
];

// The user-facing message shown when weekly limit is hit — mirrors PHP translation.
const WEEKLY_LIMIT_USER_MESSAGE =
    'Weekly Purchase Limit reached for this Account. MaxOut!!!';

/**
 * Check if a SmileOne API response indicates a weekly purchase limit error.
 * Checks both numeric status codes and message text.
 *
 * @param {number|null} statusCode  - SmileOne status field (e.g. 20001)
 * @param {string|null} message     - SmileOne message string
 * @returns {boolean}
 */
function isWeeklyLimitError(statusCode, message) {
    if (WEEKLY_LIMIT_STATUS_CODES.includes(Number(statusCode))) {
        return true;
    }

    if (message && typeof message === 'string') {
        const lower = message.toLowerCase();
        return WEEKLY_LIMIT_KEYWORDS.some(kw => lower.includes(kw));
    }

    return false;
}

module.exports = { isWeeklyLimitError, WEEKLY_LIMIT_USER_MESSAGE };
