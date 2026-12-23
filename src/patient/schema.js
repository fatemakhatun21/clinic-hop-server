const id = { bsonType: "objectId" };
const date = { bsonType: "date" };
const label = { bsonType: "string", minLength: 1, maxLength: 180 };

const appointments = {
  $jsonSchema: {
    required: ["patientId", "doctorId", "doctorName", "startsAt", "status", "createdAt"],
    properties: {
      _id: id, patientId: id, doctorId: id, slotId: id, doctorName: label, specialty: label,
      clinic: label, mode: label, startsAt: date, createdAt: date, updatedAt: date, cancelledAt: date,
      status: { enum: ["pending", "confirmed", "in_progress", "completed", "cancelled"] },
    },
  },
};

const payments = {
  $jsonSchema: {
    required: ["patientId", "appointmentId", "transactionId", "status", "amountMinor", "currency", "createdAt"],
    properties: {
      _id: id, patientId: id, appointmentId: id, createdAt: date, paidAt: date,
      transactionId: { bsonType: "string", pattern: "^[A-Za-z0-9._:-]{1,100}$" },
      currency: { bsonType: "string", pattern: "^[A-Z]{3}$" },
      amountMinor: { bsonType: ["int", "long"], minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      status: { enum: ["pending", "paid", "failed", "cancelled", "refunded"] },
    },
  },
  $or: [{ status: { $ne: "paid" } }, { paidAt: { $type: "date" } }],
};

export async function ensurePatientCollections(db) {
  for (const [name, validator] of Object.entries({ appointments, payments })) {
    try {
      await db.createCollection(name, { validator });
    } catch (error) {
      if (error.code !== 48) throw error; // Existing namespace, preserve its data.
    }
  }
  await db.collection("appointments").createIndex({ patientId: 1, startsAt: -1, _id: -1 });
  await db.collection("payments").createIndex({ patientId: 1, createdAt: -1, _id: -1 });
  await db.collection("payments").createIndex({ transactionId: 1 }, { unique: true });
}
