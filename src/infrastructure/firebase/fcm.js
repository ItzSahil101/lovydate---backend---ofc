require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');
const { getAuth } = require('firebase-admin/auth');
const { query } = require('../database/pool');

let firebaseApp = null;

function initFirebase() {
  if (firebaseApp || getApps().length > 0) {
    firebaseApp = getApps()[0];
    return;
  }

  try {
    let serviceAccount = null;

    // 1. Check direct FIREBASE_SERVICE_ACCOUNT or FIREBASE_SERVIC_ACCOUNT in env (JSON string or file path)
    const rawEnv = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVIC_ACCOUNT;
    if (rawEnv) {
      let raw = rawEnv.trim();
      if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
        raw = raw.slice(1, -1).trim();
      }

      if (raw.startsWith('{')) {
        serviceAccount = JSON.parse(raw);
      } else {
        const resolvedPath = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
        if (fs.existsSync(resolvedPath)) {
          serviceAccount = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
        }
      }
    }

    // 2. Check GOOGLE_APPLICATION_CREDENTIALS
    if (!serviceAccount && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      const gPath = path.isAbsolute(process.env.GOOGLE_APPLICATION_CREDENTIALS)
        ? process.env.GOOGLE_APPLICATION_CREDENTIALS
        : path.resolve(process.cwd(), process.env.GOOGLE_APPLICATION_CREDENTIALS);
      if (fs.existsSync(gPath)) {
        serviceAccount = JSON.parse(fs.readFileSync(gPath, 'utf8'));
      }
    }

    // 3. Check local default file in backend root
    if (!serviceAccount) {
      const defaultPaths = [
        path.resolve(process.cwd(), 'serviceAccountKey.json'),
        path.resolve(process.cwd(), 'firebase-service-account.json'),
        path.resolve(__dirname, '../../../serviceAccountKey.json'),
      ];
      for (const p of defaultPaths) {
        if (fs.existsSync(p)) {
          serviceAccount = JSON.parse(fs.readFileSync(p, 'utf8'));
          break;
        }
      }
    }

    if (serviceAccount) {
      firebaseApp = initializeApp({
        credential: cert(serviceAccount),
      });
      console.log('✅ Firebase Admin SDK initialized successfully');
      return;
    }

    console.warn('Firebase Admin SDK is unavailable because credentials are not configured.');
  } catch (err) {
    console.warn('⚠️ Firebase Admin SDK initialization error:', err.message);
  }
}

function requireFirebaseApp() {
  initFirebase();
  if (!firebaseApp && getApps().length === 0) {
    throw new Error('Firebase credentials are not configured');
  }
  return firebaseApp || getApps()[0];
}

async function verifyFirebaseIdToken(idToken) {
  return getAuth(requireFirebaseApp()).verifyIdToken(idToken, true);
}

