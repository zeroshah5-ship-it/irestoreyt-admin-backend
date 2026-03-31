const crypto = require('crypto');
const CacheManager = require('./cache');

const generateSmileSign = (params, isReseller = false) => {
    const SMILE_ONE_KEY = isReseller
        ? CacheManager.getInstance().getKey('RESELLER_SMILE_ONE_KEY')
        : CacheManager.getInstance().getKey('SMILE_ONE_KEY');

    const sortedKeys = Object.keys(params).sort();
    let signString = '';
    sortedKeys.forEach(key => {
        signString += `${key}=${params[key]}&`;
    });
    signString += SMILE_ONE_KEY;
    return crypto.createHash('md5').update(crypto.createHash('md5').update(signString).digest('hex')).digest('hex');
}

module.exports = generateSmileSign;