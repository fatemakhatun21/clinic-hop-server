import test from "node:test";
import assert from "node:assert/strict";
import { answer, parseChoice } from "./src/assistant/gemini.js";
import { lesson, scenarios, topics } from "./src/assistant/lessons.js";
import { guide } from "./src/assistant/guide.js";

test("patient guide bounds model output and discloses authored fallback", async t => {
  const input = { scenario: "skin", locale: "en", topic: "prepare", history: "private sentinel" };
  const previous = process.env.CLINICHOP_LOCAL_MODEL;
  t.after(() => {
    if (previous === undefined) delete process.env.CLINICHOP_LOCAL_MODEL;
    else process.env.CLINICHOP_LOCAL_MODEL = previous;
  });
  delete process.env.CLINICHOP_LOCAL_MODEL;
  const fallback = await guide(input);
  assert.equal(fallback.model, false);
  process.env.CLINICHOP_LOCAL_MODEL = "test";
  let output = "[2,0]";
  let payload;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    payload = options.body;
    return Response.json({ done: true, response: output });
  });
  const result = await guide(input);
  assert.equal(result.model, true);
  assert.doesNotMatch(payload, /private sentinel/);
  const { choices } = lesson(input.scenario, input.topic, input.locale);
  assert.equal(result.text, choices[2] + " " + choices[0]);
  for (output of ["untrusted prose", "[0,0]", "[2,3]"]) assert.deepEqual(await guide(input), fallback);
});

const stopped = text => ({ text, candidates: [{ finishReason: "STOP" }] });

test("Only distinct, bounded choice IDs from completed Gemini responses are accepted", () => {
  const good = '{"first":1,"second":0}';
  assert.deepEqual(parseChoice(stopped(good)), { first: 1, second: 0 });
  assert.deepEqual(parseChoice(stopped('{"first":1,"second":0,"next":0}'), 1), { first: 1, second: 0, next: 0 });
  for (const value of [good, '{"first":1,"second":0,"next":2}', '{"first":0,"second":1,"next":"0"}',
    '{"first":0,"second":1,"next":0,"text":"untrusted"}']) {
    assert.equal(parseChoice(stopped(value), 2), undefined);
  }
  for (const value of ["invalid", "null", "[]", "{}", '{"first":1,"second":1}',
    '{"first":1,"second":"0"}', '{"first":1,"second":3}', '{"first":-1,"second":2}',
    '{"first":1,"second":0,"advice":"not approved"}']) {
    assert.equal(parseChoice(stopped(value)), undefined);
  }
  for (const finishReason of ["SAFETY", "MAX_TOKENS", "OTHER"]) {
    assert.equal(parseChoice({ text: good, candidates: [{ finishReason }] }), undefined);
  }
});

test("Fixed SDK payload and bilingual lessons never include caller data", async t => {
  process.env.GEMINI_API_KEY = "test-only-key";
  delete process.env.GEMINI_MODEL;
  let content;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(String(url).includes("gemini-3.5-flash-lite"));
    content = JSON.parse(options.body);
    return Response.json({ candidates: [{ finishReason: "STOP", content: {
      role: "model", parts: [{ text: '{"first":0,"second":2}' }],
    } }] });
  });
  for (const scenario of Object.keys(scenarios)) {
    for (const topic of Object.keys(topics)) {
      for (const locale of ["en", "bn"]) {
        const result = await answer({ scenario, topic, locale, history: "private sentinel" });
        const expected = lesson(scenario, topic, locale);
        assert.equal(result.status, 200);
        assert.equal(content.contents.length, 1);
        assert.deepEqual(JSON.parse(content.contents[0].parts[0].text), {
          story: expected.scenario, question: expected.question, choices: expected.choices,
        });
        assert.doesNotMatch(JSON.stringify(content), /private sentinel|test-only-key/);
        assert.ok(result.text.includes(expected.choices[0]) && result.text.includes(expected.choices[2]));
      }
    }
  }
});

test("Quota, timeout, API errors, malformed responses and disabled models fail closed", async t => {
  process.env.GEMINI_API_KEY = "test-only-key";
  process.env.GEMINI_MODEL = "gemini-3.1-flash-lite";
  const input = { scenario: "skin", topic: "slots", locale: "en" };
  let status;
  t.mock.method(globalThis, "fetch", async () => Response.json(
    status === 200 ? { candidates: [] } : { error: { code: status, message: "private error detail" } }, { status }));
  for (const [code, expected] of [[429, 429], [504, 504], [500, 503], [403, 503], [200, 502]]) {
    status = code;
    assert.deepEqual(await answer(input), { status: expected });
  }
  process.env.GEMINI_MODEL = "unknown";
  assert.deepEqual(await answer(input), { status: 503 });
  delete process.env.GEMINI_API_KEY;
  assert.deepEqual(await answer(input), { status: 503 });
});
