const consentService = require('./world.consent.service');
const { success } = require('../../shared/response');

async function requestProfile(req, res, next) {
  try {
    return success(res, await consentService.requestProfile(req.user.userId, req.body?.anonymousId));
  } catch (err) { next(err); }
}

async function getIncomingRequests(req, res, next) {
  try {
    return success(res, await consentService.getIncomingRequests(req.user.userId));
  } catch (err) { next(err); }
}

async function getSharedProfiles(req, res, next) {
  try {
    return success(res, await consentService.getSharedProfiles(req.user.userId));
  } catch (err) {
    next(err);
  }
}
async function getOutgoingRequests(req, res, next) {
  try {
    return success(
      res,
      await consentService.getOutgoingRequests(req.user.userId)
    );
  } catch (err) {
    next(err);
  }
}

async function cancelOutgoingRequest(req, res, next) {
  try {
    return success(
      res,
      await consentService.cancelOutgoingRequest(
        req.user.userId,
        req.params.requestId
      )
    );
  } catch (err) {
    next(err);
  }
}

async function respondToRequest(req, res, next) {
  try {
    return success(res, await consentService.respondToRequest(
      req.user.userId, req.params.requestId, req.body?.action
    ));
  } catch (err) { next(err); }
}

async function getConsentedProfile(req, res, next) {
  try {
    return success(res, await consentService.getConsentedProfile(
      req.user.userId, req.params.anonymousId
    ));
  } catch (err) { next(err); }
}

module.exports = {
  requestProfile,
  getIncomingRequests,
  getOutgoingRequests,
  getSharedProfiles,
  cancelOutgoingRequest,
  respondToRequest,
  getConsentedProfile,
};
