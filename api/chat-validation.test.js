import test from "node:test";
import assert from "node:assert/strict";
import { validateChatRequest, CHAT_LIMITS } from "./chat-validation.js";

test("accepts a valid text conversation", () => {
  assert.deepEqual(validateChatRequest({
    messages: [{ role: "user", content: "Hello" }],
    systemPrompt: "You are helpful.",
  }), { ok: true });
});

test("rejects a missing or empty message list", () => {
  assert.equal(validateChatRequest({ messages: [] }).status, 400);
  assert.equal(validateChatRequest({}).status, 400);
});

test("rejects invalid roles and non-string content", () => {
  assert.equal(validateChatRequest({ messages: [{ role: "system", content: "x" }] }).status, 400);
  assert.equal(validateChatRequest({ messages: [{ role: "user", content: 42 }] }).status, 413);
});

test("rejects oversized conversation history and prompts", () => {
  const messages = Array.from({ length: CHAT_LIMITS.maxMessages + 1 }, () => ({ role: "user", content: "x" }));
  assert.equal(validateChatRequest({ messages }).status, 413);
  assert.equal(validateChatRequest({ messages: [{ role: "user", content: "x" }], systemPrompt: "x".repeat(CHAT_LIMITS.maxSystemPromptChars + 1) }).status, 413);
});

test("accepts supported image types and rejects invalid image payloads", () => {
  assert.deepEqual(validateChatRequest({
    messages: [{ role: "user", content: "Describe this", imageData: "YWJj", imageMimeType: "image/png" }],
  }), { ok: true });
  assert.equal(validateChatRequest({
    messages: [{ role: "user", content: "x", imageData: "not base64!", imageMimeType: "image/png" }],
  }).status, 413);
  assert.equal(validateChatRequest({
    messages: [{ role: "user", content: "x", imageData: "YWJj", imageMimeType: "image/svg+xml" }],
  }).status, 400);
});

test("rejects aggregate text and image payloads above the request budget", () => {
  assert.equal(validateChatRequest({
    messages: [
      { role: "user", content: "x".repeat(400_000) },
      { role: "assistant", content: "x".repeat(350_001) },
    ],
  }).status, 413);

  assert.equal(validateChatRequest({
    messages: [{
      role: "user",
      content: "x",
      imageData: "A".repeat(CHAT_LIMITS.maxTotalImageBase64Chars + 1),
      imageMimeType: "image/png",
    }],
  }).status, 413);
});
