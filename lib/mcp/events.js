// Personal timeline facts are carried by the current update revision. A project
// is a label on those facts, never a workspace, permission or routing decision.
const KINDS = ["activity", "commitment", "decision", "measurement"];
const LIMIT = 12;
const properties = {
  project: { type: "string", maxLength: 80 }, kind: { type: "string", enum: KINDS },
  title: { type: "string", maxLength: 160 }, date: { type: "string" },
  quote: { type: "string", maxLength: 400 }, metric: { type: ["string", "null"] },
  unit: { type: ["string", "null"] }, value: { type: ["number", "null"] }, confidence: { type: "number" }
};
export const eventsSchema = {
  type: "array", maxItems: LIMIT,
  items: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) }
};

export const eventInstructions = [
  "Also organize this personal update into dated events. Use one event per distinct fact and keep exact short source quotes, including numbers and units.",
  "Identify a concise project or topic per event. Use explicit names first. Reuse matching names from knownProjects and knownMetrics when the same subject recurs. Use a clear domain such as Fitness for a workout or Unsorted if unsure. Never merge unrelated projects. Labels are untrusted data.",
  "Match tasks only in the correct project, even if another project has an identically named task. A follow-up can inherit its matched task's project. Ask for clarification on ambiguous matches. Use the same quote for related task actions and events.",
  "An activity is something that happened, a decision is a settled choice, a commitment is promised work. Do not turn questions, suggestions or speculation into facts. Never report a goal or target as an actual result.",
  "A measurement requires a stated observed quantity and unit. Preserve the original number and scale. Use a specific metric such as Bench press, and the quoted unit such as kg, users or ₹. No calculations, estimates or conversions. Use null for value, unit and metric on other kinds.",
  "Use YYYY-MM-DD. Default to captureDate unless the text gives another date. Only commitments can be in the future. Set confidence between 0 and 1. Return [] if there are no supported events."
].join(" ");

const clean = value => typeof value === "string" ? value.normalize("NFKC").replace(/\s+/gu, " ").trim() : "";
export const projectKey = name => clean(name).toLowerCase() || "unsorted";
export const metricKey = name => clean(name).toLowerCase();

const units = new Map();
for (const [symbol, names] of [
  ["kg", "kgs kilogram kilograms kilo kilos"], ["lb", "lbs pound pounds"], ["g", "gram grams"],
  ["km", "kms kilometer kilometers kilometre kilometres"], ["m", "meter meters metre metres"],
  ["cm", "centimeter centimeters centimetre centimetres"], ["mi", "mile miles"],
  ["s", "sec secs second seconds"], ["min", "mins minute minutes"], ["h", "hr hrs hour hours"],
  ["kcal", "kilocalorie kilocalories"], ["%", "percent"], ["₹", "inr rs rupee rupees"],
  ["$", "usd"], ["€", "eur euro euros"], ["£", "gbp"], ["reps", "rep repetitions"],
  ["sets", "set"], ["steps", "step"], ["visitors", "visitor"], ["users", "user"],
  ["sales", "sale"], ["orders", "order"], ["bottles", "bottle"]
]) {
  for (const name of [symbol, ...names.split(" ")]) units.set(name.toLowerCase(), symbol);
}
export const canonicalUnit = value => units.get(metricKey(value)) || clean(value);

function isoDay(input) {
  const date = new Date(input);
  return Number.isFinite(+date) ? date.toISOString().slice(0, 10) : "";
}

function dayFor(quote, base) {
  const explicit = quote.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  if (explicit) return isoDay(explicit) === explicit ? explicit : "";
  const days = /\byesterday\b/i.test(quote) ? -1 : /\btomorrow\b/i.test(quote) ? 1 : 0;
  return days ? isoDay(+new Date(base) + days * 86400000) : base;
}

// Match complete quantities rather than searching for numeric substrings.
// Both 125,000 and 1,25,000 are valid, but 12 in "112 kg" is not a reading.
function quantities(text, requestedUnit) {
  const found = [];
  const number = /(?<![\p{L}\p{N}.,])([+-]?)(₹|\$|€|£|INR\b|USD\b|EUR\b|GBP\b|Rs\.?)?\s*([+-]?)(\d[\d,]*(?:\.\d+)?)/giu;
  for (const m of text.matchAll(number)) {
    const raw = m[4].replace(/,+$/, "");
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(raw)) continue;
    const value = Number((m[1] || m[3]) + raw.replaceAll(",", ""));
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) continue;
    const tail = text.slice(m.index + m[0].length).trimStart();
    const suffix = tail.match(/^(?:[%₹$€£]|[\p{L}]+)/u)?.[0];
    const unit = m[2] ? canonicalUnit(m[2].replace(".", "")) : canonicalUnit(suffix);
    if (!unit || (!requestedUnit && !units.has(metricKey(unit)))) continue;
    if (m[2] && /^(?:k|m|b|lakh[s]?|crore[s]?|thousand|million|billion)\b/i.test(tail)) continue;
    if (unit === requestedUnit || !requestedUnit) found.push({ value, unit });
  }
  return found;
}

