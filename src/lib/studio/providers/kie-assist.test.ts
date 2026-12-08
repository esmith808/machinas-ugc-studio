import { expect, test } from "bun:test";
import { createAssist } from "./assist.ts";

test("Kie take QA sends inline frames and records billed credits across streaming chunks", async () => {
  let imagePart: unknown;
  const fake = (async (url: string, init: RequestInit) => {
    expect(url).toBe("https://api.kie.ai/gemini/v1/models/gemini-3-6-flash:streamGenerateContent");
    imagePart = JSON.parse(String(init.body)).contents[0].parts[1].inlineData;
    const chunks = [
      { candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: '{"score":97,' }] } }] },
      { candidates: [{ content: { parts: [{ text: '"notes":"clear label"}' }] } }], credits_consumed: 0.8 },
    ];
    return new Response(chunks.map(c => "data: " + JSON.stringify(c)).join("\n\n") + "\n\ndata: [DONE]", {
      headers: { "Content-Type": "text/event-stream" },
    });
  }) as typeof fetch;
  const client = createAssist({ provider: "kie", apiKey: () => "fixture", fetch: fake });
  const result = await client.qa({ line: "", visual: "package", video_model: "happywan/video", duration_s: 5, transcript: null, frames: [{ at_s: 1, jpeg_base64: "aGk=" }] });
  expect(imagePart).toEqual({ mimeType: "image/jpeg", data: "aGk=" });
  expect(result).toMatchObject({ score: 97, notes: "clear label", price_usd: 0.004 });
});
