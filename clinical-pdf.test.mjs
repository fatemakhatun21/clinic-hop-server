import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { Collection, ObjectId } from "mongodb";
import { sendReceipt } from "./src/patient/receipt.js";

process.env.MONGODB_URI = "mongodb://127.0.0.1:27017";
process.env.DB_NAME = "synthetic";
const { downloadDocument } = await import("./src/operator/visits.js");

function response() {
  const stream = new PassThrough();
  stream.attachment = filename => { stream.filename = filename; };
  stream.set = (key, value) => { stream[key] = value; };
  stream.sendStatus = status => { stream.status = status; };
  return stream;
}

async function checkPdf(res, filename) {
  assert.equal(res.filename, filename);
  const chunks = [];
  for await (const chunk of res) chunks.push(chunk);
  const pdf = Buffer.concat(chunks).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-") && pdf.trimEnd().endsWith("%%EOF"));
  assert.match(pdf, /MediaBox \[0 0 595\.28 841\.89\]/);
  assert.match(pdf, /NotoSansBengali/);
  return pdf.match(/\/Type \/Page\b/g).length;
}

test("only assigned operators and owning patients can download issued clinical PDFs", async t => {
  const _id = new ObjectId(), patientId = new ObjectId(), doctorId = new ObjectId();
  const notes = { text: "বাংলা পরীক্ষা\nEnglish sample\n".repeat(120) + "W".repeat(800), issuedAt: new Date() };
  const prescription = { text: "Synthetic prescription" };
  const visit = { _id, patientId, doctorId, status: "in_progress", documents: { notes, prescription } };
  let nameReads = 0;
  t.mock.method(Collection.prototype, "findOne", async function (query, options) {
    if (this.collectionName === "user") {
      nameReads++;
      assert.deepEqual(query, { _id: patientId });
      assert.deepEqual(options.projection, { name: 1, _id: 0 });
      return nameReads === 1 ? { name: "সুমন ইসলাম" } : null;
    }
    const field = Object.keys(query).find(key => key.startsWith("documents."));
    assert.deepEqual(query[field], { $type: "date" });
    const doc = visit.documents[field.split(".")[1]];
    return query._id.equals(_id) && query.status.$in.includes(visit.status) &&
      (query.patientId === patientId || query.doctorId === doctorId) && doc.issuedAt instanceof Date ? visit : null;
  });
  async function get(role, userId, type = "notes") {
    const res = response();
    await downloadDocument({ auth: { role, userId }, params: { id: String(_id), type } }, res);
    return res;
  }
  assert.equal((await get("patient", doctorId)).status, 404);
  assert.equal((await get("operator", patientId)).status, 404);
  assert.equal((await get("patient", patientId, "prescription")).status, 404);
  assert.equal((await get("operator", doctorId, "other")).status, 400);
  visit.status = "cancelled";
  assert.equal((await get("operator", doctorId)).status, 404);
  assert.equal(nameReads, 0);
  visit.status = "in_progress";
  const res = await get("patient", patientId);
  assert.equal(res["Cache-Control"], "private, no-store");
  assert.ok(await checkPdf(res, `ClinicHop-notes-${_id}.pdf`) > 1);
  visit.status = "completed";
  prescription.issuedAt = new Date();
  assert.equal(await checkPdf(await get("operator", doctorId, "prescription"), `ClinicHop-prescription-${_id}-v1.pdf`), 1);
});

test("shared renderer keeps legacy receipts on one A4 page", async () => {
  const res = response();
  sendReceipt(res, { _id: "sample", currency: "BDT", amountMinor: 10000 }, "synthetic");
  assert.equal(await checkPdf(res, "ClinicHop-receipt-sample.pdf"), 1);
});
