import { db } from "../config/db.js";

// Aggregate money and reviews separately so multiple payment attempts never multiply ratings.
export async function analytics(req, res) {
  const doctorId = req.auth.userId;
  const [summary] = await db.collection("appointments").aggregate([
    { $match: { doctorId } },
    { $project: { patientId: 1, startsAt: 1, status: 1 } },
    { $facet: {
      lifetime: [{ $count: "total" }],
      revenue: [
        { $lookup: { from: db.collection("payments").collectionName, localField: "_id",
          foreignField: "appointmentId", as: "payment" } },
        { $unwind: "$payment" },
        { $match: { "payment.status": "paid",
          $expr: { $and: [{ $eq: ["$payment.patientId", "$patientId"] },
            { $eq: [{ $type: "$payment.verifiedAt" }, "date"] }] } } },
        { $group: { _id: "$payment.currency", amountMinor: { $sum: "$payment.amountMinor" } } },
        { $project: { _id: 0, currency: "$_id", amountMinor: 1 } },
        { $sort: { currency: 1 } },
      ],
      monthly: [
        { $match: { status: { $ne: "cancelled" } } },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$startsAt", timezone: "Asia/Dhaka" } },
          count: { $sum: 1 } } },
        { $project: { _id: 0, month: "$_id", count: 1 } },
        { $sort: { month: -1 } },
      ],
      ratings: [
        { $match: { status: "completed" } },
        { $lookup: { from: db.collection("reviews").collectionName, localField: "_id",
          foreignField: "appointmentId", as: "review" } },
        { $unwind: "$review" },
        { $match: { $expr: { $eq: ["$review.patientId", "$patientId"] } } },
        { $group: { _id: null, average: { $avg: "$review.rating" }, count: { $sum: 1 } } },
        { $project: { _id: 0, average: 1, count: 1 } },
      ],
      queue: [
        { $match: { status: { $in: ["pending", "confirmed", "in_progress"] } } },
        { $count: "total" },
      ],
    } },
  ]).toArray();
  res.json({ totalAppointments: summary.lifetime[0]?.total ?? 0, revenue: summary.revenue, monthly: summary.monthly,
    rating: summary.ratings[0] ?? { average: null, count: 0 }, open: summary.queue[0]?.total ?? 0 });
}
