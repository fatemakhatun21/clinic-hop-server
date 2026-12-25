import { GoogleGenAI } from "@google/genai";
import { lesson } from "./lessons.js";

const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const timeout = 15000;
const index = { type: "integer", minimum: 0, maximum: 2 };
const schema = { type: "object", properties: { first: index, second: index },
  required: ["first", "second"], additionalProperties: false };

export function parseChoice(response) {
  if (response?.candidates?.length !== 1 || response.candidates[0].finishReason !== "STOP") return;
  const text = response.text;
  if (typeof text !== "string" || text.length > 150) return;
  let value;
  try { value = JSON.parse(text); } catch { return; }
  if (!value || Array.isArray(value) || Object.keys(value).length !== 2 ||
      ![value.first, value.second].every(n => Number.isInteger(n) && n >= 0 && n <= 2) ||
      value.first === value.second) return;
  return value;
}

export async function answer({ scenario, topic, locale }) {
  const model = process.env.GEMINI_MODEL || models[0];
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !models.includes(model)) return { status: 503 };
  const { scenario: story, question, choices, intro } = lesson(scenario, topic, locale);
  const signal = AbortSignal.timeout(timeout);
  try {
    const ai = new GoogleGenAI({ apiKey, vertexai: false,
      httpOptions: { timeout, retryOptions: { attempts: 1 } } });
    const response = await ai.models.generateContent({
      model,
      contents: JSON.stringify({ story, question, choices }),
      config: {
        systemInstruction: "You edit a fictional adult software training exercise. Rank the two most relevant distinct directory explanations for the preset question. Return two different zero-based choice indices, most useful first. Never assess symptoms, choose care, or give medical advice.",
        responseMimeType: "application/json", responseJsonSchema: schema,
        maxOutputTokens: 512, abortSignal: signal,
      },
    });
    const selection = parseChoice(response);
    if (!selection) return { status: 502 };
    return { status: 200, text: [intro, choices[selection.first], choices[selection.second]].filter(Boolean).join(" ") };
  } catch (error) {
    if (signal.aborted || ["AbortError", "TimeoutError"].includes(error.name) || error.status === 504) return { status: 504 };
    return { status: error.status === 429 ? 429 : 503 };
  }
}
