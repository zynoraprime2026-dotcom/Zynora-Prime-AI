// ============================================================
// /api/chat — Vercel serverless function
// Gemini credentials and privileged Supabase credentials stay server-side.
// ============================================================

import { createHmac } from "node:crypto";
import { getClientIp } from "./client-ip.js";
import { validateChatRequest } from "./chat-validation.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../src/lib/constants.js";

const SOURCES_MARKER = "\n\n\u241FZYNORA_SOURCES\u241F";
const DAILY_CHAT_LIMIT = 20;
const AUTH_TIMEOUT_MS = 10_000;
const QUOTA_TIMEOUT_MS = 5_000;
const GEMINI_TIMEOUT_MS = 90_000;

async function getSupabaseUser(token) {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Authentication verification is unavailable.");
  const user = await response.json();
  if (!user || typeof user.id !== "string" || user.id.length === 0) {
    throw new Error("Authentication verification returned an invalid response.");
  }
  return user;
}


function hashQuotaSubject(subject, secret) {
  return createHmac("sha256", secret).update(subject).digest("hex");
}

async function consumeDailyQuota(req, user) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const hashSecret = process.env.QUOTA_HASH_SECRET;
  if (!serviceKey || !hashSecret || hashSecret.length < 32) {
    throw new Error("Server quota configuration is incomplete.");
  }

  const identity = user?.id
    ? `user:${user.id}`
    : (() => {
        const ip = getClientIp(req);
        if (!ip) throw new Error("Unable to establish a safe guest quota identity.");
        return `ip:${ip}`;
      })();

  const subjectHash = hashQuotaSubject(identity, hashSecret);
  const usageDate = new Date().toISOString().slice(0, 10);
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/consume_chat_quota`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_subject_hash: subjectHash,
      p_usage_date: usageDate,
      p_daily_limit: DAILY_CHAT_LIMIT,
    }),
    signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("The usage-control service is unavailable.");
  }
  const result = await response.json();
  const quota = Array.isArray(result) ? result[0] : result;
  if (!quota || typeof quota.allowed !== "boolean") {
    throw new Error("The usage-control service returned an invalid response.");
  }
  return quota;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  // Reject malformed/oversized input before making any upstream auth request.
  const validation = validateChatRequest(req.body);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }

  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  let user = null;

  if (token) {
    try {
      user = await getSupabaseUser(token);
    } catch {
      res.status(503).json({
        error: "Sign-in verification is temporarily unavailable. Please try again.",
        code: "AUTH_VERIFICATION_UNAVAILABLE",
      });
      return;
    }
    if (!user) {
      res.status(401).json({ error: "Your sign-in session is invalid or expired. Please sign in again." });
      return;
    }
  } else if (process.env.REQUIRE_CHAT_AUTH === "true") {
    res.status(401).json({ error: "Please sign in to use Zynora Prime." });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "Server is missing GEMINI_API_KEY. Add it in Vercel project settings." });
    return;
  }

  if (process.env.ENFORCE_SERVER_QUOTA === "true") {
    try {
      const quota = await consumeDailyQuota(req, user);
      if (!quota.allowed) {
        const secondsUntilUtcReset = Math.ceil((Date.UTC(
          new Date().getUTCFullYear(),
          new Date().getUTCMonth(),
          new Date().getUTCDate() + 1
        ) - Date.now()) / 1000);
        res.setHeader("Retry-After", String(secondsUntilUtcReset));
        res.status(429).json({
          error: "You've reached today's chat limit. Please try again tomorrow.",
          code: "DAILY_CHAT_LIMIT",
          remaining: 0,
        });
        return;
      }
    } catch {
      // Fail closed: never spend provider quota if usage enforcement is unavailable.
      res.status(503).json({
        error: "Chat is temporarily unavailable while usage protection is being checked.",
        code: "USAGE_PROTECTION_UNAVAILABLE",
      });
      return;
    }
  }

  try {
    const { messages, systemPrompt } = req.body;
    const contents = messages.map((message) => {
      const parts = [];
      if (message.imageData) {
        parts.push({
          inlineData: {
            mimeType: message.imageMimeType,
            data: message.imageData,
          },
        });
      }
      parts.push({ text: message.content });
      return {
        role: message.role === "assistant" ? "model" : "user",
        parts,
      };
    });

    const geminiResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=${apiKey}&alt=sse`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents,
          systemInstruction: { parts: [{ text: systemPrompt || "" }] },
          tools: [{ google_search: {} }],
        }),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      }
    );

    if (!geminiResponse.ok || !geminiResponse.body) {
      // Capture only provider diagnostics (never credentials or user prompts)
      // so quota and rate-limit failures can be distinguished in server logs.
      const providerError = await geminiResponse.json().catch(() => ({}));
      const providerDetails = providerError?.error || {};
      const status = geminiResponse.status >= 400 && geminiResponse.status <= 599
        ? geminiResponse.status
        : 502;
      console.error("[chat] Gemini request rejected", {
        httpStatus: status,
        providerCode: providerDetails.code || null,
        providerStatus: providerDetails.status || null,
        providerMessage: typeof providerDetails.message === "string"
          ? providerDetails.message.slice(0, 500)
          : null,
      });
      res.status(status).json({
        error: status === 429
          ? "The AI provider has rate-limited this request. This may be a temporary limit or an exhausted API quota. Please check Gemini API usage and try again later."
          : "The AI service could not process this request.",
        code: status === 429 ? "AI_RATE_LIMITED" : "AI_PROVIDER_ERROR",
      });
      return;
    }

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    if (res.flushHeaders) res.flushHeaders();

    const reader = geminiResponse.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const sources = [];
    const seenUris = new Set();

    // Process one complete Server-Sent Event data line. Gemini can return
    // multiple text parts in a candidate; preserve all of them in order.
    function processSseLine(line) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const jsonString = trimmed.slice(5).trim();
      if (!jsonString || jsonString === "[DONE]") return;

      let event;
      try {
        event = JSON.parse(jsonString);
      } catch {
        return;
      }

      const parts = event.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (typeof part.text === "string" && part.text) res.write(part.text);
      }

      const chunks = event.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      for (const chunk of chunks) {
        if (chunk.web?.uri && !seenUris.has(chunk.web.uri)) {
          seenUris.add(chunk.web.uri);
          sources.push({ title: chunk.web.title || chunk.web.uri, uri: chunk.web.uri });
        }
      }
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) processSseLine(line);
    }

    // Flush decoder state and process a final event even if the upstream
    // stream closes without a trailing newline (a valid transport edge case).
    buffer += decoder.decode();
    if (buffer.trim()) processSseLine(buffer);

    if (sources.length > 0) res.write(`${SOURCES_MARKER}${JSON.stringify(sources)}`);
    res.end();
  } catch {
    if (res.headersSent) {
      res.end();
    } else {
      res.status(500).json({ error: "The AI service could not complete this request." });
    }
  }
}
