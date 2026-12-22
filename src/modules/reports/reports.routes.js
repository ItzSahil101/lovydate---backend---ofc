const express = require('express');
const router = express.Router();
const reportsController = require('./reports.controller');
const { requireAuth } = require('../../middleware/auth');
const { rateLimiter } = require('../../middleware/rateLimiter');

router.use(requireAuth);

router.post(
  '/',
  rateLimiter({ action: 'report', max: 30, windowSeconds: 60 }),
  reportsController.reportUser
);

router.post(
  '/:targetUserId/report',
  rateLimiter({ action: 'report', max: 30, windowSeconds: 60 }),
  reportsController.reportUser
);

router.post(
  '/world-message/:messageId',
  rateLimiter({ action: 'report', max: 30, windowSeconds: 60 }),
  reportsController.reportWorldMessage
);
module.exports = router;
