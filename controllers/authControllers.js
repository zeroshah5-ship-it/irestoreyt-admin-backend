const axios = require('axios');
const jwt = require('jsonwebtoken');
const { hash, compare } = require('bcrypt');
const bot = require('../bot');
const Customer = require('../models/Customer');
const CacheManager = require('../utils/cache');
const generateReferralCode = require('../utils/generate-referral-code');
const { updateCustomerActivity } = require('../../../admin/backend/controllers/customerAnalyticsControllers');

const USER_CLIENT_URL = process.env.USER_CLIENT_URL;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = process.env.GOOGLE_USER_REDIRECT_URI;
const JWT_SECRET = process.env.JWT_USER_SECRET;

const otpStore = new Map();

exports.customerDetails = async (req, res) => {
    try {
        res.status(200).json({ customer: req.customer });
    }
    catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
}

exports.googleAuth = async (req, res) => {
    const { redirect_page, referred_by_code } = req.query;

    const state = encodeURIComponent(JSON.stringify({
        redirect_page,
        ...(referred_by_code && { referred_by_code: referred_by_code.toUpperCase() })
    }));

    const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${REDIRECT_URI}&response_type=code&scope=openid%20email%20profile&state=${state}`;
    res.redirect(googleAuthUrl);
}

exports.googleCallback = async (req, res) => {
    const { code, state } = req.query;
    if (!code) {
        return res.redirect(`${USER_CLIENT_URL}?type=google&error=Authentication failed!`);
    }

    let redirect_page = null;
    let referred_by_code = null;
    if (state) {
        try {
            const parsed = JSON.parse(decodeURIComponent(state));
            redirect_page = parsed.redirect_page;
            referred_by_code = parsed.referred_by_code;
        }
        catch { }
    }

    try {
        const tokenResponse = await axios.post('https://oauth2.googleapis.com/token', {
            code,
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            redirect_uri: REDIRECT_URI,
            grant_type: 'authorization_code',
        });

        const { access_token } = tokenResponse.data;

        const googleUser = await axios.get(`https://www.googleapis.com/oauth2/v3/userinfo`, {
            headers: { Authorization: `Bearer ${access_token}` },
        });

        const { name, picture, email } = googleUser.data;

        let customer = await Customer.findOne({ 'auth.email': email });

        if (customer) {
            if (customer.isBanned) {
                return res.redirect(`${USER_CLIENT_URL}`);
            }
        }
        else {
            const newReferralCode = await generateReferralCode();
            const referrer = referred_by_code ? await Customer.findOne({ referralCode: referred_by_code }) : null;

            customer = new Customer({
                name,
                avatar: picture,
                googleAvatar: picture,
                auth: { email },
                contact: { email },
                referralCode: newReferralCode,
                referredBy: referrer ? referred_by_code : null
            });
        }

        const jwtToken = jwt.sign(
            { id: customer._id },
            JWT_SECRET,
            { expiresIn: '365d' }
        );

        customer.auth.token = jwtToken;
        await customer.save();

        // Track login activity
        try {
            await updateCustomerActivity(customer._id, 'login');
        } catch (activityError) {
            console.error('Failed to update activity:', activityError);
        }

        const redirectPage = redirect_page ? `&redirect_page=${redirect_page}` : '';

        res.redirect(`${USER_CLIENT_URL}?type=google&token=${jwtToken}${redirectPage}`);
    }
    catch (error) {
        res.redirect(`${USER_CLIENT_URL}?type=google&error=Authentication failed!`);
    }
}

exports.verifyPhone = async (req, res) => {
    const { phone, password } = req.body;

    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    else if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Phone must be exactly 10 digits' });
    else if (!password) return res.status(400).json({ error: 'Password is required' });

    try {
        const customer = await Customer.findOne({ 'auth.phone': phone });
        if (customer) {
            if (customer.isBanned) {
                return res.status(403).json({ error: 'Account is banned' });
            }
        }
        else return res.status(400).json({ error: 'Account does not exist' });

        if (!customer?.auth?.password) return res.status(400).json({ error: 'Click on Forgot Password and reset your password' });

        const isPasswordValid = await compare(password, customer.auth.password);
        if (!isPasswordValid) return res.status(400).json({ error: 'Incorrect password' });

        const jwtToken = jwt.sign(
            { id: customer._id },
            JWT_SECRET,
            { expiresIn: '365d' }
        );

        customer.auth.token = jwtToken;
        await customer.save();

        // Track login activity
        try {
            await updateCustomerActivity(customer._id, 'login');
        } catch (activityError) {
            console.error('Failed to update activity:', activityError);
        }

        res.status(200).json({
            customer: (({ _id, auth, ...rest }) => rest)(customer.toObject()),
            token: jwtToken
        });
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to verify credentials' });
    }
}

exports.sendOTP = async (req, res) => {
    const OTP_API_KEY = CacheManager.getInstance().getKey('OTP_API_KEY');

    const { phone, password, referred_by_code } = req.body;

    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    else if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Phone must be exactly 10 digits' });
    else if (!password) return res.status(400).json({ error: 'Password is required' });

    const customer = await Customer.findOne({ 'auth.phone': phone });
    if (customer) return res.status(400).json({ error: 'Account already exists' });

    try {
        const otp = Math.floor(100000 + Math.random() * 900000);
        otpStore.set(phone, {
            otp,
            password,
            expiresAt: Date.now() + 5 * 60 * 1000,
            ...(referred_by_code && { referred_by_code: referred_by_code.toUpperCase() })
        });

        await axios.get(`https://2factor.in/API/V1/${OTP_API_KEY}/SMS/+91${phone}/${otp}/OTP1`);
        res.status(200).json({ message: 'OTP sent successfully' });
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to send OTP' });
    }
}

