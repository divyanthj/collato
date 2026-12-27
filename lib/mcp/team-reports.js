import { ObjectId } from "mongodb";
import { getCheckoutRequirementForUser } from "@/lib/billing";
import { normalizeDateOnly } from "@/lib/evidence-utils";

const ORGANIZATIONS = 15;
const WORKSPACES = 20;
const SOURCE_LIMIT = 200;
const DAY = 86400000;
const teamSlug = value => typeof value === "string" && /^[a-z0-9-]{1,160}$/.test(value);
const label = (value, length = 100) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ").slice(0, length) : "";
const date = value => value != null && Number.isFinite(+new Date(value)) ? new Date(value).toISOString().slice(0, 10) : null;
const teamOnly = { isPersonal: { $ne: true } };
const visible = { aiPrivate: { $ne: true }, ...teamOnly };
const teamUpdate = {
  ...visible, mcpRevision: { $exists: false },
  $and: [{ inputMethod: { $ne: "chatgpt" } }, { inputMethod: { $ne: "personal" } }]
};

function reject(status = 403, publicMessage = "This team report is unavailable.") {
  throw Object.assign(new Error(publicMessage), { status, publicMessage });
}

function periodFor({ since, before = date(Date.now() + DAY) }) {
  if (since === undefined && normalizeDateOnly(before)) since = date(+new Date(before) - 7 * DAY);
  if (![since, before].every(day => normalizeDateOnly(day) && !day.startsWith("0000")) || since >= before) {
    reject(400, "Use valid YYYY-MM-DD dates with since before the exclusive end date.");
  }
  return { since, before };
}

// The legacy report routes are restricted to the organization owner. A
// workspace admin, contributor or former workspace owner cannot run reports.
// Resolve exact slugs on every read, never a display name or a cached grant.
async function reportTargets(db, email, organizationSlug, workspaceSlug) {
  const ownerEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!ownerEmail) reject();
  const candidates = await db.collection("organizations").find({
    ...teamOnly, ownerEmail, ...(organizationSlug && { slug: organizationSlug })
  }, { projection: { ownerEmail: 1, slug: 1, name: 1 } }).sort({ slug: 1 }).limit(ORGANIZATIONS + 1).toArray();
  const targets = await Promise.all(candidates.slice(0, ORGANIZATIONS).map(async organization => {
    if (!teamSlug(organization.slug)) return null;
    const billing = await getCheckoutRequirementForUser({ userEmail: ownerEmail, organization, readOnly: true });
    if (billing.requiresCheckout) return null;
    const rows = await db.collection("workspaces").find({
      ...teamOnly, organizationSlug: organization.slug, ...(workspaceSlug && { slug: workspaceSlug })
    }, { projection: { slug: 1, name: 1 } }).sort({ slug: 1 }).limit(WORKSPACES + 1).toArray();
    const workspaces = rows.slice(0, WORKSPACES).filter(item => teamSlug(item.slug))
      .map(item => ({ slug: item.slug, name: label(item.name) }));
    return workspaces.length ? {
      slug: organization.slug, name: label(organization.name), workspaces, hasMore: rows.length > WORKSPACES
    } : null;
  }));
  return { organizations: targets.filter(Boolean), hasMore: candidates.length > ORGANIZATIONS };
}

export function listReportTargets(db, email) {
  return reportTargets(db, email);
}

// Check all observed source formats. A missing or out-of-workspace source is
// inaccessible, even if the card itself is currently visible on the board.
function taskReferences(task) {
  const refs = [];
  const add = (key, value) => {
    if (value !== undefined && value !== null && value !== "") refs.push([key, String(value)]);
  };
  add("update", task.sourceUpdateId);
  add("update", task.automationLastUpdateId);
  add("file", task.sourceFileId);
  add("capture", task.automationLastCaptureId);
  for (const [key, values] of [["update", task.sourceUpdateIds], ["file", task.sourceFileIds], ["capture", task.sourceCaptureIds]]) {
    if (values && !Array.isArray(values)) return null;
    for (const value of values || []) add(key, value);
  }
  if (task.sourceReferences && !Array.isArray(task.sourceReferences)) return null;
  for (const ref of task.sourceReferences || []) {
    if (!["file", "update"].includes(ref?.sourceType) || !ref.sourceId) return null;
    add(ref.sourceType, ref.sourceId);
  }
  if (refs.length > 128 || refs.some(([key, id]) => key === "capture" ? !/^[a-f0-9]{64}$/.test(id) : !ObjectId.isValid(id))) return null;
  return refs;
}

