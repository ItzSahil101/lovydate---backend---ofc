const express = require('express');
const router = express.Router();
const worldReportController = require('./world.report.controller');
const worldController = require('./world.controller');
const worldNotificationsController = require('./world.notifications.controller');
const consentController = require('./world.consent.controller');
const { requireAuth } = require('../../middleware/auth');
const { rateLimiter } = require('../../middleware/rateLimiter');

router.use(requireAuth);

router.get('/notification-settings',
  rateLimiter({ action: 'world-notification-settings', max: 30, windowSeconds: 60 }),
  worldNotificationsController.getSettings
);
router.put('/notification-settings',
  rateLimiter({ action: 'world-notification-settings-update', max: 20, windowSeconds: 60 }),
  worldNotificationsController.updateSettings
);
router.post('/profile-requests',
  rateLimiter({ action: 'world-profile-request', max: 10, windowSeconds: 60 }),
  consentController.requestProfile
);
router.get(
  '/shared-profiles',
  rateLimiter({ action: 'world-shared-profiles', max: 30, windowSeconds: 60 }),
  consentController.getSharedProfiles
);
router.get('/profile-requests',
  rateLimiter({ action: 'world-profile-requests', max: 30, windowSeconds: 60 }),
  consentController.getIncomingRequests
);
router.get(
  '/profile-requests/outgoing',
  rateLimiter({ action: 'world-profile-outgoing', max: 30, windowSeconds: 60 }),
  consentController.getOutgoingRequests
);

router.delete(
  '/profile-requests/:requestId',
  rateLimiter({ action: 'world-profile-cancel', max: 20, windowSeconds: 60 }),
  consentController.cancelOutgoingRequest
);

router.patch('/profile-requests/:requestId',
  rateLimiter({ action: 'world-profile-response', max: 20, windowSeconds: 60 }),
  consentController.respondToRequest
);
router.get('/profile/:anonymousId',
  rateLimiter({ action: 'world-consented-profile', max: 30, windowSeconds: 60 }),
  consentController.getConsentedProfile
);

router.post(
  '/join',
  rateLimiter({ action: 'world-join', max: 10, windowSeconds: 60 }),
  worldController.joinWorld
);

router.get(
  '/messages',
  rateLimiter({ action: 'world-messages', max: 60, windowSeconds: 60 }),
  worldController.getMessages
);

router.post(
  '/messages',
  rateLimiter({ action: 'world-send', max: 10, windowSeconds: 60 }),
  worldController.sendMessage
);

router.put(
  '/messages/:messageId/reaction',
  rateLimiter({ action: 'world-message-reaction', max: 60, windowSeconds: 60 }),
  worldController.reactToMessage
);

router.delete(
  '/messages/:messageId',
  rateLimiter({ action: 'world-message-delete-me', max: 30, windowSeconds: 60 }),
  worldController.deleteMessageForMe
);
router.post(
  '/members/:anonymousId/report',
  rateLimiter({ action: 'world-report', max: 5, windowSeconds: 60 }),
  worldReportController.reportMember
);

module.exports = router;
