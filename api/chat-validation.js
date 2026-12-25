// Shared request validation for the public AI gateway.
// Keep limits aligned with the client upload limits in src/App.jsx.
export const CHAT_LIMITS = Object.freeze({
  maxMessages: 100,
  maxMessageChars: 100_000,
  maxSystemPromptChars: 20_000,
  maxImageBase64Chars: 3_200_000,
  maxTotalImageBase64Chars: 3_200_000,
});

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export function validateChatRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Invalid request body." };
  }

  const { messages, systemPrompt } = body;
  if (!Array.isArray(messages) || messages.length === 0) {
    return { ok: false, status: 400, error: "At least one message is required." };
  }
  if (messages.length > CHAT_LIMITS.maxMessages) {
    return { ok: false, status: 413, error: "Too much conversation history. Start a new chat or shorten the conversation." };
  }
  if (systemPrompt !== undefined && (
    typeof systemPrompt !== "string" ||
    systemPrompt.length > CHAT_LIMITS.maxSystemPromptChars
  )) {
    return { ok: false, status: 413, error: "The assistant instructions are too large." };
  }

  let totalImageChars = 0;
  let totalTextChars = 0;
  for (const message of messages) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return { ok: false, status: 400, error: "A message has an invalid format." };
    }
    if (message.role !== "user" && message.role !== "assistant") {
      return { ok: false, status: 400, error: "A message has an invalid role." };
    }
    if (typeof message.content !== "string" || message.content.length > CHAT_LIMITS.maxMessageChars) {
      return { ok: false, status: 413, error: "A message is missing text or exceeds the allowed size." };
    }

    totalTextChars += message.content.length;
    if (totalTextChars > 750_000) {
      return { ok: false, status: 413, error: "The conversation text is too large. Start a new chat or shorten the history." };
    }

    if (message.imageData !== undefined && message.imageData !== null && message.imageData !== "") {
      if (typeof message.imageData !== "string" ||
          message.imageData.length > CHAT_LIMITS.maxImageBase64Chars ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(message.imageData)) {
        return { ok: false, status: 413, error: "The attached image is invalid or too large." };
      }
      if (!ALLOWED_IMAGE_TYPES.has(message.imageMimeType)) {
        return { ok: false, status: 400, error: "This image format is not supported." };
      }
      totalImageChars += message.imageData.length;
      if (totalImageChars > CHAT_LIMITS.maxTotalImageBase64Chars) {
        return { ok: false, status: 413, error: "The combined image attachments are too large." };
      }
    }
  }

  return { ok: true };
}
