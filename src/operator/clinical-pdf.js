import { brandedPdf, date, ink, teal } from "../branded-pdf.js";

export function sendClinicalPdf(res, visit, type, patientName) {
  const notes = type === "notes";
  const title = notes ? "Consultation notes" : "Prescription";
  const doc = visit.documents[type];
  const suffix = notes ? "" : "-v" + doc.version;
  const reference = (notes ? "CN-" : "RX-") + visit._id + suffix;
  const { pdf, label, rule } = brandedPdf(res, title, `ClinicHop-${type}-${visit._id}${suffix}.pdf`, {
    bufferPages: true, margins: { top: 88, bottom: 90, left: 42, right: 42 },
  });
  label("PRIVATE   /   CLINICAL RECORD", 405, 50, 9, teal, "Bold");
  rule(93);
  label(title, 42, 108, 24, ink, "Bold");
  label("Issued   " + date(doc.issuedAt), 42, 151);
  label("Appointment   " + visit._id, 320, 151);

  pdf.y = 186;
  function field(key, value) {
    const y = pdf.y;
    label(key, 44, y, 10, teal, "Bold");
    pdf.font("Body").fontSize(11).fillColor(ink)
      .text(value || "Not recorded", 170, y, { width: 380, lineGap: 2 });
    pdf.y += 7;
  }
  field("Patient", patientName);
  field("Doctor", visit.doctorName);
  field("Specialty", visit.specialty);
  field("Clinic", visit.clinic);
  field("Consultation", date(visit.startsAt) + "   /   " +
    (visit.mode === "online" ? "Online" : visit.mode === "in_person" ? "In-person" : "Mode not recorded"));

  pdf.roundedRect(42, pdf.y + 8, 511, 32, 6).fill("#E5F6F2");
  label(notes ? "Consultation notes" : `Version ${doc.version}   /   ${doc.current ? "Current at download" : "Superseded"}`, 54, pdf.y + 15, 12, teal, "Bold");
  pdf.font("Body").fontSize(12).fillColor(ink)
    .text(doc.text.replace(/\r\n?/g, "\n"), 44, pdf.y + 38, { width: 507, lineGap: 4 });
  if (doc.reason) pdf.moveDown().font("Bold").fontSize(10).fillColor(teal)
    .text("Amendment reason", { width: 507 }).font("Body").fillColor(ink).text(doc.reason, { width: 507 });

  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    pdf.switchToPage(i);
    if (i) {
      label("ClinicHop   /   " + title, 42, 40, 13, teal, "Bold");
      if (!notes) label(doc.current ? "Current at download" : "Superseded", 440, 42, 10, teal, "Bold");
      rule(68);
    }
    rule(765);
    label("Document   " + reference, 42, 775, 9, ink, "Bold");
    label(`Page ${i + 1} of ${count}`, 481, 775, 9);
    label("Bangladesh time (Asia/Dhaka, UTC+6)   /   Demo document · No digital signature · Not for clinical use", 42, 795, 9);
  }
  pdf.end();
}
