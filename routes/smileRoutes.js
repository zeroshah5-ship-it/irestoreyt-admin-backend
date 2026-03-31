const express = require('express');
const {
    createOrder,
    fetchProduct,
    fetchProductList,
    getRole
} = require('../controllers/smileControllers');

const router = express.Router();

router.post('/createorder', createOrder);
router.post('/product', fetchProduct);
router.post('/productlist', fetchProductList);
router.post('/getrole', getRole);

module.exports = router;