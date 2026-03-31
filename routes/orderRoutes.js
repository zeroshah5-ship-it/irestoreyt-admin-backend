const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const {
    orderML,
    orderOtherProduct,
    orderManual,
    cancelOrder
} = require('../controllers/orderControllers');

const router = express.Router();

router.post('/mobilelegends', verifyCustomer, orderML);
router.post('/other', verifyCustomer, orderOtherProduct);
router.post('/manual', verifyCustomer, orderManual);

router.get('/cancel', verifyCustomer, cancelOrder);

module.exports = router;