const express = require('express');
const router = express.Router();
const { requireAuth } = require('../../middleware/auth');

const walletController = require('./wallet.controller');

// Unity callback must remain public. HMAC verification protects it.
router.get('/unity/reward-callback', walletController.unityRewardCallback);

router.use(requireAuth);
router.get('/', walletController.getWallet);

module.exports = router;