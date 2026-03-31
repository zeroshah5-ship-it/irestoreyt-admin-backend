const express = require('express');
const {
    redirectPayment,
    verifyPayment,
    getWallet
} = require('../controllers/resellerControllers');

const router = express.Router();

router.get('/:email', redirectPayment);
router.get('/:email/verify', verifyPayment);
router.post('/wallet', getWallet);

module.exports = router;