import assert from "node:assert/strict";
import test from "node:test";
import { callGeminiForJson, geminiUrl } from "../lib/gemini";

const endpoint = "https://generativelanguage.googleapis.com/v1beta/models";

test("geminiUrl uses the default or supplied model and keeps model parameters out of the URL query", () => {
    assert.equal(geminiUrl(), `${endpoint}/gemini-2.5-flash:generateContent`);
    assert.equal(geminiUrl("gemini-3.1-flash-lite"), `${endpoint}/gemini-3.1-flash-lite:generateContent`);
    assert.equal(new URL(geminiUrl("gemini?key=synthetic")).search, "");
});

test("callGeminiForJson puts the key only in the request header and preserves JSON generation defaults", async (t) => {
    const key = "synthetic-gemini-key";
    const prompt = "List a SQL topic.";
    const request = t.mock.method(globalThis, "fetch", async () => Response.json({
        candidates: [{ content: { parts: [
            { thought: true, text: "Thinking" },
            { text: '[{"topic":"Joins"}]' },
        ] } }],
    }));

    assert.deepEqual(await callGeminiForJson(key, prompt), { data: [{ topic: "Joins" }] });
    assert.equal(request.mock.callCount(), 1);
    const [url, options] = request.mock.calls[0].arguments;
    assert.equal(url, `${endpoint}/gemini-2.5-flash:generateContent`);
    const headers = new Headers(options?.headers);
    assert.equal(headers.get("x-goog-api-key"), key);
    assert.equal(headers.get("content-type"), "application/json");
    assert.equal(options?.method, "POST");
    assert.deepEqual(JSON.parse(String(options?.body)), {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 4096, responseMimeType: "application/json" },
    });
});
