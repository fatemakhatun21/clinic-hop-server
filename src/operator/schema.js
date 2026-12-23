const id = { bsonType: "objectId" };
const date = { bsonType: "date" };
const text = { bsonType: "string", minLength: 1, maxLength: 180 };

const schemas = {
  operatorProfiles: {
    required: ["_id", "reviewStatus"],
    properties: {
      _id: id, reviewStatus: { enum: ["pending", "approved", "rejected"] },
      active: { bsonType: "bool" }, submittedAt: date,
      application: { bsonType: "object" }, approved: { bsonType: "object" },
    },
  },
  slots: {
    required: ["doctorId", "doctorName", "clinic", "startsAt", "endsAt", "mode", "feeMinor", "currency", "status"],
    properties: {
      doctorId: id, doctorName: text, clinic: text, startsAt: date, endsAt: date,
      mode: { enum: ["in_person", "online"] }, currency: { enum: ["BDT"] },
      feeMinor: { bsonType: "int", minimum: 1, maximum: 100000000 },
      status: { enum: ["available", "held", "booked"] },
    },
  },
  reviews: {
    required: ["appointmentId", "patientId", "rating"],
    properties: { appointmentId: id, patientId: id, rating: { bsonType: "int", minimum: 1, maximum: 5 } },
  },
};

export async function ensureOperatorCollections(db) {
  for (const [name, schema] of Object.entries(schemas)) {
    try {
      await db.createCollection(name, { validator: { $jsonSchema: schema } });
    } catch (error) {
      if (error.code !== 48) throw error;
    }
  }
  await db.collection("slots").createIndex({ doctorId: 1, startsAt: 1, endsAt: 1 });
  await db.collection("appointments").createIndex({ doctorId: 1, startsAt: 1 });
  await db.collection("appointments").createIndex({ slotId: 1 });
  await db.collection("payments").createIndex({ appointmentId: 1, status: 1 });
  await db.collection("reviews").createIndex({ appointmentId: 1 }, { unique: true });
}
