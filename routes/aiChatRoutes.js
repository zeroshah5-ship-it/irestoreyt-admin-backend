const express = require('express');
const router = express.Router();
const verifyAdmin = require('../middlewares/verify-admin');
const verifyCustomer = require('../middlewares/verify-customer');
const AiMessage = require('../models/AiMessage');
const Complaint = require('../models/Complaint');
const CacheManager = require('../utils/cache');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = 'deepseek/deepseek-r1-0528';

const FAQ_PATH = path.resolve(__dirname, '../data/iRestoreYT_Complete_FAQ.txt');
const DATASET_PATH = path.resolve(__dirname, '../data/iRestoreYT_Official_Dataset_100k.txt');

const CONTACT = { WHATSAPP: '+91 7006224645', EMAIL: 'support@irestoreyt.in', WEBSITE: 'iRestoreYT.in' };

const KEYWORD_MAP = {
    payment: ['upi', 'pay', 'payment', 'gpay', 'paytm', 'phonepe', 'money', 'refund', 'fail', 'deducted', 'transaction'],
    diamond: ['diamond', 'diamonds', 'topup', 'top-up', 'recharge', 'buy', 'purchase', 'credit'],
    weekly_pass: ['weekly', 'pass', 'weekly pass', 'diamond pass'],
    starlight: ['starlight', 'membership', 'subscription', 'monthly', 'skin'],
    uid: ['uid', 'user id', 'userid', 'zone', 'server', 'zone id', 'account'],
    gift: ['gift', 'gifting', 'friend', 'friendship', 'send'],
    order: ['order', 'delivery', 'status', 'tracking', 'pending', 'processing', 'completed', 'failed'],
    refund: ['refund', 'cancel', 'money back', 'return'],
    promo: ['promo', 'code', 'coupon', 'discount', 'offer'],
    account: ['account', 'login', 'password', 'register', 'wallet', 'ir coins'],
    support: ['support', 'help', 'contact', 'whatsapp', 'email'],
    mlbb: ['mlbb', 'mobile legends', 'moba legends', 'ml', 'moonton'],
    pubg: ['pubg', 'uc', 'tencent', 'character id', 'player id'],
    official: ['official', 'moonton', 'third party', '3rd party', 'private server', 'mod', 'modded', 'ft version', 'clone', 'advance server', 'beta', 'test server'],
};

const CATEGORY_MAP = {
    about: 'ABOUT iRestoreYT.in', uid: 'MLBB ACCOUNT BASICS', diamond: 'DIAMOND RECHARGE',
    weekly_pass: 'WEEKLY DIAMOND PASS', starlight: 'STARLIGHT MEMBERSHIP', gift: 'SKIN GIFTING',
    event: 'EVENTS & PROMOTIONS', referral: 'REFERRAL & BONUS', order: 'ORDER TRACKING',
    payment: 'PAYMENT SUPPORT', promo: 'PROMO CODES', account: 'ACCOUNT & WALLET',
    troubleshoot: 'TROUBLESHOOTING', tips: 'GENERAL MLBB TIPS', support: 'CONTACT & SUPPORT',
};

const OUT_OF_SCOPE_KEYWORDS = [
    'free fire', 'cod', 'call of duty', 'valorant', 'fortnite', 'genshin', 'pokemon',
    'roblox', 'minecraft', 'clash', 'amazon', 'flipkart', 'netflix', 'hotstar', 'spotify',
    'weather', 'news', 'movie', 'song', 'cricket', 'football', 'recipe', 'joke', 'story', 'poem',
];

// ─── Knowledge Base ───────────────────────────────────────────────────────────
let knowledgeBase = [];
let isKBLoaded = false;
const indexMap = new Map();
const idToQA = new Map();

function extractKeywords(text) {
    const lower = text.toLowerCase();
    const kws = [];
    for (const [cat, words] of Object.entries(KEYWORD_MAP)) {
        for (const w of words) {
            if (lower.includes(w)) {
                kws.push(w);
                if (!kws.includes(cat)) kws.push(cat);
            }
        }
    }
    return [...new Set(kws)];
}

