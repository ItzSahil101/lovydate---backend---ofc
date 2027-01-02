const crypto = require('crypto');
const walletRepository = require('./wallet.repository');

async function getWallet(req, res, next) {
  try {
    const wallet = await walletRepository.getWallet(req.user.userId);
    res.json({ success: true, data: wallet });
  } catch (error) {
    next(error);
  }
}

async function unityRewardCallback(req, res) {
  try {
    const secret = process.env.UNITY_REWARDED_S2S_SECRET;

    if (!secret) {
      return res.status(503).send('Reward verification unavailable');
    }

    const params = req.query;

    if (
      Object.values(params).some((value) => typeof value !== 'string') ||
      typeof params.hmac !== 'string' ||
      typeof params.sid !== 'string' ||
      typeof params.oid !== 'string' ||
      !params.oid.trim() ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(params.sid)
    ) {
      return res.status(400).send('Invalid callback parameters');
    }

    const canonical = Object.keys(params)
      .filter((key) => key !== 'hmac')
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join(',');

    const expected = crypto
      .createHmac('md5', secret)
      .update(canonical)
      .digest('hex');

    const received = params.hmac.toLowerCase();

    const expectedBuffer = Buffer.from(expected, 'hex');
    const receivedBuffer = Buffer.from(received, 'hex');

    if (
      !/^[a-f0-9]{32}$/.test(received) ||
      receivedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      return res.status(403).send('Invalid signature');
    }

    await walletRepository.awardUnityReward(params.sid, params.oid);
    return res.status(200).send('1');
  } catch (error) {
    console.error('Unity reward callback failed:', error);
    return res.status(500).send('Reward processing failed');
  }
}

module.exports = { getWallet, unityRewardCallback };