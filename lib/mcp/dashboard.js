import { fallbackEvents, metricKey, projectKey } from "@/lib/mcp/events";

const SOURCE_LIMIT = 800;
const EVENT_LIMIT = 200;
const kinds = new Set(["decision", "activity", "measurement", "commitment"]);
const label = (value, max) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ").slice(0, max) : "";
const civilDate = value => typeof value === "string" && !value.startsWith("0000") && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const processed = update => Number.isSafeInteger(update.mcpRevision) && update.mcpRevision > 0 &&
  update.mcpEventsRevision === update.mcpRevision && Array.isArray(update.mcpEvents);

function reject(status, publicMessage) {
  throw Object.assign(new Error(publicMessage), { status, publicMessage });
}

// Rebuild from the current source while a correction is being interpreted.
// An intentionally empty result from the current planner is authoritative.
export function eventsForUpdate(update) {
  if (!update || update.aiPrivate || (update.inputMethod && !["chatgpt", "personal"].includes(update.inputMethod))) return [];
  const source = processed(update) ? update.mcpEvents : fallbackEvents(update.body, update.mcpDate || update.createdAt);
  const updateId = String(update._id ?? update.id);
  const seen = new Set();
  const events = [];
  for (const [index, item] of source.slice(0, 12).entries()) {
    if (!kinds.has(item?.kind) || !civilDate(item.date)) continue;
    const project = label(item.project, 80) || "Unsorted";
    const title = label(item.title, 160);
    const quote = typeof item.quote === "string" ? item.quote.trim().slice(0, 200) : "";
    if (!title || !quote) continue;
    const event = { id: updateId + ":" + (update.mcpRevision || 0) + ":" + index, updateId,
      project, kind: item.kind, title, date: item.date, quote, source: label(update.mcpSource, 80) || "ChatGPT" };
    if (event.kind === "measurement") {
      const metric = label(item.metric, 80);
      const unit = label(item.unit, 24);
      if (!metric || !unit || !Number.isFinite(item.value)) continue;
      Object.assign(event, { metric, value: item.value, unit });
    }
    // Repeated activities on different updates are independent observations.
    const signature = JSON.stringify([projectKey(project), item.kind, item.date, title, quote, event.metric, event.value, event.unit]);
    if (seen.has(signature)) continue;
    seen.add(signature);
    events.push(event);
  }
  return events;
}

async function requirePersonalBoard(db, slug, ownerEmail) {
  if (ownerEmail && typeof slug === "string" && slug) {
    const identity = { ownerEmail, isPersonal: true };
    const board = await db.collection("workspaces").findOne({ ...identity, slug }, { projection: { organizationSlug: 1 } });
    if (board?.organizationSlug && await db.collection("organizations").findOne(
      { ...identity, slug: board.organizationSlug }, { projection: { _id: 1 } }
    )) return;
  }
  reject(403, "This personal board is unavailable.");
}

async function pendingSources(db, workspaceSlug, email, candidates) {
  // Old captures with completed jobs have no event stamp. Only work still
  // waiting on the durable outbox or worker should display as processing.
  const queued = candidates.filter(item => !item.mcpPending && item.captureId).map(item => item.captureId);
  const waiting = candidates.filter(item => item.mcpPending).length;
  if (!queued.length) return waiting;
  const jobs = await db.collection("automation_jobs").find({
    workspaceSlug, kind: "capture", requestedBy: email, "payload.captureId": { $in: queued },
    state: { $in: ["queued", "running"] }
  }, { projection: { "payload.captureId": 1 } }).limit(queued.length).toArray();
  return waiting + new Set(jobs.map(job => job.payload.captureId)).size;
}

export async function getDashboard(db, workspaceSlug, email, {
  project, metric, kind, since, before, today = new Date().toISOString().slice(0, 10), view = metric ? "trends" : "timeline"
} = {}) {
  if (![today, since, before].every(date => date === undefined || civilDate(date)) || (since && before && since >= before)) {
    reject(400, "Use calendar dates in YYYY-MM-DD format with the start before the end.");
  }
  if (!["calendar", "timeline", "trends"].includes(view) || (kind !== undefined && !kinds.has(kind)) ||
      [project, metric].some(value => value !== undefined && (!label(value, 80) || value.length > 80))) {
    reject(400, "Check the dashboard filters.");
  }
  const result = { events: [], projects: [], view, hasMore: false, pending: 0, today };
  if (workspaceSlug == null) return result;
  const actor = typeof email === "string" ? email.trim().toLowerCase() : "";
  await requirePersonalBoard(db, workspaceSlug, actor);
  // Capture time can differ from the reported day. Filter by the civil date
  // of each individual event after loading the bounded set of latest sources.
  const sources = await db.collection("workspace_updates").find({
    workspaceSlug, createdBy: actor, inputMethod: { $in: ["chatgpt", "personal"] }, aiPrivate: { $ne: true }
  }, { projection: { body: 1, createdAt: 1, captureId: 1, mcpDate: 1, mcpRevision: 1,
    mcpPending: 1, mcpSource: 1, mcpEvents: 1, mcpEventsRevision: 1 } })
    .sort({ createdAt: -1, _id: -1 }).limit(SOURCE_LIMIT + 1).toArray();

  const projectFilter = project && projectKey(project);
  const metricFilter = metric && metricKey(metric);
  const matches = [];
  const unstamped = [];
  for (const source of sources.slice(0, SOURCE_LIMIT)) {
    const start = matches.length;
    for (const event of eventsForUpdate(source)) {
      if ((since && event.date < since) || (before && event.date >= before) || (kind && event.kind !== kind)) continue;
      if (projectFilter && projectFilter !== projectKey(event.project)) continue;
      if (metricFilter && (event.kind !== "measurement" || metricFilter !== metricKey(event.metric))) continue;
      matches.push(event);
    }
    if (!processed(source) && (matches.length > start || !(project || metric || kind || since || before))) unstamped.push(source);
  }
  result.pending = await pendingSources(db, workspaceSlug, actor, unstamped);
  result.hasMore = matches.length > EVENT_LIMIT || sources.length > SOURCE_LIMIT;
  result.events = matches.sort((a, b) => b.date.localeCompare(a.date)).slice(0, EVENT_LIMIT);
  // Build labels and counts only from the rows this caller can see. Never
  // combine measurements across different units or infer conversions.
  const projects = new Map();
  const metrics = new Map();
  for (const event of result.events) {
    const key = projectKey(event.project);
    if (!projects.has(key)) projects.set(key, { name: event.project, count: 0 });
    const group = projects.get(key);
    group.count++;
    event.project = group.name;
    if (event.metric) {
      const key = metricKey(event.metric);
      if (!metrics.has(key)) metrics.set(key, event.metric);
      event.metric = metrics.get(key);
    }
  }
  result.projects = [...projects.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (project) result.project = projects.get(projectFilter)?.name || project.trim();
  if (metric) result.metric = metrics.get(metricFilter) || metric.trim();
  return result;
}