let tableEnsured = false;
async function ensureUserDevicesTable() {
  if (tableEnsured) return;
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS user_devices (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_token TEXT NOT NULL,
        platform VARCHAR(32) DEFAULT 'android',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, device_token)
      );
      CREATE INDEX IF NOT EXISTS idx_user_devices_user_id ON user_devices(user_id);
      CREATE INDEX IF NOT EXISTS idx_user_devices_device_token ON user_devices(device_token);
    `);
    tableEnsured = true;
  } catch (err) {
    // Non-fatal if table already exists or migrations handle it
  }
}

async function saveDeviceToken(userId, deviceToken, platform = 'android') {
  if (!userId || !deviceToken) return;
  try {
    await ensureUserDevicesTable();
    // 1. Remove this device token from other users (e.g. previous logged-out account on same device)
    await query(
      `DELETE FROM user_devices WHERE device_token = $1 AND user_id != $2`,
      [deviceToken, userId]
    );

    // 2. Upsert token for current user
    await query(
      `INSERT INTO user_devices (user_id, device_token, platform, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id, device_token) DO UPDATE SET updated_at = NOW(), platform = $3`,
      [userId, deviceToken, platform]
    );
  } catch (err) {
    console.error('Error saving device token:', err);
    throw err;
  }
}

async function removeDeviceToken(userId, deviceToken) {
  try {
    await query(
      `DELETE FROM user_devices WHERE user_id = $1 AND device_token = $2`,
      [userId, deviceToken]
    );
  } catch (err) {
    console.error('Error removing device token:', err);
  }
}

async function sendPushToUser(userId, { title, body, data = {} }) {
  try {
    await ensureUserDevicesTable();
    const res = await query(
      `SELECT DISTINCT device_token FROM user_devices
       WHERE user_id = $1 AND device_token IS NOT NULL`,
      [userId]
    );

    const tokens = [...new Set(res.rows.map((r) => r.device_token).filter(Boolean))];
    if (tokens.length === 0) {
      console.warn(`[FCM] No registered device token for user ${userId}`);
      return { successCount: 0, failureCount: 0, noTokens: true };
    }

    initFirebase();
    const app = firebaseApp || getApps()[0];
    if (!app) {
      console.error('[FCM] Firebase Admin is not initialized; push not sent.');
      return { successCount: 0, failureCount: tokens.length, firebaseUnavailable: true };
    }

    const messaging = getMessaging(app);
    const response = await messaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k, String(v ?? '')])
      ),
    });

    console.log(
      `[FCM] User ${userId}: ${response.successCount} delivered, ${response.failureCount} failed`
    );

    return {
      successCount: response.successCount,
      failureCount: response.failureCount,
    };
  } catch (err) {
    console.error(`[FCM] Push send error for user ${userId}:`, err.message);
    throw err;
  }
}
async function broadcastPushNotification({ title, body, data = {}, userIds = null }) {
  let sent = 0;
  let failed = 0;
  let totalTokens = 0;
  try {
    await ensureUserDevicesTable();
    let sql = `SELECT DISTINCT device_token FROM user_devices WHERE device_token IS NOT NULL`;
    const params = [];
    if (userIds && Array.isArray(userIds)) {
      if (userIds.length === 0) {
        console.log(`[FCM Broadcast] Empty audience list for "${title}", skipped.`);
        return { totalTokens: 0, sent: 0 };
      }
      params.push(userIds);
      sql += ` AND user_id = ANY($1::uuid[])`;
    }
    const res = await query(sql, params);
    if (res.rows.length === 0) {
      console.log(`[FCM Broadcast] No device tokens found to receive broadcast "${title}"`);
      return { totalTokens: 0, sent: 0 };
    }

    const tokens = [...new Set(res.rows.map((r) => r.device_token).filter(Boolean))];
    if (tokens.length === 0) return { totalTokens: 0, sent: 0 };
    totalTokens = tokens.length;

    initFirebase();
    if (firebaseApp || getApps().length > 0) {
      const messaging = getMessaging(firebaseApp || getApps()[0]);
      for (let i = 0; i < tokens.length; i += 500) {
        const chunk = tokens.slice(i, i + 500);
        const message = {
          tokens: chunk,
          notification: { title, body },
          data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v ?? '')])),
        };
        const result = await messaging.sendEachForMulticast(message);
        sent += result.successCount;
        failed += result.failureCount;
      }
      console.log(`[FCM Broadcast] Broadcasted "${title}" to ${tokens.length} distinct devices.`);
      return { totalTokens, sent, failed };
    }
    return { totalTokens, sent: 0, failed: totalTokens, unavailable: true };
  } catch (err) {
    console.error('[FCM Broadcast] Error broadcasting push:', err);
    return { totalTokens, sent, failed: Math.max(failed, totalTokens - sent), error: 'Push delivery failed' };
  }
}

module.exports = {
  saveDeviceToken,
  removeDeviceToken,
  sendPushToUser,
  broadcastPushNotification,
  verifyFirebaseIdToken,
};
