import { lesson } from "./lessons.js";

// A self-hosted model can rank lesson cards. Never display model prose or send patient input.
export async function guide({ scenario, topic, locale }) {
  const { intro, choices, question, scenario: story } = lesson(scenario, topic, locale);
  const authored = { text: [intro, ...choices].filter(Boolean).join(" "), model: false };
  const model = process.env.CLINICHOP_LOCAL_MODEL;
  if (!model || !/^[a-zA-Z0-9._:-]+$/.test(model) || /cloud/i.test(model)) return authored;
  try {
    const result = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model, stream: false, options: { temperature: 0, num_predict: 64 },
        system: "Rank two distinct educational cards by relevance to the fictional question. Return their zero-based indices as a JSON array.",
        prompt: JSON.stringify({ story, question, choices }),
        format: { type: "array", items: { type: "integer", minimum: 0, maximum: 2 }, minItems: 2, maxItems: 2 },
      }),
    });
    if (!result.ok) return authored;
    const output = await result.json();
    if (!output.done || typeof output.response !== "string" || output.response.length > 80) return authored;
    const order = JSON.parse(output.response);
    if (!Array.isArray(order) || order.length !== 2 || order[0] === order[1] ||
        !order.every(n => Number.isInteger(n) && n >= 0 && n < choices.length)) return authored;
    return { text: [intro, ...order.map(n => choices[n])].filter(Boolean).join(" "), model: true };
  } catch {
    return authored;
  }
}