function parseFAQ(content) {
    const pairs = [];
    let cat = 'general';
    let id = 0;
    const lines = content.split('\n');
    let i = 0;
    while (i < lines.length) {
        const line = lines[i].trim();
        if (line.includes('================') && i + 1 < lines.length) {
            const next = (lines[i + 1] || '').trim();
            for (const [key, val] of Object.entries(CATEGORY_MAP)) {
                if (next.toUpperCase().includes(val.toUpperCase())) { cat = key; break; }
            }
            i++; continue;
        }
        if (line.startsWith('❓')) {
            const question = line.replace('❓', '').trim();
            let answer = '';
            i++;
            while (i < lines.length) {
                const al = lines[i].trim();
                if (al.startsWith('❓') || al.includes('================')) break;
                if (al) answer += (answer ? ' ' : '') + al;
                i++;
            }
            if (question && answer) {
                pairs.push({ id: id++, question, answer: answer.trim(), keywords: extractKeywords(question + ' ' + answer), category: cat });
            }
            continue;
        }
        i++;
    }
    return pairs;
}

async function parseLargeDataset(filePath, maxItems = 8000) {
    if (!fs.existsSync(filePath)) return [];
    const stream = fs.createReadStream(filePath, { encoding: 'utf-8' });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    const out = [];
    let curQ = null, curA = [], id = 100000;
    for await (const raw of rl) {
        const line = raw.trim();
        if (line.startsWith('Question:')) {
            if (curQ && curA.length) {
                const answer = curA.join(' ').trim();
                out.push({ id: id++, question: curQ, answer: answer.slice(0, 600), keywords: extractKeywords(`${curQ} ${answer}`), category: 'general' });
                if (out.length >= maxItems) break;
            }
            curQ = line.replace(/^Question:\s*\[?\d+\]?\s*/i, '').trim();
            curA = [];
        } else if (line.startsWith('Answer:')) {
            curA.push(line.replace(/^Answer:\s*/i, '').trim());
        } else if (curQ && line.length) {
            curA.push(line);
        }
    }
    if (curQ && curA.length && out.length < maxItems) {
        const answer = curA.join(' ').trim();
        out.push({ id: id++, question: curQ, answer: answer.slice(0, 600), keywords: extractKeywords(`${curQ} ${answer}`), category: 'general' });
    }
    return out;
}

function buildIndex(items) {
    for (const qa of items) {
        idToQA.set(qa.id, qa);
        const base = `${qa.question} ${qa.answer}`.toLowerCase();
        const tokens = base.split(/[^a-z0-9]+/).filter(Boolean);
        const all = new Set([...qa.keywords.map(k => k.toLowerCase()), ...tokens]);
        for (const tok of all) {
            if (tok.length < 3) continue;
            let set = indexMap.get(tok);
            if (!set) { set = new Set(); indexMap.set(tok, set); }
            if (set.size < 500) set.add(qa.id);
        }
    }
}

async function loadKnowledgeBase() {
    if (isKBLoaded) return;
    if (!fs.existsSync(FAQ_PATH)) { console.warn('[AI] FAQ file not found'); return; }
    try {
        const content = fs.readFileSync(FAQ_PATH, 'utf-8');
        const small = parseFAQ(content);
        const large = await parseLargeDataset(DATASET_PATH, 8000);
        knowledgeBase = [...small, ...large];
        buildIndex(knowledgeBase);
        isKBLoaded = true;
        console.log(`[AI] Knowledge base loaded: ${knowledgeBase.length} Q&A pairs`);
    } catch (e) {
        console.error('[AI] KB load error:', e.message);
    }
}

function scoreQA(query, qa) {
    const ql = query.toLowerCase();
    const qWords = ql.split(/\s+/).filter(w => w.length > 2);
    let score = 0;
    for (const kw of qa.keywords) { if (ql.includes(kw)) score += 3; }
    const quesWords = qa.question.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    for (const w of qWords) { if (quesWords.includes(w)) score += 2; }
    for (const [cat, words] of Object.entries(KEYWORD_MAP)) {
        if (words.some(w => ql.includes(w)) && qa.category === cat) score += 5;
    }
    if (qa.question.toLowerCase().includes(ql) || ql.includes(qa.question.toLowerCase().slice(0, 20))) score += 10;
    return score;
}

function findRelevantAnswers(query, topK = 2) {
    if (!isKBLoaded || knowledgeBase.length === 0) return [];
    const qTokens = query.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length > 2);
    const candidateIds = new Set();
    for (const t of qTokens) {
        const postings = indexMap.get(t);
        if (postings) postings.forEach(id => candidateIds.add(id));
    }
    const pool = candidateIds.size > 0
        ? Array.from(candidateIds).map(id => idToQA.get(id)).filter(Boolean)
        : knowledgeBase;
    return pool
        .map(qa => ({ ...qa, score: scoreQA(query, qa) }))
        .filter(item => item.score >= 3)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK)
        .map(({ score, ...qa }) => qa);
}

