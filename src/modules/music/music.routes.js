const express = require("express");
const { requireAuth } = require("../../middleware/auth");
const { rateLimiter } = require("../../middleware/rateLimiter");
const controller = require("./music.controller");

const router = express.Router();
router.use(requireAuth);

router.get(
  "/catalog",
  rateLimiter({ action: "music-catalog", max: 30, windowSeconds: 60, failClosed: true }),
  controller.getCatalog,
);

module.exports = router;
