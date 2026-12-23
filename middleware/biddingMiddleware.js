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

// Week-by-week building tools (auto-fill, auto-generate) are for facilities
// that build the schedule each week. A bid facility's roster comes from the
// bid, so these refuse with a clear message instead of mixing the two.
const requireWeeklyMode = async (req, res, next) => {
  try {
    if (!(await biddingEnabled(req.tenantId))) return next();
    return res.status(409).json({
      errorCode: "SCHEDULE_MODE_BID",
      message:
        "This workspace builds its schedule by bid, so auto-fill is off. Fill open spots one at a time or post them as overtime, or switch to week by week in Facility Preferences.",
    });
  } catch (err) {
    return next(err);
  }
};

module.exports = { requireBidding, biddingEnabled, requireWeeklyMode };
