const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const {
    fetchRedeems,
    verifyRedeem,
    topupRedeem
} = require('../controllers/redeemControllers');

const router = express.Router();

router.get('/', verifyCustomer, fetchRedeems);
router.post('/verify', verifyCustomer, verifyRedeem);
router.post('/topup', verifyCustomer, topupRedeem);

module.exports = router;
