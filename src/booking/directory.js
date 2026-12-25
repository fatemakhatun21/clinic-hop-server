import { directoryMatch } from "./departments.js";
import { feeRange } from "./fees.js";
import { Router } from "express";
import { ObjectId } from "mongodb";
import { db } from "../config/db.js";
import { eligible, approved, expireReservations } from "./reservations.js";

export const directory = Router();
const profiles = db.collection("operatorProfiles");
const collection = name => db.collection(name).collectionName;
const sorts = {
  relevance: { rating: -1, reviewCount: -1 },
  "rating-desc": { rating: -1, reviewCount: -1 },
  "name-asc": { sortName: 1 },
  "fee-asc": { missingFee: 1, feeMinor: 1 },
  "fee-desc": { missingFee: 1, feeMinor: -1 },
};
const allowed = ["name", "specialty", "department", "city", "minFee", "maxFee", "sort", "page"];
const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function parse(query) {
  if (Object.entries(query).some(([key, value]) => !allowed.includes(key) ||
    typeof value !== "string" || !value.trim() || value.length > 80 || /[\x00-\x1f]/.test(value))) return;
  const { page = "1", sort = "relevance", department, minFee, maxFee } = query;
  if (!/^[1-9]\d{0,5}$/.test(page) || !Object.hasOwn(sorts, sort) ||
      (department && !/^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(department))) return;
  const price = {};
  for (const [key, value] of [["$gte", minFee], ["$lte", maxFee]]) {
    if (value === undefined) continue;
    if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value) || Number(value) > 9999999) return;
    price[key] = Math.round(Number(value) * 100);
  }
  if (price.$gte > price.$lte) return;
  const match = {};
  for (const [key, field] of [["name", "doctorName"], ["city", "location"]]) {
    if (query[key]) match["approved." + field] = new RegExp(literal(query[key].trim()), "i");
  }
  return { page: Number(page), sort, department, match, price };
}

