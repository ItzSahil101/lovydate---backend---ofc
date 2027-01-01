const express = require('express');
const router = express.Router();
const worldReportController = require('./world.report.controller');
const worldController = require('./world.controller');
const worldNotificationsController = require('./world.notifications.controller');
const consentController = require('./world.consent.controller');
const blindDateInvitationController = require('./blind_date.invitation.controller');
const blindDateController = require('./blind_date.controller');
const turnController = require('./turn.controller');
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


router.post('/blind-date/invitations',
  rateLimiter({ action: 'blind-date-invite', max: 10, windowSeconds: 60 }),
  blindDateInvitationController.create
);
router.get('/blind-date/invitations',
  rateLimiter({ action: 'blind-date-incoming', max: 30, windowSeconds: 60 }),
  blindDateInvitationController.incoming
);
router.get('/blind-date/invitations/outgoing',
  rateLimiter({ action: 'blind-date-outgoing', max: 30, windowSeconds: 60 }),
  blindDateInvitationController.outgoing
);
router.patch('/blind-date/invitations/:invitationId',
  rateLimiter({ action: 'blind-date-invitation-response', max: 20, windowSeconds: 60 }),
  blindDateInvitationController.respond
);
router.delete('/blind-date/invitations/:invitationId',
  rateLimiter({ action: 'blind-date-invitation-cancel', max: 20, windowSeconds: 60 }),
  blindDateInvitationController.cancel
);

router.get('/blind-date/turn-credentials',
  rateLimiter({ action: 'blind-date-turn-credentials', max: 20, windowSeconds: 60 }),
  turnController.getCredentials
);

router.post('/blind-date/queue',
  rateLimiter({ action: 'blind-date-queue-join', max: 10, windowSeconds: 60 }),
  blindDateController.joinQueue
);
router.get('/blind-date/queue/count',
  rateLimiter({ action: 'blind-date-queue-count', max: 30, windowSeconds: 60 }),
  blindDateController.getQueueCount
);
router.delete('/blind-date/queue',
  rateLimiter({ action: 'blind-date-queue-leave', max: 20, windowSeconds: 60 }),
  blindDateController.leaveQueue
);
router.get('/blind-date/sessions',
  rateLimiter({ action: 'blind-date-sessions', max: 30, windowSeconds: 60 }),
  blindDateController.getActiveSessions
);
router.get('/blind-date/session',
  rateLimiter({ action: 'blind-date-session', max: 30, windowSeconds: 60 }),
  blindDateController.getActiveSession
);
router.post('/blind-date/session/:sessionId/accept',
  rateLimiter({ action: 'blind-date-session-accept', max: 10, windowSeconds: 60 }),
  blindDateController.acceptSession
);
router.delete('/blind-date/session/:sessionId',
  rateLimiter({ action: 'blind-date-session-end', max: 20, windowSeconds: 60 }),
  blindDateController.endSession
);
router.post('/blind-date/session/:sessionId/unmatch',
  rateLimiter({ action: 'blind-date-unmatch', max: 10, windowSeconds: 60 }),
  blindDateController.unmatchSession
);
router.post('/blind-date/session/:sessionId/messages',
  rateLimiter({ action: 'blind-date-message', max: 30, windowSeconds: 60 }),
  blindDateController.sendMessage
);
router.post('/blind-date/session/:sessionId/profile-request',
  rateLimiter({ action: 'blind-date-profile-request', max: 5, windowSeconds: 60 }),
  blindDateController.requestProfile
);
router.patch('/blind-date/session/:sessionId/profile-request/:requestId',
  rateLimiter({ action: 'blind-date-profile-response', max: 10, windowSeconds: 60 }),
  blindDateController.respondToProfileRequest
);
router.get('/blind-date/session/:sessionId/profile-requests/pending',
  rateLimiter({ action: 'blind-date-profile-pending', max: 30, windowSeconds: 60 }),
  blindDateController.getPendingProfileRequests
);router.get('/blind-date/session/:sessionId/partner-profile',
  rateLimiter({ action: 'blind-date-partner-profile', max: 30, windowSeconds: 60 }),
  blindDateController.getPartnerProfile
);
module.exports = router;