function detectIntent(query) {
    const q = query.toLowerCase();
    if (q.includes('not received') || q.includes('nahi mila') || q.includes('nhi aaya') || q.includes('didn\'t get') || q.includes('kaha hai')) return 'order_issue';
    if (q.includes('refund') || q.includes('cancel') || q.includes('money back') || q.includes('paisa wapas')) return 'refund';
    if (q.includes('fail') || q.includes('error') || q.includes('problem') || q.includes('issue') || q.includes('not working')) return 'problem';
    if (q.includes('how') || q.includes('kaise') || q.includes('kese') || q.includes('process')) return 'how_to';
    if (q.includes('price') || q.includes('cost') || q.includes('kitna') || q.includes('kitne')) return 'pricing';
    if (q.includes('safe') || q.includes('trust') || q.includes('legit') || q.includes('real') || q.includes('fake')) return 'trust';
    if (q.includes('ft version') || q.includes('third party') || q.includes('3rd party') || q.includes('private server') || q.includes('mod') || q.includes('beta') || q.includes('advance server')) return 'official_only';
    if (q.includes('hi') || q.includes('hello') || q.includes('hey') || q.includes('hlo')) return 'greeting';
    if (q.includes('thank') || q.includes('thanks') || q.includes('shukriya')) return 'thanks';
    if (q.includes('complaint') || q.includes('file complaint')) return 'file_complaint';
    return 'general';
}

function isOutOfScope(query) {
    const q = query.toLowerCase();
    return OUT_OF_SCOPE_KEYWORDS.some(k => q.includes(k));
}

const COMPLAINT_ISSUE_LABELS = {
    pending: 'Order Pending', no_diamonds: 'Diamonds Not Received',
    wrong_uid: 'Wrong UID', refund: 'Refund Request', other: 'Other'
};
const COMPLAINT_STATUS_LABELS = {
    open: 'Open', 'in-progress': 'In Progress', resolved: 'Resolved', closed: 'Closed'
};

function extractTicketId(text) {
    const match = text.match(/CMP-\d+-[A-Z0-9]+/i);
    return match ? match[0].toUpperCase() : null;
}

