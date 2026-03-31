const bot = require('./bot');
const Customer = require('./models/Customer');
const Order = require('./models/Order');
const Complaint = require('./models/Complaint');
const formatDate = require('./utils/format-date');
const getMLAccount = require('./utils/get-ml-account');

const USER_CLIENT_URL = process.env.USER_CLIENT_URL;

// ─── Complaint session state ───────────────────────────────────────────────────
const complaintSessions = new Map();

const ISSUE_TYPES = {
    '1': { value: 'pending',     label: 'Order Pending' },
    '2': { value: 'no_diamonds', label: 'Diamonds Not Received' },
    '3': { value: 'wrong_uid',   label: 'Wrong UID' },
    '4': { value: 'refund',      label: 'Refund Request' },
    '5': { value: 'other',       label: 'Other' },
};

const STATUS_EMOJIS = {
    open:          '🔴 Open',
    'in-progress': '🟡 In Progress',
    resolved:      '🟢 Resolved',
    closed:        '⚫ Closed',
};

const generateTicketId = () =>
    `CMP-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

bot.onText(/\/start/, async (msg) => {
    const chatId = msg.chat.id;
    const customer = await Customer.findOne({ 'auth.telegram': chatId });

    let message = '👋✨ *Welcome to iRestoreYT!* ✨👋 \n\n'
    if (!customer) {
        message += `📌 *Your Chat ID:* *${chatId}*\n\n`
        message += '🔗 *Follow these steps to connect with the iRestoreYT bot:*\n'
        message += '1️⃣ *Copy* the above Chat ID.\n'
        message += `2️⃣ *Open* this link: *${USER_CLIENT_URL}/telegram*\n`
        message += '3️⃣ *Paste* your Chat ID and tap *Connect*.\n\n'
        message += '⚡ *Enjoy seamless access to iRestoreYT!* 🚀'
    }

    bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
})

bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text?.trim();
    if (!text) return;

    const lower = text.toLowerCase();
    const greetings = ['hi', 'hii', 'hello', 'hey'];
    const knownCommands = ['/start', '/ml', '/fetch_orders', '/order_details', '/generate_invoice', '/logout', '/help', '/support', '/complaint', '/complaint_status', '/cancel'];

    // Route to active complaint session (non-command messages)
    if (complaintSessions.has(chatId) && !text.startsWith('/')) {
        return handleComplaintSession(chatId, text, msg);
    }

    if (greetings.includes(lower)) {
        return bot.sendMessage(chatId, `Hello, ${msg.from.first_name}! 👋✨ *Welcome to iRestoreYT!* ✨👋`, { parse_mode: 'Markdown' });
    }

    if (knownCommands.some(cmd => lower === cmd || lower.startsWith(`${cmd} `))) return;
})

const handleComplaintSession = async (chatId, text, msg) => {
    const session = complaintSessions.get(chatId);
    if (!session) return;

    if (session.step === 'order_id') {
        if (text.length < 6) return bot.sendMessage(chatId, '❌ Order ID must be at least 6 characters. Please try again:');
        session.orderId = text;
        session.step = 'issue_type';

        let message = '📌 *Select the issue type:*\n\n';
        Object.entries(ISSUE_TYPES).forEach(([n, t]) => { message += `${n}. ${t.label}\n`; });
        message += '\nReply with a number (1-5):';
        return bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    }

    if (session.step === 'issue_type') {
        if (!ISSUE_TYPES[text]) return bot.sendMessage(chatId, '❌ Invalid choice. Please reply with a number between 1 and 5:');
        session.issue = ISSUE_TYPES[text].value;
        session.step = 'description';
        return bot.sendMessage(chatId, '📝 *Describe your issue:*\n\nProvide details about your problem (min. 10 characters):', { parse_mode: 'Markdown' });
    }

    if (session.step === 'description') {
        if (text.length < 10) return bot.sendMessage(chatId, '❌ Description must be at least 10 characters. Please try again:');

        clearTimeout(session.timeout);
        complaintSessions.delete(chatId);

        try {
            const customer = await Customer.findOne({ 'auth.telegram': chatId });
            const userId   = customer ? customer._id : `telegram_${chatId}`;
            const userName = customer ? customer.name : (msg.from.first_name || 'Telegram User');
            const ticketId = generateTicketId();

            await Complaint.create({
                ticketId, userId, userName,
                orderId: session.orderId,
                issue: session.issue,
                description: text,
                status: 'open'
            });

            let reply  = `✅ *Complaint Submitted!*\n\n`;
            reply += `🎫 *Ticket ID:* \`${ticketId}\`\n\n`;
            reply += `📌 *Save this ticket ID* to track your complaint.\n`;
            reply += `⏱ Our team will respond within 24-48 hours.\n\n`;
            reply += `To check status: \`/complaint_status ${ticketId}\``;
            return bot.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
        } catch {
            return bot.sendMessage(chatId, '❌ Failed to submit complaint. Please try again later.');
        }
    }
}

