import { ObjectId } from "mongodb";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import assert from "node:assert/strict";

export const read = path => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const equal = (a, b) => a instanceof Date || b instanceof Date ? +new Date(a) === +new Date(b) : a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a === b;
const pathValue = (doc, key) => key.split(".").reduce((item, part) => item?.[part], doc);
const clone = value => value instanceof Date ? new Date(value) : value instanceof ObjectId ? new ObjectId(value) : Array.isArray(value) ? value.map(clone) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) : value;
function matches(row, query = {}) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some(option => matches(row, option));
    if (key === "$and") return expected.every(option => matches(row, option));
    const actual = pathValue(row, key);
    if (expected === null) return actual === undefined || actual === null;
    if (expected && typeof expected === "object" && !(expected instanceof ObjectId) && !(expected instanceof Date)) return Object.entries(expected).every(([op, value]) => ({
      $in: () => value.some(item => equal(item, actual) || (Array.isArray(actual) && actual.some(entry => equal(entry, item)))),
      $ne: () => Array.isArray(actual) ? !actual.some(item => equal(item, value)) : !equal(actual, value), $lt: () => actual < value, $lte: () => actual <= value, $gt: () => actual > value, $gte: () => actual >= value,
      $exists: () => (actual !== undefined) === value
    }[op]?.() ?? equal(actual?.[op], value)));
    return equal(actual, expected);
  });
}
function assign(row, key, value) {
  const parts = key.split("."); let item = row;
  for (const part of parts.slice(0, -1)) item = item[part] ||= {};
  item[parts.at(-1)] = clone(value);
}
function update(row, operation, inserted) {
  for (const [key, value] of Object.entries(inserted ? operation.$setOnInsert || {} : {})) assign(row, key, value);
  for (const [key, value] of Object.entries(operation.$set || {})) assign(row, key, value);
  for (const [key, value] of Object.entries(operation.$inc || {})) assign(row, key, (pathValue(row, key) || 0) + value);
  for (const [key, value] of Object.entries(operation.$addToSet || {})) { const items = pathValue(row, key) || []; for (const entry of value?.$each || [value]) if (!items.some(item => equal(item, entry))) items.push(clone(entry)); assign(row, key, items); }
  for (const key of Object.keys(operation.$unset || {})) { const parts = key.split("."); const parent = parts.slice(0, -1).reduce((item, part) => item?.[part], row); if (parent) delete parent[parts.at(-1)]; }
}
export function memoryDatabase(initial = {}) {
  const tables = new Map(Object.entries(initial).map(([key, rows]) => [key, clone(rows)]));
  const rowsFor = name => { if (!tables.has(name)) tables.set(name, []); return tables.get(name); };
  const db = { collection(name) {
    const rows = rowsFor(name);
    const upsert = (query, operation, options) => {
      let row = rows.find(item => matches(item, query)); let inserted = false;
      if (!row && options?.upsert) {
        const id = query._id || new ObjectId();
        if (rows.some(item => equal(item._id, id))) throw Object.assign(new Error("duplicate"), { code: 11000 });
        row = { _id: id }; inserted = true; rows.push(row);
      }
      if (row) update(row, operation, inserted);
      return { row, inserted };
    };
    return {
      findOne: async query => clone(rows.find(row => matches(row, query)) || null),
      find(query = {}) { let sort = {}, limit = Infinity; return { sort(value) { sort = value; return this; }, limit(value) { limit = value; return this; }, async toArray() { return clone(rows.filter(row => matches(row, query)).sort((a, b) => { for (const [key, direction] of Object.entries(sort)) { if (pathValue(a, key) < pathValue(b, key)) return -direction; if (pathValue(a, key) > pathValue(b, key)) return direction; } return 0; }).slice(0, limit)); } }; },
      updateOne: async (query, operation, options) => { const { row, inserted } = upsert(query, operation, options); return { matchedCount: row ? 1 : 0, modifiedCount: row ? 1 : 0, upsertedId: inserted ? row._id : null }; },
      updateMany: async (query, operation) => { const found = rows.filter(row => matches(row, query)); found.forEach(row => update(row, operation, false)); return { matchedCount: found.length }; },
      findOneAndUpdate: async (query, operation, options) => clone(upsert(query, operation, options).row || null),
      insertOne: async doc => { if (rows.some(row => equal(row._id, doc._id))) throw Object.assign(new Error("duplicate"), { code: 11000 }); rows.push(clone(doc)); return { insertedId: doc._id }; }
    };
  } };
  return { db, tables, rowsFor };
}

export async function loadModule(path, mocks, globals = {}) {
  const context = vm.createContext({ console: { error() {} }, Date, Buffer, ObjectId, Response, URL, File, setInterval, clearInterval, ...globals });
  const module = new vm.SourceTextModule(await read(path), { context });
  await module.link(specifier => {
    assert.ok(mocks[specifier], `Missing dependency ${specifier}`);
    const mock = mocks[specifier];
    return new vm.SyntheticModule(Object.keys(mock), function () { for (const [key, value] of Object.entries(mock)) this.setExport(key, value); }, { context });
  });
  await module.evaluate(); return module.namespace;
}
