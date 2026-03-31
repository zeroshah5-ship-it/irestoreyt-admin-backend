const ADMIN_EMAILS = [
    process.env.ADMIN_EMAIL
].filter(Boolean);

module.exports = ADMIN_EMAILS;
