import PDFDocument from "pdfkit";

export function sendReceipt(res, payment) {
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: payment.currency, currencyDisplay: "code" });
  const scale = 10 ** money.resolvedOptions().maximumFractionDigits;
  const amount = money.format(payment.amountMinor / scale).replace(/\s/g, " ");
  const pdf = new PDFDocument({ size: "A4", margin: 52, info: { Title: "ClinicHop payment receipt" } });
  res.attachment("ClinicHop-receipt-" + payment._id + ".pdf");
  pdf.on("error", () => res.destroy());
  pdf.pipe(res);
  pdf.fillColor("#006d65").font("Helvetica-Bold").fontSize(22).text("ClinicHop");
  pdf.moveDown(2).fillColor("#173541").fontSize(28).text("Demo payment receipt");
  if (payment.provider === "sslcommerz-sandbox") {
    pdf.moveDown().fontSize(12).text("SSLCommerz sandbox - test payment only");
    pdf.text("Verified " + payment.verifiedAt.toUTCString());
  }
  pdf.moveDown().fontSize(16).text("Paid   " + amount);
  for (const [label, value] of [
    ["Payment date", payment.paidAt.toUTCString()],
    ["Transaction reference", payment.transactionId],
    ["Appointment reference", String(payment.appointmentId)],
    ["Receipt number", String(payment._id)],
  ]) {
    pdf.moveDown(1.5).fontSize(10).fillColor("#50666e").text(label.toUpperCase());
    pdf.moveDown(0.4).font("Helvetica").fontSize(13).fillColor("#173541").text(value);
  }
  pdf.end();
}