exports.verifyOTP = async (req, res) => {
    const { name, phone, otp } = req.body;

    if (!name) return res.status(400).json({ error: 'Name is required' });
    else if (!phone) return res.status(400).json({ error: 'Phone is required' });
    else if (!otp) return res.status(400).json({ error: 'OTP is required' });

    const storedData = otpStore.get(phone);
    if (!storedData) {
        return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
    }

    // OTP brute force protection: max 3 attempts
    storedData.attempts = (storedData.attempts || 0) + 1;
    if (storedData.attempts > 3) {
        otpStore.delete(phone);
        return res.status(429).json({ error: 'Too many failed attempts. Please request a new OTP.' });
    }

    if (parseInt(otp) !== storedData.otp) {
        otpStore.set(phone, storedData);
        return res.status(400).json({ error: 'Invalid OTP' });
    }
    if (Date.now() > storedData.expiresAt) {
        otpStore.delete(phone);
        return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
    }

    otpStore.delete(phone);

    let customer = await Customer.findOne({ 'auth.phone': phone });
    if (!customer) {
        const hashedPassword = await hash(storedData.password, 10);
        const newReferralCode = await generateReferralCode();

        const referrer = storedData.referred_by_code ? await Customer.findOne({ referralCode: storedData.referred_by_code }) : null;

        customer = new Customer({
            name,
            auth: { phone, password: hashedPassword },
            contact: { phone },
            referralCode: newReferralCode,
            referredBy: referrer ? storedData.referred_by_code : null
        });
        await customer.save();
    }

    const jwtToken = jwt.sign(
        { id: customer._id },
        JWT_SECRET,
        { expiresIn: '365d' }
    );

    customer.auth.token = jwtToken;
    await customer.save();

    // Track login activity
    try {
        await updateCustomerActivity(customer._id, 'login');
    } catch (activityError) {
        console.error('Failed to update activity:', activityError);
    }

    res.status(200).json({
        customer: (({ _id, auth, ...rest }) => rest)(customer.toObject()),
        token: jwtToken
    });
}

exports.forgotPassword = async (req, res) => {
    const OTP_API_KEY = CacheManager.getInstance().getKey('OTP_API_KEY');

    const { phone } = req.body;

    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    else if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Phone must be exactly 10 digits' });

    const customer = await Customer.findOne({ 'auth.phone': phone });
    if (!customer) return res.status(400).json({ error: 'Account does not exist' });

    try {
        const otp = Math.floor(100000 + Math.random() * 900000);
        otpStore.set(phone, { otp, expiresAt: Date.now() + 5 * 60 * 1000 });

        await axios.get(`https://2factor.in/API/V1/${OTP_API_KEY}/SMS/+91${phone}/${otp}/OTP1`);
        res.status(200).json({ message: 'OTP sent successfully' });
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to send OTP' });
    }
}

exports.resetPassword = async (req, res) => {
    const { phone, otp, password } = req.body;

    if (!phone) return res.status(400).json({ error: 'Phone is required' });
    else if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: 'Phone must be exactly 10 digits' });
    else if (!otp) return res.status(400).json({ error: 'OTP is required' });
    else if (!password) return res.status(400).json({ error: 'Password is required' });

    const storedData = otpStore.get(phone);
    if (!storedData) {
        return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
    }

    // OTP brute force protection: max 3 attempts
    storedData.attempts = (storedData.attempts || 0) + 1;
    if (storedData.attempts > 3) {
        otpStore.delete(phone);
        return res.status(429).json({ error: 'Too many failed attempts. Please request a new OTP.' });
    }

    if (parseInt(otp) !== storedData.otp) {
        otpStore.set(phone, storedData);
        return res.status(400).json({ error: 'Invalid OTP' });
    }
    if (Date.now() > storedData.expiresAt) {
        otpStore.delete(phone);
        return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
    }

    otpStore.delete(phone);

    let customer = await Customer.findOne({ 'auth.phone': phone });
    if (!customer) return res.status(400).json({ error: 'Account does not exist' });

    const hashedPassword = await hash(password, 10);
    customer.auth.password = hashedPassword;
    await customer.save();

    res.status(200).json({
        message: 'Password reset sucessfully!'
    });
}

exports.connectTelegram = async (req, res) => {
    const { chatId } = req.body;
    if (!chatId) return res.status(400).json({ error: 'Chat ID is required' });

    try {
        const customer = await Customer.findById(req.customer._id);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        if (customer.auth?.telegram) {
            await bot.sendMessage(chatId, `⚠️ You are already connected to iRestoreYT bot.`, { parse_mode: 'Markdown' });
            return res.status(400).json({ error: 'You are already connected to the bot.' });
        }

        let message = `✅ *Hello${req.customer?.name ? `, ${req.customer.name}` : ''}!* 🎉\n\n`
        message += `🚀 You are now *connected* with the *iRestoreYT Bot*!\n\n`
        message += `🔥 Enjoy seamless access and stay updated!`

        await bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });

        customer.auth.telegram = chatId;
        await customer.save();

        res.status(200).json({ message: 'Telegram connected successfully!' });
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to connect Telegram!' });
    }
}

exports.disconnectTelegram = async (req, res) => {
    try {
        await Customer.findByIdAndUpdate(req.customer._id, { $unset: { 'auth.telegram': 1 } });

        bot.sendMessage(req.customer.auth.telegram, '✅ You have been logged out successfully. See you again! 👋');

        res.status(200).send();
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to connect telegram' });
    }
}

exports.logoutCustomer = async (req, res) => {
    try {
        await Customer.findByIdAndUpdate(req.customer._id, { $unset: { 'auth.token': 1 } });

        res.status(200).send();
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to logout' });
    }
}