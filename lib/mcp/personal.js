import { createHash, randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/mongodb";

// One immutable owner per pair of records. The stable database key lets a retry
// finish provisioning after either write. Public URLs use random slugs in a
// namespace the team slug generator cannot issue (it strips underscores).
async function personalWorkspace(email, create) {
  const ownerEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!ownerEmail) {
    if (create) throw new Error("Sign in to use your personal workspace.");
    return null;
  }
  const key = "personal:" + createHash("sha256").update(ownerEmail).digest("hex");
  const db = await getDatabase();
  const createdAt = new Date();
  const owner = { email: ownerEmail, role: "owner", status: "active", notificationPreference: "off", joinedAt: createdAt };

  async function load(collection, fields) {
    const records = db.collection(collection);
    const identity = { _id: key, isPersonal: true, ownerEmail };
    if (create) {
      try {
        await records.updateOne({ _id: key }, { $setOnInsert: {
          ...identity, ...fields, ownerName: "You", createdAt, members: [owner]
        } }, { upsert: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    const row = await records.findOne(identity);
    if (create && !row) throw new Error("Personal workspace unavailable.");
    return row;
  }

  const org = await load("organizations", { slug: "private_" + randomUUID(), name: "Only you" });
  if (!org) return null;
  const board = await load("workspaces", {
    slug: "personal_" + randomUUID(), name: "Personal board",
    description: "Your private updates and tasks from ChatGPT.",
    organizationSlug: org.slug, organizationName: org.name
  });
  if (!board) return null;
  if (board.organizationSlug !== org.slug) throw new Error("Personal workspace unavailable.");
  return {
    slug: board.slug, name: board.name, description: board.description,
    organizationSlug: org.slug, organizationName: org.name,
    isPersonal: true, role: "owner", canReadKnowledge: true
  };
}

export const findPersonalWorkspace = email => personalWorkspace(email, false);
export const getPersonalWorkspace = email => personalWorkspace(email, true);
