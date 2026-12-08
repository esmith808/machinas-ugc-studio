// Gemini's native content endpoint takes inline JPEGs and returns the actual Kie charge in credits.
import { AssistFailure, type AssistPart } from "./assist.ts";

export const KIE_ASSIST_MODEL = { id: "gemini-3-6-flash", input: 0.45, output: 2.25, vision: true };
// Use regular (undiscounted) rates for quotes. Kie may apply a promotional rate at execution.
const ENDPOINT = "https://api.kie.ai/gemini/v1/models/gemini-3-6-flash:streamGenerateContent";
interface GeminiChunk {
  code?: number;
  msg?: string;
  error?: { message?: string };
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  credits_consumed?: number;
  usageMetadata?: { promptTokenCount?: number; totalTokenCount?: number };
}

export async function kieAssistChat(
  apiKey: string, system: string, content: AssistPart[], maxTokens: number,
  doFetch: typeof fetch, signal?: AbortSignal,
): Promise<{ answer: string; price: number }> {
  const parts = content.map(part => {
    if (part.type === "text") return { text: part.text };
    const prefix = "data:image/jpeg;base64,";
    if (!part.image_url.url.startsWith(prefix)) throw new Error("Expected a local JPEG for Kie vision");
    return { inlineData: { mimeType: "image/jpeg", data: part.image_url.url.slice(prefix.length) } };
  });
  const res = await doFetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts }],
      generationConfig: { maxOutputTokens: maxTokens, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "low" } },
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Kie vision request failed (HTTP ${res.status})`);
  const raw = (await res.text()).trim();
  let chunks: GeminiChunk[];
  if (res.headers.get("content-type")?.includes("event-stream") || raw.startsWith("data:")) {
    chunks = raw.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trim())
      .filter(data => data && data !== "[DONE]").map(data => JSON.parse(data) as GeminiChunk);
  } else {
    const value = JSON.parse(raw);
    chunks = Array.isArray(value) ? value : [value];
  }
  let answer = "";
  let credits: number | undefined;
  let usage: GeminiChunk["usageMetadata"];
  for (const chunk of chunks) {
    if (typeof chunk.credits_consumed === "number" && Number.isFinite(chunk.credits_consumed) && chunk.credits_consumed >= 0) {
      credits = chunk.credits_consumed;
    }
    if (chunk.error || (chunk.code !== undefined && chunk.code !== 200)) {
      throw new AssistFailure(chunk.error?.message || chunk.msg || "Kie vision request failed", (credits ?? 0) * 0.005);
    }
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
    for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
      if (part.text && !part.thought) answer += part.text;
    }
  }
  const promptTokens = usage?.promptTokenCount ?? 0;
  const outputTokens = Math.max(0, (usage?.totalTokenCount ?? 0) - promptTokens);
  const price = credits === undefined
    ? (promptTokens * KIE_ASSIST_MODEL.input + outputTokens * KIE_ASSIST_MODEL.output) / 1_000_000
    : credits * 0.005;
  if (!answer.trim()) throw new AssistFailure("Kie vision returned no answer", price);
  return { answer, price };
}
