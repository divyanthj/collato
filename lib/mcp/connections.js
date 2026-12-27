import { ObjectId } from "mongodb";

// Never send client IDs, token hashes or OAuth state into the browser.
const account = user => ({ userId: new ObjectId(user.id), email: user.email, stage: "active", expiresAt: { $gt: new Date() } });

export async function listAssistants(db, user) {
  const grants = await db.collection("mcp_oauth_grants").find(account(user), {
    projection: { assistant: 1, scopes: 1, expiresAt: 1 }
  }).sort({ expiresAt: -1 }).limit(50).toArray();
  return grants.map(grant => ({
    id: grant._id, name: grant.assistant || "ChatGPT", scopes: grant.scopes, expiresAt: grant.expiresAt.toISOString()
  }));
}

export async function disconnectAssistant(db, user, id) {
  if (typeof id !== "string" || !/^[\w-]{43}$/.test(id)) return false;
  const result = await db.collection("mcp_oauth_grants").updateOne(
    { ...account(user), _id: id }, { $set: { stage: "revoked", expiresAt: new Date() } }
  );
  return Boolean(result.matchedCount);
}
