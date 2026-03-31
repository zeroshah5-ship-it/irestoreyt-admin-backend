const express = require('express');
const {
    getHome,
    getBadges,
    getBanners,
    getLeaderboard,
    getAccounts,
    getSearchItems,
    getGifts,
    getHeroes,
    getHeroRank,
    checkMLUser
} = require('../controllers/otherControllers');

const router = express.Router();

router.get('/home', getHome);
router.get('/badges', getBadges);
router.get('/banners', getBanners);
router.get('/leaderboard', getLeaderboard);
router.get('/accounts', getAccounts);
router.get('/search', getSearchItems);
router.get('/gifts', getGifts);
router.get('/hero', getHeroes);
router.get('/hero-rank', getHeroRank);
router.get('/ml-user', checkMLUser);

module.exports = router;