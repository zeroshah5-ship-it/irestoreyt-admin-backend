const axios = require('axios');
const CacheManager = require('../utils/cache');

const handleGemini = async (req, res) => {
    const GEMINI_API_KEY = CacheManager.getInstance().getKey('GEMINI_API_KEY');

    try {
        const { contents } = req.body;
        if (!contents) return res.status(400).json({ error: 'Contents are required' });

        const geminiAPI = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent?key=${GEMINI_API_KEY}`;

        const response = await axios.post(geminiAPI, { contents }, { headers: { 'Content-Type': 'application/json' } });

        res.json(response.data.candidates[0].content.parts[0].text.replace(/\*\*(.*?)\*\*/g, '$1').trim());
    }
    catch (error) {
        res.status(500).json({ error: error.response?.data || 'Internal Server Error' });
    }
}

module.exports = handleGemini;