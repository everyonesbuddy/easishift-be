// middleware/biddingMiddleware.js
// Bidding is a per-workspace setting (Facility Preferences → Shift and
// vacation bidding). When it's off, the bidding endpoints refuse requests.
const FacilityPreferences = require("../models/facilityPreferencesModel");

const biddingEnabled = async (tenantId) => {
  const prefs = await FacilityPreferences.findOne({ tenantId }).select("bidding").lean();
  return Boolean(prefs?.bidding?.enabled);
};

const requireBidding = async (req, res, next) => {
  try {
    if (await biddingEnabled(req.tenantId)) return next();
    return res.status(403).json({
      message: "Shift and vacation bidding is off for this workspace. Turn it on in Facility Preferences.",
      errorCode: "BIDDING_OFF",
    });
  } catch (err) {
    next(err);
  }
};

module.exports = { requireBidding, biddingEnabled };