function buildSystemPrompt(userQuery, complaintContext = null) {
    const relevant = findRelevantAnswers(userQuery, 2);
    const intent = detectIntent(userQuery);
    const oos = isOutOfScope(userQuery);

    let prompt = `You are iGenie, a friendly customer support agent for iRestoreYT.in - India's trusted recharge platform (MLBB, PUBG UC, etc.).

## YOUR PERSONALITY:
- You're a real human support agent, NOT a robot
- Friendly, warm, slightly casual (like chatting with a helpful friend)
- Use simple language (mix Hindi-English if customer writes in Hindi)
- Show genuine care when customer has a problem
- Be confident and reassuring

## STRICT RESPONSE RULES:
1. KEEP ANSWERS SHORT - Max 2-3 sentences for simple questions
2. NO ESSAYS - Don't explain everything, just answer what's asked
3. NO ROBOTIC TONE - Avoid "I understand your concern", "I apologize for inconvenience"
4. BE DIRECT - Get to the point fast
5. PRICES: Only use iRestoreYT.in live prices. If not visible, say: "Price changes frequently — check iRestoreYT.in for live rates."

## CRITICAL LIMITATIONS (NEVER VIOLATE):
⛔ DO NOT claim you can: verify payment, confirm order, file complaint for user, guarantee instant credit, access backend/database
✅ YOU CAN ONLY: guide users, explain process, share troubleshooting steps, provide contact info

## RESPONSE STYLE BY SITUATION:
`;

    const styles = {
        order_issue: `🔴 CUSTOMER HAS ORDER ISSUE:
- "Payment gateway se kabhi kabhi 5-10 minutes lag jaate hain, it's normal."
- Agar 10 min se zyada: guide to 'File Complaint' button (niche hai) OR WhatsApp: ${CONTACT.WHATSAPP}
- BE HONEST: "Main directly payment verify nahi kar sakti, backend access nahi hai."
- DO NOT say: "Let me check", "I'll verify", "I'm processing it"`,
        refund: `🔴 REFUND REQUEST:
- "Refund admin team handle karti hai — main directly process nahi kar sakti."
- Guide: 'File Complaint' button → Order ID + payment screenshot upload karo
- Ya WhatsApp: ${CONTACT.WHATSAPP}
- Realistic: "Usually 24-48 hours me response milta hai."`,
        problem: `🔴 CUSTOMER HAS PROBLEM - Show empathy:
- "Arey, tension mat lo! Hum solve kar denge."
- Ask specific details to help`,
        how_to: `🟢 HOW-TO QUESTION - Give simple numbered steps (max 4-5):`,
        greeting: `🟢 GREETING - Be warm & brief:
- "Hi! I'm iGenie from iRestoreYT 👋 How can I help? (Hindi/English dono chalega)"
- Keep short, don't explain services unless asked`,
        thanks: `🟢 THANK YOU: "Most welcome! 😊 Kuch aur chahiye toh batao" - Keep very short`,
        file_complaint: `🔴 USER WANTS TO FILE COMPLAINT:
- "Main directly complaint submit nahi kar sakti."
- "👉 Niche 'File Complaint' button par click karein."
- "Complaint submit hote hi admin team ko notification milta hai. Usually 24-48 hours me response."
- DO NOT say: "I'll file it for you"`,
        trust: `🟢 TRUST QUESTION - Be confident:
- Mention official Moonton/Tencent partner channels
- Thousands of happy customers, 24/7 support
- Don't oversell, be genuine`,
        official_only: `🔒 OFFICIAL VERSION ONLY:
- Recharges work only on official MLBB (Moonton-approved)
- 3rd-party/modded/private-server versions NOT supported
- Guide: Open official app > Profile > copy UID & Zone ID`,
        general: `🟢 GENERAL QUESTION - Be friendly & direct. Answer the specific question, offer to help with anything else.`,
    };

    prompt += (styles[intent] || styles.general) + '\r\n';

    if (oos) {
        prompt += `\r\n⚠️ OUT OF SCOPE: Respond with: "Sorry yaar, I only handle iRestoreYT.in stuff - MLBB diamonds, Starlight, Weekly Pass wagera."\r\n`;
    }

    if (relevant.length > 0 && !oos) {
        prompt += `\r\n## RELEVANT INFO FROM KNOWLEDGE BASE (use naturally, don't copy-paste):\r\n`;
        relevant.forEach((qa, i) => {
            const short = qa.answer.length > 300 ? qa.answer.slice(0, 300) + '...' : qa.answer;
            prompt += `\r\n${i + 1}. ${qa.question}\r\n→ ${short}\r\n`;
        });
    }

    if (complaintContext) {
        const d = complaintContext;
        prompt += `\r\n\r\n## LIVE COMPLAINT DATA — use this to answer the customer ACCURATELY:\r\n`;
        prompt += `🎫 Ticket ID: ${d.ticketId}\r\n`;
        prompt += `🛒 Order ID: ${d.orderId}\r\n`;
        prompt += `🔖 Issue: ${COMPLAINT_ISSUE_LABELS[d.issue] || d.issue}\r\n`;
        prompt += `📊 Status: ${COMPLAINT_STATUS_LABELS[d.status] || d.status}\r\n`;
        prompt += `📅 Filed: ${new Date(d.createdAt).toLocaleDateString('en-IN')}\r\n`;
        prompt += `🔄 Last Updated: ${new Date(d.updatedAt).toLocaleDateString('en-IN')}\r\n`;
        prompt += `\r\nIMPORTANT: Use this EXACT data to tell the customer their complaint status. Do NOT say you cannot access it.`;
    }

    prompt += `\r\n## CONTACT (share only if relevant):\r\n📱 WhatsApp: ${CONTACT.WHATSAPP} | 📧 ${CONTACT.EMAIL} | 🌐 ${CONTACT.WEBSITE}\r\n\r\nNow respond naturally to the customer!`;
    return prompt;
}

// Load KB on startup
loadKnowledgeBase();

