const express = require('express');
const { requireAdminAuth, requirePermission } = require('../middleware/adminAuth');
const controller = require('./adminRestrictions.controller');

const router = express.Router();

router.use(requireAdminAuth);

router.get('/world/feed', requirePermission('users.read'), controller.getWorldFeed);
router.post('/world/announcements', requirePermission('users.suspend'), controller.sendWorldAnnouncement);

router.delete(
  '/world/message/:messageId',
  requirePermission('users.suspend'),
  controller.removeWorldMessage
);

router.get(
  '/world/settings',
  requirePermission('users.read'),
  controller.getWorldSettings
);

router.put(
  '/world/settings',
  requirePermission('users.suspend'),
  controller.updateWorldSettings
);

router.get('/', requirePermission('users.read'), controller.listRestrictions);

router.post(
  '/world/:userId/warn',
  requirePermission('users.suspend'),
  controller.warnWorldUser
);
router.post(
  '/world/:userId/suspend',
  requirePermission('users.suspend'),
  controller.suspendWorldUser
);

router.post(
  '/world/:userId/ban',
  requirePermission('users.suspend'),
  controller.banWorldUser
);


router.delete(
  '/world/:userId',
  requirePermission('users.suspend'),
  controller.unrestrictWorldUser
);

module.exports = router;
