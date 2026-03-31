const axios = require('axios');
const CacheManager = require('./cache');
const generateSmileSign = require('./generate-sign');
const countryNameToCode = require('../data/country-data');

const getMLUser = async (userid, zoneid) => {
    const SMILE_ONE_UID = CacheManager.getInstance().getKey('SMILE_ONE_UID');
    const SMILE_ONE_EMAIL = CacheManager.getInstance().getKey('SMILE_ONE_EMAIL');
    const SMILE_ONE_DOMAIN = CacheManager.getInstance().getKey('SMILE_ONE_DOMAIN');

    let nickname = null;
    let country = null;

    // First API
    try {
        const response = await axios.post(
            'https://moogold.com/wp-content/plugins/id-validation-new/id-validation-ajax.php',
            new URLSearchParams({
                'product_id': '15145',
                'text-5f6f144f8ffee': userid,
                'text-1601115253775': zoneid
            }),
            {
                headers: {
                    'Origin': 'https://moogold.com',
                    'Referer': 'https://moogold.com/product/mobile-legends',
                }
            }
        );

        const data = response.data;

        const nicknameMatch = data?.message?.match(/In-Game Nickname:\s*(.+)/);
        const countryMatch = data?.message?.match(/Country:\s*([A-Z]{2})\b/);

        if (countryMatch) {
            return {
                nickname: nicknameMatch ? nicknameMatch[1] : null,
                country: countryMatch ? countryMatch[1] : null
            };
        }
    }
    catch { }

    // Second API
    try {
        const response = await axios.post(
            'https://gopay.co.id/games/v1/order/user-account',
            {
                code: 'MOBILE_LEGENDS',
                data: { userId: userid, zoneId: zoneid }
            }
        );

        const data = response.data;

        if (data?.data?.countryOrigin) {
            return {
                nickname: data.data.username,
                country: data.data.countryOrigin.toUpperCase()
            };
        }
    }
    catch { }

    // Third API
    try {
        const response = await axios.get(`https://cekidml.caliph.dev/api/validasi?id=${userid}&serverid=${zoneid}`);

        const data = response.data;

        if (data.result.country) {
            const countryName = data.result.country;
            const countryCode = countryNameToCode[countryName];

            return {
                nickname: data.result.nickname,
                country: countryCode
            };
        }
    }
    catch { }

    // Fourth API
    try {
        const response = await axios.post(
            'https://pizzoshop.com/mlchecker/check',
            new URLSearchParams({ user_id: userid, zone_id: zoneid }).toString(),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        const data = response.data;

        const nicknameMatch = data.match(/<th>\s*Nickname\s*<\/th>\s*<td>(.*?)<\/td>/i);
        const regionIdMatch = data.match(/<th>\s*Region ID\s*<\/th>\s*<td>(.*?)<\/td>/i);

        if (regionIdMatch) {
            const countryName = regionIdMatch ? regionIdMatch[1].trim() : null;
            const countryCode = countryNameToCode[countryName] || null;

            return {
                nickname: nicknameMatch ? nicknameMatch[1].trim() : null,
                country: countryCode
            };
        }
    }
    catch { }

    // Fifth API
    try {
        const requestParams = {
            uid: SMILE_ONE_UID,
            email: SMILE_ONE_EMAIL,
            userid,
            zoneid,
            product: 'mobilelegends',
            productid: '22590',
            time: Date.now()
        };
        requestParams.sign = generateSmileSign(requestParams);

        const response = await axios.post(
            `${SMILE_ONE_DOMAIN}/smilecoin/api/getrole`,
            new URLSearchParams(requestParams).toString(),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        if (response.data?.username) {
            return { nickname: response.data.username, country: null };
        }
    }
    catch { }

    return { nickname, country };
}

module.exports = getMLUser;