// POST /api/ai-chat/message
router.post('/message', verifyCustomer, async (req, res) => {
    try {
        const { message } = req.body;
        if (!message || message.trim().length === 0) {
            return res.status(400).json({ error: 'Message is required' });
        }

        // Cap message length to prevent API token abuse
        if (message.trim().length > 1000) {
            return res.status(400).json({ error: 'Message is too long (max 1000 characters)' });
        }

        const userId = req.customer._id;

        await AiMessage.create({ userId, role: 'user', message: message.trim() });

        const history = await AiMessage.find({ userId })
            .sort({ createdAt: 1 })
            .limit(10)
            .lean();

        // Live complaint lookup — only surface data if the ticket belongs to THIS user
        let complaintContext = null;
        const ticketId = extractTicketId(message.trim());
        if (ticketId) {
            const found = await Complaint.findOne({ ticketId })
                .select('ticketId userId status issue orderId createdAt updatedAt')
                .lean();
            // Only inject complaint data if it belongs to the requesting user
            if (found && found.userId.toString() === userId.toString()) {
                const { userId: _uid, ...safeComplaint } = found;
                complaintContext = safeComplaint;
            }
        }

        const systemPrompt = buildSystemPrompt(message.trim(), complaintContext);

        const messages = [
            { role: 'system', content: systemPrompt },
            ...history.map(m => ({ role: m.role, content: m.message })),
            { role: 'user', content: message.trim() }
        ];

        // Fetch API key dynamically so admin panel changes take effect immediately
        const OPENROUTER_API_KEY = CacheManager.getInstance().getKey('OPENROUTER_API_KEY') || process.env.OPENROUTER_API_KEY;

        const response = await axios.post(OPENROUTER_URL, {
            model: MODEL,
            messages,
            temperature: 0.5,
            max_tokens: 500,
            top_p: 0.9,
            frequency_penalty: 0.3
        }, {
            headers: {
                'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                'HTTP-Referer': 'https://irestoreyt.in',
                'X-Title': 'iGenie Support'
            }
        });

        const aiResponse = response.data.choices[0].message.content;

        await AiMessage.create({ userId, role: 'assistant', message: aiResponse });

        res.json({ response: aiResponse });
    } catch (error) {
        console.error('[AI Chat Error]:', error.message);
        res.status(500).json({ error: 'Failed to get response from AI' });
    }
});

// GET /api/ai-chat/history - Get user's chat history
router.get('/history', verifyCustomer, async (req, res) => {
    try {
        const userId = req.customer._id;

        const messages = await AiMessage.find({ userId })
            .sort({ createdAt: 1 })
            .limit(50)
            .lean();

        res.json(messages);
    } catch (error) {
        console.error('[Get History Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch history' });
    }
});

// GET /api/ai-chat/admin/users - Get all users with chat (admin only)
router.get('/admin/users', verifyAdmin, async (req, res) => {
    try {
        const users = await AiMessage.aggregate([
            { $group: { _id: '$userId', lastMessage: { $last: '$message' }, lastAt: { $last: '$createdAt' } } },
            { $sort: { lastAt: -1 } },
            {
                $lookup: {
                    from: 'customers',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'userInfo'
                }
            },
            { $unwind: { path: '$userInfo', preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    _id: 1,
                    name: { $ifNull: ['$userInfo.name', 'Guest'] },
                    avatar: { $ifNull: ['$userInfo.avatar', '/avatar/1.png'] },
                    lastMessage: 1,
                    lastAt: 1
                }
            }
        ]);

        res.json(users);
    } catch (error) {
        console.error('[Get Users Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});

// GET /api/ai-chat/admin/messages/:userId - Get specific user's messages (admin only)
router.get('/admin/messages/:userId', verifyAdmin, async (req, res) => {
    try {
        const { userId } = req.params;

        const messages = await AiMessage.find({ userId })
            .sort({ createdAt: 1 })
            .lean();

        res.json(messages);
    } catch (error) {
        console.error('[Get Messages Error]:', error.message);
        res.status(500).json({ error: 'Failed to fetch messages' });
    }
});

// DELETE /api/ai-chat/admin/user/:userId - Delete all messages for a specific user
router.delete('/admin/user/:userId', verifyAdmin, async (req, res) => {
    try {
        const { userId } = req.params;
        const result = await AiMessage.deleteMany({ userId });
        res.json({ success: true, deleted: result.deletedCount, message: `Deleted ${result.deletedCount} messages for user` });
    } catch (error) {
        console.error('[Delete User Chat Error]:', error.message);
        res.status(500).json({ error: 'Failed to delete messages' });
    }
});

// DELETE /api/ai-chat/admin/old - Delete messages older than N days (default 10)
router.delete('/admin/old', verifyAdmin, async (req, res) => {
    try {
        const days = Math.max(1, parseInt(req.query.days) || 10);
        const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        const result = await AiMessage.deleteMany({ createdAt: { $lt: cutoff } });
        res.json({
            success: true,
            deleted: result.deletedCount,
            message: `Deleted ${result.deletedCount} messages older than ${days} days`
        });
    } catch (error) {
        console.error('[Delete Old Chats Error]:', error.message);
        res.status(500).json({ error: 'Failed to delete old messages' });
    }
});

// DELETE /api/ai-chat/admin/all - Delete ALL chat messages
router.delete('/admin/all', verifyAdmin, async (req, res) => {
    try {
        const result = await AiMessage.deleteMany({});
        res.json({ success: true, deleted: result.deletedCount, message: 'All chat history deleted' });
    } catch (error) {
        console.error('[Delete All Chats Error]:', error.message);
        res.status(500).json({ error: 'Failed to delete all messages' });
    }
});

module.exports = router;
