import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";

const font = weight => fileURLToPath(import.meta.resolve(
  "@expo-google-fonts/noto-sans-bengali/" + weight + "/NotoSansBengali_" + weight + ".ttf"));
const dhaka = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short", hour12: true,
});
export const date = value => value instanceof Date && Number.isFinite(value.getTime()) ? dhaka.format(value) : "Not recorded";
export const ink = "#15383E", teal = "#006D77", muted = "#49666C";

export function brandedPdf(res, title, filename, options = { margin: 0 }) {
  const pdf = new PDFDocument({ size: "A4", info: { Title: "ClinicHop " + title }, ...options });
  pdf.registerFont("Body", font("400Regular")).registerFont("Bold", font("700Bold"));
  res.attachment(filename);
  pdf.on("error", () => res.destroy());
  pdf.pipe(res);
  function label(text, x, y, size = 10, color = muted, face = "Body") {
    pdf.fillColor(color).font(face).fontSize(size).text(text, x, y, { lineBreak: false });
  }
  function rule(y) {
    pdf.moveTo(42, y).lineTo(553, y).lineWidth(0.8).strokeColor("#D5E3E3").stroke();
  }

  // Same 80-unit mark as public/brand/mark.svg, drawn as vectors for print.
  pdf.save().translate(41, 38).scale(0.5).roundedRect(2, 2, 76, 76, 24).fill(teal)
    .path("M37 23 V61 M18 42 H56").lineCap("round").lineWidth(13).stroke("#FFFFFF").restore();
  label("Clinic", 89, 46, 21, ink, "Bold");
  label("Hop", 89 + pdf.widthOfString("Clinic"), 46, 21, teal, "Bold");
  return { pdf, label, rule };
}
