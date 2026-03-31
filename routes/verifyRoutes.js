const express = require('express');
const {
    verifySmileMLOrder,
    verifyMoogoldMLOrder,
    verifyMoogoldOtherProductOrder
} = require('../controllers/verifyControllers');

const router = express.Router();

router.get('/provider-1/mobilelegends', verifySmileMLOrder);
router.get('/provider-2/mobilelegends', verifyMoogoldMLOrder);
router.get('/provider-2/other', verifyMoogoldOtherProductOrder);

module.exports = router;