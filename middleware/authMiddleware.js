const jwt = require("jsonwebtoken");
const User = require("../models/userModel");
const { accessTo } = require("../utils/groupAccess");
const { getEffectivePermissions } = require("../config/authorization");

module.exports = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || req.cookies.jwt;

    if (!authHeader)
      return res.status(401).json({ message: "Not authenticated" });

    const token = authHeader.startsWith("Bearer ")
      ? authHeader.split(" ")[1]
      : authHeader;

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // HQ sessions are for WiserShifts' own team and never open a workspace.
    if (decoded.typ === "hq") return res.status(401).json({ message: "Invalid authentication" });

    // Attach user + tenant to request
    req.user = await User.findById(decoded.id);
    req.tenantId = decoded.tenantId;

    // Only active workspace accounts hold sessions (staff use their link).
    if (!req.user || !req.user.loginEnabled || req.user.status === "archived")
      return res.status(401).json({ message: "Invalid authentication" });

    // Roles in the building this session is open on: the account's own roles
    // in its home building, plus what a group role gives in any building of
    // the group (see config/groups.js). Not saved: this is per request.
    const access = await accessTo(req.user, req.tenantId);
    if (!access) return res.status(401).json({ message: "Invalid authentication" });
    req.user.roles = access.roles;
    req.user.permissions = getEffectivePermissions(req.user);
    req.groupMember = access.member;

    next();
  } catch (err) {
    console.error("Auth error:", err);
    res.status(401).json({ message: "Invalid or expired token" });
  }
};