async function readableTasks(db, scope, tasks) {
  const referenced = tasks.map(task => ({ task, refs: taskReferences(task) })).filter(item => item.refs);
  const ids = { update: new Set(), file: new Set(), capture: new Set() };
  for (const { refs } of referenced) for (const [key, id] of refs) ids[key].add(id);
  const matchIds = set => ({ $in: [...set].map(id => new ObjectId(id)) });
  const [updates, files] = await Promise.all([
    ids.update.size || ids.capture.size ? db.collection("workspace_updates").find({
      ...scope, ...teamUpdate, $or: [{ _id: matchIds(ids.update) }, { captureId: { $in: [...ids.capture] } }]
    }, { projection: { captureId: 1 } }).toArray() : [],
    ids.file.size ? db.collection("workspace_files").find({
      ...scope, ...visible, _id: matchIds(ids.file)
    }, { projection: { captureId: 1 } }).toArray() : []
  ]);
  // Photo-based tasks point to the update and capture, even when there is no
  // direct file ID. Respect privacy changes on those attached images too.
  const captures = [...updates, ...files].map(row => row.captureId).filter(Boolean);
  const privateImages = captures.length ? await db.collection("workspace_files").find({
    ...scope, captureId: { $in: captures }, aiPrivate: true
  }, { projection: { captureId: 1 } }).toArray() : [];
  const blocked = new Set(privateImages.map(row => row.captureId));
  const allowed = new Set(files.filter(row => !blocked.has(row.captureId)).map(row => "file:" + row._id));
  for (const row of updates) {
    if (blocked.has(row.captureId)) continue;
    allowed.add("update:" + row._id);
    if (row.captureId) allowed.add("capture:" + row.captureId);
  }
  return referenced.filter(({ refs }) => refs.every(([key, id]) => allowed.has(key + ":" + id))).map(item => item.task);
}

const emptyCounts = () => ({ updates: 0, open: 0, inProgress: 0, done: 0, overdue: 0, completedInPeriod: 0 });

async function workspaceReport(db, organizationSlug, workspace, { since, before }, today, origin, sample) {
  const scope = { organizationSlug, workspaceSlug: workspace.slug };
  const [notes, cards] = await Promise.all([
    db.collection("workspace_updates").find({
      ...scope, ...teamUpdate, createdAt: { $gte: new Date(since), $lt: new Date(before) }
    }, { projection: { body: 1, createdAt: 1, reviewState: 1 } })
      .sort({ createdAt: -1, _id: -1 }).limit(SOURCE_LIMIT + 1).toArray(),
    db.collection("workspace_tasks").find({ ...scope, ...visible, mcpProject: { $exists: false } }, {
      projection: { title: 1, status: 1, dueDate: 1, completedAt: 1, sourceUpdateId: 1, sourceUpdateIds: 1,
        sourceFileId: 1, sourceFileIds: 1, sourceReferences: 1, sourceCaptureIds: 1, automationLastCaptureId: 1, automationLastUpdateId: 1 }
    }).sort({ updatedAt: -1, createdAt: -1, _id: -1 }).limit(SOURCE_LIMIT + 1).toArray()
  ]);
  const tasks = await readableTasks(db, scope, cards.slice(0, SOURCE_LIMIT));
  const base = origin + "/dashboard/" + workspace.slug;
  const counts = { ...emptyCounts(), updates: Math.min(notes.length, SOURCE_LIMIT) };
  const highlights = notes.slice(0, sample).map(row => ({
    ref: "update:" + row._id, href: base + "/knowledge#evidence-update-" + row._id, date: date(row.createdAt),
    excerpt: label(row.body, 240), needsReview: row.reviewState === "needs_review"
  }));
  const nextTasks = [], completed = [];
  for (const task of tasks) {
    const link = { ref: "task:" + task._id, title: label(task.title, 160), href: base + "/tasks" };
    if (task.status === "done") {
      counts.done++;
      const completedOn = date(task.completedAt);
      if (completedOn && completedOn >= since && completedOn < before) {
        counts.completedInPeriod++;
        completed.push({ ...link, completedOn });
      }
    } else {
      const status = task.status === "in_progress" ? "in_progress" : "open";
      counts[status === "in_progress" ? "inProgress" : "open"]++;
      const dueDate = date(task.dueDate);
      const overdue = Boolean(dueDate && dueDate < today);
      if (overdue) counts.overdue++;
      nextTasks.push({ ...link, status, dueDate, overdue });
    }
  }
  nextTasks.sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999"));
  completed.sort((a, b) => b.completedOn.localeCompare(a.completedOn));
  return { ...workspace, counts, highlights, nextTasks: nextTasks.slice(0, sample), completed: completed.slice(0, sample),
    hasMore: notes.length > SOURCE_LIMIT || cards.length > SOURCE_LIMIT };
}

export async function getTeamReport(db, email, { organizationSlug, workspaceSlug, since, before } = {}, origin = "") {
  if (!teamSlug(organizationSlug) || (workspaceSlug !== undefined && !teamSlug(workspaceSlug))) reject();
  const asOf = new Date().toISOString();
  const period = periodFor({ since, before });
  const { organizations } = await reportTargets(db, email, organizationSlug, workspaceSlug);
  const [organization] = organizations;
  if (!organization) reject();
  const workspaces = [];
  const sample = workspaceSlug ? 10 : 2;
  for (let i = 0; i < organization.workspaces.length; i += 4) {
    workspaces.push(...await Promise.all(organization.workspaces.slice(i, i + 4)
      .map(workspace => workspaceReport(db, organizationSlug, workspace, period, asOf.slice(0, 10), origin, sample))));
  }
  const totals = emptyCounts();
  for (const { counts } of workspaces) for (const key of Object.keys(totals)) totals[key] += counts[key];
  const hasMore = organization.hasMore || workspaces.some(row => row.hasMore);
  return {
    organization: { name: organization.name, slug: organization.slug }, period, asOf, totals, workspaces, hasMore,
    coverage: "Dates use UTC with the end excluded. Updates and completions are for the period. Task status and overdue counts are current. " +
      "Each workspace shows up to " + sample + " recent updates, pending tasks and completions per category." +
      (hasMore ? " Partial totals. Limited to " + WORKSPACES + " workspaces and " + SOURCE_LIMIT + " updates and cards each." : "")
  };
}
