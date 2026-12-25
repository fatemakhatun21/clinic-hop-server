import { db } from "../config/db.js";

const departments = db.collection("departments");
const normalize = text => text.trim().toLowerCase().replace(/[\s_-]+/gu, " ");
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function names(entry) {
  return [entry.slug, entry.name, ...(entry.aliases ?? [])].map(normalize);
}

export function catalog(session) {
  return departments.find({}, { session, projection: { slug: 1, name: 1, aliases: 1, active: 1 } }).toArray();
}

export function matchesName(entry, label) {
  return names(entry).includes(normalize(label));
}

// Old free-text profiles remain valid unless they match a disabled category.
// Explicit IDs are authoritative, including when a category no longer exists.
export async function resolveDepartment(details, session, { booking = false } = {}) {
  const entries = await catalog(session);
  const legacy = entries.find(entry => matchesName(entry, details.specialization ?? ""));
  const entry = details.departmentSlug ? entries.find(item => item.slug === details.departmentSlug) : legacy;
  if (details.departmentSlug && !entry) return false;
  if (!entry) return null;
  if (!entry.active || (!booking && legacy && legacy.slug !== entry.slug)) return false;
  if (booking) {
    // Conflict with a concurrent deactivation and retry against its new state.
    const lock = await departments.updateOne({ _id: entry._id, active: true },
      { $inc: { bookingVersion: 1 } }, { session });
    if (!lock.matchedCount) return false;
  }
  return entry.slug;
}

function legacyPattern(entry) {
  const labels = names(entry).map(name => name.split(" ").map(escape).join("[\\s_-]+"));
  return new RegExp("^\\s*(?:" + labels.join("|") + ")\\s*$", "i");
}

function linked(entries) {
  return { $or: [
    { "approved.departmentSlug": { $in: entries.map(entry => entry.slug) } },
    { "approved.departmentSlug": { $exists: false }, "approved.specialization": { $in: entries.map(legacyPattern) } },
  ] };
}

export async function directoryMatch(match, slug, specialty) {
  const entries = await catalog();
  const active = entries.filter(entry => entry.active);
  const clauses = [];
  if (slug) {
    const selected = active.filter(entry => entry.slug === slug);
    if (!selected.length) return null;
    clauses.push(linked(selected));
  } else {
    clauses.push({ $or: [
      { "approved.departmentSlug": { $in: active.map(entry => entry.slug) } },
      { "approved.departmentSlug": { $exists: false }, "approved.specialization": {
        $nin: entries.filter(entry => !entry.active).map(legacyPattern),
      } },
    ] });
  }
  if (specialty) {
    const search = normalize(specialty);
    const related = active.filter(entry => names(entry).some(name => name.includes(search)));
    clauses.push({ $or: [{ "approved.specialization": new RegExp(escape(specialty.trim()), "i") }, linked(related)] });
  }
  return { ...match, $and: clauses };
}
