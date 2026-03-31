const logger = require('../utils/logger');

module.exports = (req, res, next) => {
    const start = Date.now();

    res.on('finish', () => {
        const duration = Date.now() - start;

        let ip =
            req.headers['cf-connecting-ip'] ||
            req.headers['x-real-ip'] ||
            req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
            req.socket?.remoteAddress ||
            req.ip ||
            'unknown';

        const origin = req.headers.origin || req.headers.referer || 'unknown';

        if (ip === '::1') ip = '127.0.0.1';
        if (ip?.startsWith('::ffff:')) ip = ip.slice(7);
        if (origin === 'https://zen.irestoreyt.in') return;
        if (req.originalUrl.includes('/api/auth/google/callback')) return;

        const userAgent = req.headers['user-agent'] || 'unknown';

        const istTime = new Date().toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
        });

        const SENSITIVE_KEYS = ['password', 'otp', 'token', 'sign', 'keys', 'key', 'secret'];
        let body = ''
        if (['POST', 'PUT', 'PATCH'].includes(req.method) && req.body && Object.keys(req.body).length) {
            try {
                const sanitized = Object.fromEntries(
                    Object.entries(req.body).map(([k, v]) =>
                        SENSITIVE_KEYS.some(s => k.toLowerCase().includes(s)) ? [k, '[REDACTED]'] : [k, v]
                    )
                );
                body = ` | Body: ${JSON.stringify(sanitized)}`;
            }
            catch {
                body = ' | Body: [Unserializable]';
            }
        }

        logger.info(
            `[${istTime}] ${req.method} ${req.originalUrl} | Status: ${res.statusCode} | IP: ${ip} | Origin: ${origin} | Time: ${duration}ms | UA: ${userAgent}${body}`
        );
    });

    next();
};