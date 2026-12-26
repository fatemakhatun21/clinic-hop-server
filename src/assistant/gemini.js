import { GoogleGenAI } from "@google/genai";
import { lesson, topics } from "./lessons.js";

const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const timeout = 15000;
const index = { type: "integer", minimum: 0, maximum: 2 };
const schema = { type: "object", properties: { first: index, second: index },
  required: ["first", "second"], additionalProperties: false };

export function parseChoice(response, followUps = 0) {
  if (response?.candidates?.length !== 1 || response.candidates[0].finishReason !== "STOP") return;
  const text = response.text;
  if (typeof text !== "string" || text.length > 150) return;
  let value;
  try { value = JSON.parse(text); } catch { return; }
  if (!value || Array.isArray(value) || Object.keys(value).length !== (followUps ? 3 : 2) ||
      (followUps && (!Number.isInteger(value.next) || value.next < 0 || value.next >= followUps)) ||
      ![value.first, value.second].every(n => Number.isInteger(n) && n >= 0 && n <= 2) ||
      value.first === value.second) return;
  return value;
}

export async function answer({ scenario, topic, locale, previous = [] }, interactive = false) {
  const model = process.env.GEMINI_MODEL || models[0];
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !models.includes(model)) return { status: 503 };
  const { scenario: story, question, choices, intro } = lesson(scenario, topic, locale);
  // Rebuild the entire conversation from authored strings, never client text.
  const context = interactive ? previous.map(id => topics[id][locale]) : [];
  const available = Object.keys(topics).filter(id => id !== topic);
  const next = available.filter(id => !previous.includes(id));
  if (!next.length) next.push(...available);
  const prompt = { story, question, choices };
  if (interactive) {
    prompt.previousQuestions = context;
    prompt.followUps = next.map(id => topics[id][locale]);
  }
  const format = interactive ? {
    ...schema, required: [...schema.required, "next"],
    properties: { ...schema.properties, next: { type: "integer", minimum: 0, maximum: next.length - 1 } },
  } : schema;
  const signal = AbortSignal.timeout(timeout);
  try {
    const ai = new GoogleGenAI({ apiKey, vertexai: false,
      httpOptions: { timeout, retryOptions: { attempts: 1 } } });
    const response = await ai.models.generateContent({
      model,
      contents: JSON.stringify(prompt),
      config: {
        systemInstruction: "You edit a fictional adult software training exercise. Rank the two most relevant distinct explanations for the preset question. Return two different zero-based choice indices, most useful first. Never assess symptoms, choose care, or give medical advice." +
          (interactive ? " Consider previousQuestions to avoid repetition. Choose the best next question from followUps and return its zero-based index in next." : ""),
        responseMimeType: "application/json", responseJsonSchema: format,
        maxOutputTokens: 1024, abortSignal: signal,
      },
    });
    const selection = parseChoice(response, interactive ? next.length : 0);
    if (!selection) return { status: 502 };
    return { status: 200, text: [intro, choices[selection.first], choices[selection.second]].filter(Boolean).join(" "),
      ...(interactive && { next: next[selection.next] }) };
  } catch (error) {
    if (signal.aborted || ["AbortError", "TimeoutError"].includes(error.name) || error.status === 504) return { status: 504 };
    return { status: error.status === 429 ? 429 : 503 };
  }
}
