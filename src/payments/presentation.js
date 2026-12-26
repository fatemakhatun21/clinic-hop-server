import { db } from "../config/db.js";

// A payment reference alone does not authorize reading its appointment.
export async function withAppointments(payments, patientId) {
  if (!payments.length) return payments;
  const appointments = await db.collection("appointments").find({
    patientId, _id: { $in: payments.map(item => item.appointmentId) },
  }, { projection: { doctorName: 1, specialty: 1, clinic: 1, startsAt: 1, mode: 1, status: 1 } }).toArray();
  const byId = new Map(appointments.map(({ _id, ...details }) => [String(_id), details]));
  return payments.map(item => ({ ...item, appointment: byId.get(String(item.appointmentId)) ?? null }));
}
