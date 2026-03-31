const express = require('express');
const verifyCustomer = require('../middlewares/verify-customer');
const {
    changeAvatar,
    changeInfo,
    addReferredBy,
    getOrders,
    getInvoice
} = require('../controllers/customerControllers');

const router = express.Router();

router.post('/avatar', verifyCustomer, changeAvatar);
router.post('/info', verifyCustomer, changeInfo);
router.post('/referred-by', verifyCustomer, addReferredBy);
router.get('/orders', verifyCustomer, getOrders);
router.get('/invoice/:invoice_id', verifyCustomer, getInvoice);

module.exports = router;