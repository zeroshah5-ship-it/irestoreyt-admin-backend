const express = require('express');
const {
    fetchSmileProduct,
    fetchMoogoldProduct,
    fetchSmileProducts,
    fetchMoogoldProducts,
    fetchSmileAllPacks,
    fetchMoogoldAllPacks,
    fetchRanks
} = require('../controllers/productControllers');

const router = express.Router();

router.get('/provider-1', fetchSmileProduct);
router.get('/provider-2', fetchMoogoldProduct);

router.get('/provider-1/list', fetchSmileProducts);
router.get('/provider-2/list', fetchMoogoldProducts);

router.get('/provider-1/packs', fetchSmileAllPacks);
router.get('/provider-2/packs', fetchMoogoldAllPacks);

router.get('/rank-boost', fetchRanks);

module.exports = router;