const musicService = require("./music.service");
const { success } = require("../../shared/response");

async function getCatalog(req, res, next) {
  try {
    return success(res, await musicService.getCatalog(req.query));
  } catch (err) {
    next(err);
  }
}

module.exports = { getCatalog };
