const crypto = require('crypto');
const env = require('../../config/env');

function getCredentials(userId) {
  if (!env.turn.host || !env.turn.secret) {
    return null;
  }

  const expiry = Math.floor(Date.now() / 1000) + env.turn.ttl;
  const username = `${expiry}:${userId}`;
  const credential = crypto
    .createHmac('sha1', env.turn.secret)
    .update(username)
    .digest('base64');

  return {
    iceServers: [
      { urls: `stun:${env.turn.host}:${env.turn.port}` },
      {
        urls: [
          `turn:${env.turn.host}:${env.turn.port}?transport=udp`,
          `turn:${env.turn.host}:${env.turn.port}?transport=tcp`,
        ],
        username,
        credential,
      },
    ],
    expiresAt: expiry,
  };
}

module.exports = { getCredentials };
