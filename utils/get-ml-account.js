const axios = require('axios');
const CacheManager = require('./cache');

const getMLAccount = async (userid, zoneid) => {
    const PG_URL = CacheManager.getInstance().getKey('PG_URL');
    const PG_TOKEN = CacheManager.getInstance().getKey('PG_TOKEN');

    if (!PG_URL || !PG_TOKEN) return null;

    try {
        const response = await axios.post(
            `${PG_URL}/api/mlbb-id-checker`,
            {
                user_token: PG_TOKEN,
                game_user_id: userid,
                game_server_id: zoneid
            },
            { headers: { 'Content-Type': 'application/json' } }
        );
        if (response.data.status !== 200) return null;

        return response.data;
    }
    catch {
        return null
    }
}

module.exports = getMLAccount;