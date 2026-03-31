const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const {
    orderWalletTopup,
    verifyWalletTopup,
    cancelWalletTopup,
    orderSmileML,
    orderMoogoldML,
    orderMoogoldOtherProduct
} = require('../controllers/walletControllers');

const router = express.Router();

router.post('/order', verifyCustomer, orderWalletTopup);
router.get('/verify', verifyCustomer, verifyWalletTopup);
router.get('/cancel', verifyCustomer, cancelWalletTopup);

router.post('/provider-1/mobilelegends', verifyCustomer, orderSmileML);
router.post('/provider-2/mobilelegends', verifyCustomer, orderMoogoldML);
router.post('/provider-2/other', verifyCustomer, orderMoogoldOtherProduct);

module.exports = router;