/**
 * Indexes left over from the old schema that the models no longer declare.
 *
 * The old schema made a workspace's contact email unique. A group's
 * communities all share the owner's email, so that index makes adding a
 * community fail with E11000. Duplicate signups are still blocked by the
 * users collection (login emails are unique there), so it's safe to drop.
 *
 * Runs on startup; does nothing once the index is gone.
 */
const Tenant = require("../models/tenantModel");

async function dropLegacyIndexes() {
  try {
    const indexes = await Tenant.collection.indexes();
    const legacy = indexes.find((i) => i.name === "email_1" && i.unique);
    if (!legacy) return false;
    await Tenant.collection.dropIndex("email_1");
    console.log("Dropped old unique index tenants.email_1 (communities in a group share an email)");
    return true;
  } catch (err) {
    // No collection yet (fresh database) or no permission: log and carry on.
    if (err?.codeName !== "NamespaceNotFound") console.error("Legacy index check failed:", err?.message || err);
    return false;
  }
}

module.exports = { dropLegacyIndexes };
