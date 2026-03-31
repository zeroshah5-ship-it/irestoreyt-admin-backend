const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const {
    customerDetails,
    googleAuth,
    googleCallback,
    verifyPhone,
    sendOTP,
    verifyOTP,
    forgotPassword,
    resetPassword,
    connectTelegram,
    disconnectTelegram,
    logoutCustomer
} = require('../controllers/authControllers');

const router = express.Router();

router.get('/customer', verifyCustomer, customerDetails);
router.get('/google', googleAuth);
router.get('/google/callback', googleCallback);
router.post('/phone', verifyPhone);
router.post('/send-otp', sendOTP);
router.post('/verify-otp', verifyOTP);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.post('/telegram/connect', verifyCustomer, connectTelegram);
router.get('/telegram/disconnect', verifyCustomer, disconnectTelegram);
router.get('/logout', verifyCustomer, logoutCustomer);

module.exports = router;