bot.onText(/\/ml(?:\s+(\S+))?(?:\s+(\S+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userid = match[1];
    const zoneid = match[2];

    if (!userid && !zoneid) {
        return bot.sendMessage(chatId, '❌ Please provide both `USER_ID` and `ZONE_ID`.\n\nUsage: `/ml USER_ID ZONE_ID`', { parse_mode: 'Markdown' });
    }
    if (!userid) {
        return bot.sendMessage(chatId, '❌ Missing `USER_ID`. Please enter a valid user ID.\n\nUsage: `/ml USER_ID ZONE_ID`', { parse_mode: 'Markdown' });
    }
    if (!zoneid) {
        return bot.sendMessage(chatId, '❌ Missing `ZONE_ID`. Please enter a valid zone ID.\n\nUsage: `/ml USER_ID ZONE_ID`', { parse_mode: 'Markdown' });
    }

    const accountData = await getMLAccount(userid, zoneid);
    if (!accountData) {
        let message = '❌ *Error:* Wrong User ID or Server ID.\n\n'
        message += '⚠️ Please check the *USER\_ID* & *ZONE\_ID* and try again.\n'
        message += '🔄 If the issue persists, verify your input and retry.'

        return bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    }

    const { username, country } = accountData;

    let message = `🚀✨ 𝗨𝗦𝗘𝗥 𝗜𝗡𝗙𝗢 ✨🚀\n\n`
    message += `*🆔 User ID:* \`${userid}\`\n`
    message += `*🌍 Zone ID:* \`${zoneid}\`\n`
    message += `*💠 Nickname:* \`${username}\`\n`
    message += `*🌍 Region:* \`${country}\``

    bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
})

bot.onText(/\/fetch_orders/, (msg) => {
    validateCustomer(msg.chat.id, async (customer) => {
        const orders = await Order.find({ customer_id: customer._id })
            .sort({ createdAt: -1 })
            .select('_id status details.item details.price createdAt');

        if (orders.length === 0) {
            return bot.sendMessage(msg.chat.id, '❌ No orders found.');
        }

        let message = '📦 *Here are your orders:*\n\n'

        orders.forEach(order => {
            message += `🛍 ID: \`${order._id.toString()}\`\n`
            message += `📌 Item: *${order.details.item || 'N/A'}*\n`
            message += `💰 Price: *₹${order.details.price || 'N/A'}*\n`
            message += `${order.status === 'PENDING' ? '🟡' : order.status === 'FAILED' ? '🔴' : '🟢'} Status: *${order.status.charAt(0) + order.status.slice(1).toLowerCase() || 'N/A'}*\n`
            message += `🕒 Date: *${formatDate(order.createdAt)}*\n\n`
        });

        bot.sendMessage(msg.chat.id, message, { parse_mode: 'Markdown' });
    });
})

bot.onText(/\/(generate_invoice|order_details)(?:\s+(\S+))?$/, async (msg, match) => {
    validateCustomer(msg.chat.id, async (customer) => {
        const chatId = msg.chat.id;
        const command = match[1];
        const orderId = match[2];
        if (!orderId) {
            return bot.sendMessage(chatId, `❌ Please provide \`ORDER_ID\`.\n\nUsage: \`/${command} ORDER_ID\``, { parse_mode: 'Markdown' });
        }

        try {
            const order = await Order.findOne({ _id: orderId, customer_id: customer._id });
            if (!order || (command === 'generate_invoice' && order.status !== 'COMPLETED')) {
                return bot.sendMessage(chatId, `❌ ${command === 'order_details' ? 'Order' : 'Invoice'} not found.`);
            }

            let message = `✅ *${command === 'order_details' ? 'Order' : 'Invoice'} Found!*\n\n`
            message += `🛍 *Order ID:* \`${order._id.toString()}\`\n`
            message += `📌 *Item:* ${order.details.item || 'N/A'}\n`
            message += `💰 *Price:* ₹${order.details.price || 'N/A'}\n`
            message += `${order.status === 'PENDING' ? '🟡' : order.status === 'FAILED' ? '🔴' : '🟢'} Status: *${order.status.charAt(0) + order.status.slice(1).toLowerCase() || 'N/A'}*\n`
            message += `🕒 *Date:* ${formatDate(order.createdAt)}\n\n`

            if (command === 'generate_invoice' && order.status === 'COMPLETED') {
                message += `📄 *Invoice URL:* ${USER_CLIENT_URL}/invoice/${order._id}\n`
            }

            bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
        }
        catch (error) {
            bot.sendMessage(chatId, '❌ Invalid Order ID or an error occurred. Please try again.');
        }
    });
})

bot.onText(/\/logout/, (msg) => {
    validateCustomer(msg.chat.id, async (customer) => {
        await Customer.findByIdAndUpdate(customer._id, { $unset: { 'auth.telegram': 1 } });

        bot.sendMessage(msg.chat.id, '✅ You have been logged out successfully. See you again! 👋');
    });
})

bot.onText(/\/support/, (msg) => {
    bot.sendMessage(msg.chat.id, `*Support URL:* ${USER_CLIENT_URL}/contact`, { parse_mode: 'Markdown' });
})

bot.onText(/\/complaint$/, (msg) => {
    const chatId = msg.chat.id;
    const timeout = setTimeout(() => complaintSessions.delete(chatId), 10 * 60 * 1000);
    complaintSessions.set(chatId, { step: 'order_id', timeout });
    bot.sendMessage(chatId,
        '📝 *File a Complaint*\n\nPlease enter your *Order ID*:\n\n_Type /cancel at any time to cancel._',
        { parse_mode: 'Markdown' }
    );
})

bot.onText(/\/complaint_status(?:\s+(\S+))?/, async (msg, match) => {
    const chatId  = msg.chat.id;
    const ticketId = match[1];

    if (!ticketId) {
        return bot.sendMessage(chatId,
            '❌ Please provide your Ticket ID.\n\nUsage: `/complaint_status TICKET_ID`',
            { parse_mode: 'Markdown' }
        );
    }

    const complaint = await Complaint.findOne({ ticketId: ticketId.toUpperCase() })
        .select('ticketId status issue orderId createdAt')
        .lean();

    if (!complaint) {
        return bot.sendMessage(chatId, '❌ Complaint not found. Please check your Ticket ID.');
    }

    const issueLabel = Object.values(ISSUE_TYPES).find(t => t.value === complaint.issue)?.label || complaint.issue;
    const date = new Date(complaint.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

    let message = `🎫 *Complaint Status*\n\n`;
    message += `💻 *Ticket ID:* \`${complaint.ticketId}\`\n`;
    message += `🛒 *Order ID:* \`${complaint.orderId}\`\n`;
    message += `🔖 *Issue:* ${issueLabel}\n`;
    message += `${STATUS_EMOJIS[complaint.status] || complaint.status}\n`;
    message += `📅 *Filed:* ${date}`;

    bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
})

bot.onText(/\/cancel/, (msg) => {
    const chatId = msg.chat.id;
    if (complaintSessions.has(chatId)) {
        clearTimeout(complaintSessions.get(chatId).timeout);
        complaintSessions.delete(chatId);
        bot.sendMessage(chatId, '❌ Complaint filing cancelled.');
    } else {
        bot.sendMessage(chatId, 'ℹ️ No active session to cancel.');
    }
})

bot.onText(/\/help/, (msg) => {
    const chatId = msg.chat.id;

    let message = 'Available commands:\n'
    message += '🚀 */start*\n'
    message += '📌 */ml USER\_ID ZONE\_ID*\n'
    message += '📦 */fetch\_orders*\n'
    message += '🛒 */order\_details ORDER\_ID*\n'
    message += '🧭 */generate\_invoice ORDER\_ID*\n'
    message += '📝 */complaint*\n'
    message += '🎫 */complaint\_status TICKET\_ID*\n'
    message += '❌ */cancel*\n'
    message += '🚩 */logout*\n'
    message += '❓ */help*\n'

    bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
})

const validateCustomer = async (chatId, commandFunction) => {
    const customer = await Customer.findOne({ 'auth.telegram': chatId });

    if (!customer) {
        let message = '❌ You must be connected to iRestoreYT bot to access this command.\n\n'
        message += `📌 *Your Chat ID:* *${chatId}*\n\n`
        message += '🔗 *Follow these steps to connect with the iRestoreYT bot:*\n'
        message += '1️⃣ *Copy* the above Chat ID.\n'
        message += `2️⃣ *Open* this link: *${USER_CLIENT_URL}/telegram*\n`
        message += '3️⃣ *Paste* your Chat ID and tap *Connect*.\n\n'
        message += '⚡ *Enjoy seamless access to iRestoreYT!* 🚀'

        return bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
    }

    await commandFunction(customer);
}

const handleTelegram = (req, res) => {
    res.status(200).json({ status: 'Telegram bot is running!' });
}

module.exports = handleTelegram;