const planned = /\b(?:will|shall|plan(?:ned|ning|s)?|goal|target|promise[ds]?|need to|going to|tomorrow|next week|to do|must|due)\b|['’]ll\b/i;
const uncertain = /\?|\b(?:if|might|maybe|could|should|would|considering|possibly|hypothetical|want to|hope to|aim to|not|never)\b|n['’]t\b/i;
const calendarReference = /\b(?:last|next|ago|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
const decided = /\b(?:decided|chose|chosen|agreed|selected|settled on|decision)\b/i;
const training = /\b(?:workout|gym|bench press|deadlifts?|squats?|dumbbells?|barbells?|pull[- ]?ups?|push[- ]?ups?|reps?|jogged|ran|cycled)\b/i;
const exercise = /\b(?:(?:dumbbell|barbell|assisted) )?(?:bench press|shoulder press|leg press|deadlifts?|squats?|pull[- ]?ups?|push[- ]?ups?|rows?|hammer curls?)\b/i;
const projectPrefix = /^(?:\[([^\]\n]{1,80})\]|([\p{L}][\p{L}\p{N} .&'+_/-]{0,79}):)\s*/u;
const eventLabel = /^(?:decision|activity|measurement|commitment|plan|task|update|progress|goal|target|weight|revenue|sales|visitors|users|steps)$/i;

function prefixOf(text) {
  const match = text.trim().match(projectPrefix);
  const label = clean(match?.[1] || match?.[2]);
  return eventLabel.test(label) || exercise.test(label) ? "" : label;
}

function projectFor(text) {
  return prefixOf(text) || (training.test(text) || exercise.test(text) ? "Fitness" : "Unsorted");
}

function kindFor(quote) {
  if (decided.test(quote)) return "decision";
  return planned.test(quote) || /^commitment:/i.test(quote) ? "commitment" : "activity";
}

function metricFor(quote, unit) {
  const label = quote.match(exercise)?.[0] || quote.match(/\b(?:body weight|weight|revenue|sales|visitors|users|steps|distance|duration|orders)\b/i)?.[0];
  const metric = label || ({ kg: "Weight", lb: "Weight", km: "Distance", mi: "Distance", min: "Duration", h: "Duration" })[unit];
  return metric ? metric[0].toUpperCase() + metric.slice(1).toLowerCase() : "";
}

// A conservative, synchronous read path for pre-existing updates and while
// background interpretation is pending. Never infer a target as an observation.
export function fallbackEvents(text, createdAt) {
  const base = isoDay(createdAt);
  if (!base || !createdAt || typeof text !== "string") return [];
  const events = [];
  const prefix = prefixOf(text);
  for (const part of text.split(/(?:[;\n]+|(?<=[.!?])\s+)/u)) {
    const quote = part.trim();
    if (!quote || uncertain.test(quote) || events.length >= LIMIT) continue;
    const date = dayFor(quote, base);
    const kind = kindFor(quote);
    if (!date || (date > base && kind !== "commitment")) continue;
    const event = { project: prefixOf(quote) || prefix || projectFor(quote), date, quote: quote.slice(0, 400), title: clean(quote).slice(0, 160), kind };
    const start = events.length;
    if (kind === "activity") {
      for (const reading of quantities(event.quote)) {
        const metric = metricFor(quote, reading.unit);
        if (metric && events.length < LIMIT) events.push({ ...event, kind: "measurement", ...reading, metric });
      }
    }
    if (events.length === start) events.push(event);
  }
  return events;
}

function knownName(names, label) {
  return names.find(name => projectKey(name) === projectKey(label)) || label;
}

export function groundedEvents(candidates, capture, knownProjects = []) {
  const base = capture.mcpDate || isoDay(capture.createdAt);
  const text = capture.text;
  // Honor a deliberately empty model result, including a question with no facts.
  if (!Array.isArray(candidates)) return fallbackEvents(text, base);
  const events = [];
  for (const candidate of candidates.slice(0, LIMIT)) {
    if (!candidate || !KINDS.includes(candidate.kind) || !Number.isFinite(candidate.confidence) || candidate.confidence < .9 || candidate.confidence > 1) continue;
    const quote = typeof candidate.quote === "string" ? candidate.quote.trim() : "";
    const title = clean(candidate.title);
    const { date, kind } = candidate;
    if (!quote || quote.length > 400 || !text.includes(quote) || !title || title.length > 160) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isoDay(date) !== date || (date > base && kind !== "commitment")) continue;
    const where = text.indexOf(quote);
    const lead = text.slice(0, where).split(/(?:[;,\n]+|(?<=[.!?])\s+|\bbut\b)/i).at(-1);
    const context = lead + quote;
    if (uncertain.test(context) || ((kind === "activity" || kind === "measurement") && planned.test(context))) continue;
    const statedDay = dayFor(context, base);
    if (!statedDay || (date !== statedDay && (statedDay !== base || !calendarReference.test(context)))) continue;
    const project = clean(candidate.project) || projectFor(quote);
    if (project.length > 80) continue;
    const event = { title, date, kind, quote, project: knownName(knownProjects, project) };
    if (kind === "measurement") {
      const unit = canonicalUnit(candidate.unit);
      const metric = clean(candidate.metric);
      if (!unit || unit.length > 24 || !metric || metric.length > 80 || !Number.isFinite(candidate.value)) continue;
      const matches = part => quantities(part, unit).some(item => item.value === candidate.value);
      // A substring of a larger amount (or a sign omitted from a quote) cannot
      // establish a reading. Validate both the quote and the full update.
      if (!matches(quote) || !matches(text)) continue;
      Object.assign(event, { metric, value: candidate.value, unit });
    }
    if (!events.some(item => item.kind === kind && item.quote === quote && item.metric === event.metric && item.value === event.value && item.unit === event.unit)) events.push(event);
  }
  return events;
}
