import { db } from "../config/db.js";
import { ObjectId } from "mongodb";
import { roles } from "../middlewares/authorization.js";

const open = ["pending", "confirmed", "in_progress"];
const lookup = (collection, localField, as, projection) => ({
  $lookup: { from: db.collection(collection).collectionName, localField, foreignField: "_id",
    pipeline: [{ $project: projection }], as },
});

export async function overview(req, res) {
  const [users, [visits], revenue] = await Promise.all([
    db.collection("user").countDocuments(),
    db.collection("appointments").aggregate([
      { $facet: {
        active: [{ $match: { status: { $in: open } } }, { $count: "count" }],
        specialties: [
          { $match: { status: { $ne: "cancelled" }, specialty: { $type: "string", $ne: "" } } },
          { $group: { _id: "$specialty", count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } }, { $limit: 5 },
        ],
      } },
    ]).toArray(),
    db.collection("payments").aggregate([
      { $match: { status: "paid", $expr: { $eq: [{ $type: "$verifiedAt" }, "date"] } } },
      lookup("appointments", "appointmentId", "visit", { patientId: 1 }),
      { $unwind: "$visit" },
      { $match: { $expr: { $eq: ["$patientId", "$visit.patientId"] } } },
      { $group: { _id: "$currency", amountMinor: { $sum: "$amountMinor" } } },
      { $sort: { _id: 1 } },
    ]).toArray(),
  ]);
  res.json({ users, active: visits.active[0]?.count ?? 0, specialties: visits.specialties, revenue });
}

const account = { name: 1, email: 1, suspended: 1, role: 1, operatorVerified: 1 };
const reports = {
  users: {
    collection: "user", fields: { ...account, emailVerified: 1 },
    joins: [
      lookup("operatorProfiles", "_id", "profile", { reviewStatus: 1 }),
      { $set: { reviewStatus: { $cond: [{ $eq: ["$role", "operator"] },
        { $ifNull: [{ $first: "$profile.reviewStatus" }, "not submitted"] }, "$$REMOVE"] } } },
      { $unset: "profile" },
    ],
    search: ["name", "email"], statuses: ["active", "suspended"],
  },
  doctors: {
    collection: "operatorProfiles",
    fields: { submittedAt: 1, reviewStatus: 1, active: 1, "approved.clinic": 1,
      "approved.specialization": 1, "approved.departmentSlug": 1, "application.departmentSlug": 1, ...Object.fromEntries(["doctorName", "specialization", "experience",
        "clinic", "licenseNumber", "qualifications", "location", "bio"].map(k => ["application." + k, 1])) },
    joins: [lookup("user", "_id", "account", account), { $unwind: "$account" }, { $match: { "account.role": "operator" } }],
    search: ["account.name", "account.email", "application.specialization", "approved.specialization"],
    statuses: ["pending", "approved", "rejected"],
  },
  appointments: {
    collection: "appointments",
    fields: { paymentStatus: 1, holdExpiresAt: 1, doctorName: 1, doctorId: 1, patientId: 1, startsAt: 1, status: 1, specialty: 1, clinic: 1 },
    joins: [lookup("user", "patientId", "patient", { name: 1, email: 1 }),
      { $set: { patient: { $first: "$patient" } } }],
    search: ["doctorName", "patient.name", "patient.email", "specialty", "clinic"],
    statuses: [...open, "completed", "cancelled"],
  },
  transactions: {
    collection: "payments",
    fields: { appointmentId: 1, transactionId: 1, amountMinor: 1, currency: 1, status: 1,
      createdAt: 1, paidAt: 1, verifiedAt: 1, provider: 1, reviewReason: 1, bankId: 1, receivedMinor: 1, receivedCurrency: 1 },
    search: ["transactionId"], statuses: ["pending", "paid", "failed", "cancelled", "refunded"],
  },
};

export function registerReports(router) {
  router.get("/overview", overview);
  for (const [name, report] of Object.entries(reports)) {
    router.get("/" + name, async (req, res) => {
      const { page = "1", q = "", status, role } = req.query;
      if (typeof page !== "string" || !/^[1-9]\d{0,6}$/.test(page) || typeof q !== "string" || q.length > 80 ||
          (role && (name !== "users" || !roles.includes(role))) ||
          (status && !report.statuses.includes(status))) return res.sendStatus(400);
      const filter = role ? { role } : {};
      if (status) {
        if (name === "users") filter.suspended = status === "active" ? { $ne: true } : true;
        else filter[name === "doctors" ? "reviewStatus" : "status"] = status;
      }
      const search = [];
      if (q.trim()) {
        const pattern = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        const conditions = report.search.map(key => ({ [key]: pattern }));
        if (ObjectId.isValid(q)) {
          for (const key of ["_id", "appointmentId", "patientId", "doctorId"]) conditions.push({ [key]: new ObjectId(q) });
        }
        search.push({ $match: { $or: conditions } });
      }
      const [result] = await db.collection(report.collection).aggregate([
        { $match: filter }, { $project: report.fields }, ...(report.joins ?? []), ...search,
        { $facet: { rows: [{ $sort: name === "doctors" ? { submittedAt: -1, _id: -1 } : { _id: -1 } },
          { $skip: (Number(page) - 1) * 20 }, { $limit: 20 }], total: [{ $count: "count" }] } },
      ]).toArray();
      res.json({ rows: result.rows, total: result.total[0]?.count ?? 0 });
    });
  }
}