function pipeline(match, price, detail, { countOnly = false, summary = false } = {}) {
  const priced = Object.keys(price).length > 0;
  const stages = [
    { $match: { ...approved, ...match } },
    // Explicit allowlist excludes applications, credentials, account details and review metadata.
    { $project: { departmentSlug: "$approved.departmentSlug", name: "$approved.doctorName", specialty: "$approved.specialization",
      city: "$approved.location", clinic: "$approved.clinic", ...(detail && {
        bio: "$approved.bio", qualifications: "$approved.qualifications", experienceYears: "$approved.experience",
      }) } },
    { $lookup: { from: collection("user"), localField: "_id", foreignField: "_id", as: "account",
      pipeline: [{ $match: eligible }, { $project: { _id: 1, image: 1 } }] } },
    { $match: { "account.0": { $exists: true } } },
  ];
  if (countOnly && !priced) return [...stages, { $count: "total" }];

  stages.push({
    $lookup: { from: collection("slots"), localField: "_id", foreignField: "doctorId", as: "slots", pipeline: [
      { $match: { status: "available", startsAt: { $gt: new Date() }, appointmentId: { $exists: false },
        updatedAt: { $type: "date" }, currency: "BDT", feeMinor: feeRange(price) } },
      { $lookup: { from: collection("appointments"), localField: "doctorId", foreignField: "doctorId", as: "blocked",
        let: { id: "$_id", start: "$startsAt", end: "$endsAt" }, pipeline: [
          { $match: { status: { $ne: "cancelled" }, $expr: { $or: [
            { $eq: ["$slotId", "$$id"] },
            { $and: [{ $lt: ["$startsAt", "$$end"] }, { $or: [
              { $gte: ["$startsAt", "$$start"] }, { $gt: ["$endsAt", "$$start"] },
            ] }] },
          ] } } }, { $limit: 1 }, { $project: { _id: 1 } },
        ] } },
      { $match: { "blocked.0": { $exists: false } } },
      ...(summary ? [
        // One row per consultation mode per eligible doctor, regardless of slot count.
        { $group: { _id: "$mode", startsAt: { $min: "$startsAt" } } },
      ] : [
        { $sort: detail ? { startsAt: 1 } : { feeMinor: 1 } },
        ...(detail ? [] : [{ $limit: 1 }]),
        { $project: { _id: 0, id: "$_id", version: "$updatedAt", startsAt: 1, endsAt: 1, mode: 1, feeMinor: 1, currency: 1 } },
      ]),
    ] },
  });
  if (summary) return [
    ...stages,
    { $unwind: "$slots" },
    { $facet: {
      online: [
        { $match: { "slots._id": "online" } },
        { $sort: { "slots.startsAt": 1, _id: 1 } },
        { $limit: 1 },
        { $project: { _id: 0, doctorId: "$_id", specialty: 1, startsAt: "$slots.startsAt" } },
      ],
      inPerson: [{ $match: { "slots._id": "in_person" } }, { $count: "total" }],
    } },
  ];
  if (priced) stages.push({ $match: { "slots.0": { $exists: true } } });
  if (countOnly) return [...stages, { $count: "total" }];

  return [
    ...stages,
    { $lookup: { from: collection("appointments"), localField: "_id", foreignField: "doctorId", as: "ratings", pipeline: [
      { $match: { status: "completed" } },
      { $lookup: { from: collection("reviews"), localField: "_id", foreignField: "appointmentId", as: "review" } },
      { $unwind: "$review" },
      { $match: { $expr: { $eq: ["$patientId", "$review.patientId"] } } },
      { $group: { _id: null, average: { $avg: "$review.rating" }, count: { $sum: 1 } } },
    ] } },
    // Only publish hosted profile photos, never credentials or arbitrary account URLs.
    { $set: { profileImage: { $let: {
      vars: { image: { $first: "$account.image" } },
      in: { $cond: [
        { $regexMatch: { input: { $cond: [{ $eq: [{ $type: "$$image" }, "string"] }, "$$image", ""] },
          regex: /^https:\/\/i\.ibb\.co\/[\w./-]+$/ } },
        "$$image", null,
      ] },
    } } } },
    { $set: { id: "$_id", verified: true, feeMinor: { $min: "$slots.feeMinor" },
      missingFee: { $eq: [{ $size: "$slots" }, 0] },
      rating: { $ifNull: [{ $first: "$ratings.average" }, null] },
      reviewCount: { $ifNull: [{ $first: "$ratings.count" }, 0] } } },
    { $unset: ["account", "ratings", ...(detail ? [] : ["slots"])] },
  ];
}

directory.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

directory.get("/", async (req, res) => {
  const filters = parse(req.query);
  if (!filters) return res.sendStatus(400);
  const { page, sort, department, price } = filters;
  const match = await directoryMatch(filters.match, department, req.query.specialty);
  if (!match) return res.sendStatus(400);
  await expireReservations();
  const stages = pipeline(match, price, false);
  const [doctors, counts] = await Promise.all([
    profiles.aggregate(stages).addStage({ $set: { sortName: { $toLower: "$name" } } })
      .sort({ ...sorts[sort], _id: 1 }).skip((page - 1) * 12).limit(12).project({ _id: 0, missingFee: 0, sortName: 0 }).toArray(),
    profiles.aggregate(pipeline(match, price, false, { countOnly: true })).toArray(),
  ]);
  res.json({ doctors, total: counts[0]?.total ?? 0, page });
});

directory.get("/availability", async (req, res) => {
  if (Object.keys(req.query).length) return res.sendStatus(400);
  await expireReservations();
  const match = await directoryMatch({});
  const [result] = await profiles.aggregate(pipeline(match, {}, false, { summary: true })).toArray();
  res.json({ online: result.online[0] ?? null, inPersonCount: result.inPerson[0]?.total ?? 0 });
});

directory.get("/:id", async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || Object.keys(req.query).length) return res.sendStatus(400);
  await expireReservations();
  const match = await directoryMatch({ _id: new ObjectId(req.params.id) });
  const [result] = await profiles.aggregate(pipeline(match, {}, true)).toArray();
  if (!result) return res.sendStatus(404);
  const { slots, _id, missingFee, ...doctor } = result;
  res.json({ doctor, slots });
});

directory.use((error, req, res, next) => res.sendStatus(503));
