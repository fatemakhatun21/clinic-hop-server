import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const font = weight => fileURLToPath(import.meta.resolve(
  "@expo-google-fonts/noto-sans-bengali/" + weight + "/NotoSansBengali_" + weight + ".ttf"));
const dhaka = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short", hour12: true,
});
const date = value => value instanceof Date ? dhaka.format(value) : "Not recorded";
const ink = "#15383E", teal = "#006D77", muted = "#49666C";

export function sendReceipt(res, payment, patientId) {
  const visit = payment.appointment;
  const sandbox = payment.provider === "sslcommerz-sandbox";
  const verified = sandbox && payment.verifiedAt instanceof Date;
  const reference = createHash("sha256").update("ClinicHop:receipt:" + patientId).digest("hex").slice(0, 10).toUpperCase();
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: payment.currency, currencyDisplay: "code" });
  const amount = money.format(payment.amountMinor / 10 ** money.resolvedOptions().maximumFractionDigits).replace(/\s/g, " ");
  const pdf = new PDFDocument({ size: "A4", margin: 0, info: { Title: "ClinicHop payment receipt" } });
  pdf.registerFont("Body", font("400Regular")).registerFont("Bold", font("700Bold"));
  res.attachment("ClinicHop-receipt-" + payment._id + ".pdf");
  pdf.on("error", () => res.destroy());
  pdf.pipe(res);
  function label(text, x, y, size = 10, color = muted, face = "Body") {
    pdf.fillColor(color).font(face).fontSize(size).text(text, x, y, { lineBreak: false });
  }
  function rule(y) {
    pdf.moveTo(42, y).lineTo(553, y).lineWidth(0.8).strokeColor("#D5E3E3").stroke();
  }
  function row(key, value, y, lines = 1) {
    label(key, 44, y);
    const text = (value || "Not recorded").replace(/\s+/gu, " ").trim();
    pdf.font("Body").fontSize(lines === 3 ? 9 : 11).fillColor(ink)
      .text(text, 210, y, { width: 342, height: lines * 17, ellipsis: true });
  }

  // Same 80-unit mark as public/brand/mark.svg, drawn as vectors for print.
  pdf.save().translate(41, 38).scale(0.5).roundedRect(2, 2, 76, 76, 24).fill(teal)
    .path("M37 23 V61 M18 42 H56").lineCap("round").lineWidth(13).stroke("#FFFFFF").restore();
  label("Clinic", 89, 46, 21, ink, "Bold");
  label("Hop", 89 + pdf.widthOfString("Clinic"), 46, 21, teal, "Bold");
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
