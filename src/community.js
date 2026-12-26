import express from "express";
import { db } from "./config/db.js";
import { support } from "./support.js";

export const community = express.Router();
community.use("/support", support);

community.get("/feedback", async (req, res) => {
  const [summary] = await db.collection("appointments").aggregate([
    { $match: { status: "completed" } },
    { $project: { patientId: 1 } },
    { $lookup: { from: db.collection("reviews").collectionName, localField: "_id",
      foreignField: "appointmentId", as: "review", pipeline: [
        { $match: { rating: { $in: [1, 2, 3, 4, 5] } } },
        { $project: { patientId: 1, rating: 1, publish: 1, comment: 1, createdAt: 1 } },
      ] } },
    { $set: { review: { $first: "$review" } } },
    { $facet: {
      consultations: [{ $count: "total" }],
      ratings: [
        { $match: { $expr: { $eq: ["$patientId", "$review.patientId"] } } },
        { $group: { _id: null, total: { $sum: 1 }, positive: { $sum: { $cond: [{ $gte: ["$review.rating", 4] }, 1, 0] } } } },
      ],
      reviews: [
        { $match: { $expr: { $eq: ["$patientId", "$review.patientId"] },
          "review.publish": true, "review.comment": { $type: "string", $ne: "" } } },
        { $sort: { "review.createdAt": -1, _id: -1 } }, { $limit: 10 },
        { $project: { _id: 0, quote: "$review.comment", rating: "$review.rating" } },
      ],
    } },
  ]).toArray();
  const ratings = summary.ratings[0];
  res.set("Cache-Control", "no-store").json({ completed: summary.consultations[0]?.total ?? 0,
    ratings: ratings?.total ?? 0, satisfaction: ratings ? Math.round(1000 * ratings.positive / ratings.total) / 10 : null,
    reviews: summary.reviews });
});

community.use((error, req, res, next) => res.sendStatus([400, 413, 415].includes(error.status) ? error.status : 503));
