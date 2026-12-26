import { createHash } from "node:crypto";
import { brandedPdf, date, ink, teal } from "../branded-pdf.js";

export function sendReceipt(res, payment, patientId) {
  const visit = payment.appointment;
  const sandbox = payment.provider === "sslcommerz-sandbox";
  const verified = sandbox && payment.verifiedAt instanceof Date;
  const reference = createHash("sha256").update("ClinicHop:receipt:" + patientId).digest("hex").slice(0, 10).toUpperCase();
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: payment.currency, currencyDisplay: "code" });
  const amount = money.format(payment.amountMinor / 10 ** money.resolvedOptions().maximumFractionDigits).replace(/\s/g, " ");
  const { pdf, label, rule } = brandedPdf(res, "payment receipt", "ClinicHop-receipt-" + payment._id + ".pdf");
  function row(key, value, y, lines = 1) {
    label(key, 44, y);
    const text = (value || "Not recorded").replace(/\s+/gu, " ").trim();
    pdf.font("Body").fontSize(lines === 3 ? 9 : 11).fillColor(ink)
      .text(text, 210, y, { width: 342, height: lines * 17, ellipsis: true });
  }

  label(sandbox ? "SSLCOMMERZ  /  SANDBOX" : "DEMO TRANSACTION", 402, 50, 10, teal, "Bold");
  rule(98);
  label("Payment receipt", 42, 116, 25, ink, "Bold");
  label("Receipt no.  " + payment._id, 44, 159);
  pdf.roundedRect(42, 193, 511, 94, 13).fill("#E5F6F2");
  label("AMOUNT PAID", 62, 209, 9, teal, "Bold");
  label(amount, 62, 226, 23, ink, "Bold");
  label(verified ? "Verified payment" : "Paid · legacy record", 399, 220, 11, teal, "Bold");
  label(date(payment.verifiedAt || payment.paidAt), 399, 243, 9);

  label("Transaction details", 42, 309, 14, ink, "Bold");
  rule(340);
  row("Payment date", date(payment.paidAt), 355);
  row("Patient reference", "CH-" + reference, 388);
  row("Booking reference", String(payment.appointmentId), 421);
  row("Transaction ID", payment.transactionId, 454, 3);

  label("Consultation", 42, 512, 14, ink, "Bold");
  rule(543);
  row("Doctor", visit?.doctorName, 557, 2);
  row("Clinic", visit?.clinic, 598, 2);
  row("Appointment", date(visit?.startsAt), 639);
  row("Consultation mode", visit?.mode === "online" ? "Online" : visit?.mode === "in_person" ? "In-person" : null, 667);
  rule(720);
  label(sandbox ? "SSLCommerz sandbox · Test payment only. No real funds transferred." :
    "Demo payment · No gateway verification claimed.", 42, 740, 10, teal, "Bold");
  label("All times are in Bangladesh time (Asia/Dhaka, UTC+6). Keep this receipt private.", 42, 764, 9);
  pdf.end();
}
