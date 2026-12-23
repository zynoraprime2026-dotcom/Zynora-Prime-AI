// ============================================================
// /api/chat — Vercel serverless function
// This runs on Vercel's server, not in the browser, so the API key
// stays private. The client (App.jsx) calls this endpoint instead of
// calling Google's Gemini API directly — the browser never sees the key.
//
// Streams the reply through token-by-token as Gemini generates it,
// rather than waiting for the whole thing and sending one JSON blob.
// ============================================================

import { validateChatRequest } from "./chat-validation.js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../src/lib/constants.js";

const SOURCES_MARKER = "\n\n\u241FZYNORA_SOURCES\u241F";

async function tokenIsValid(token) {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    });
    return response.ok;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (process.env.REQUIRE_CHAT_AUTH === "true") {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token || !(await tokenIsValid(token))) {
      res.status(401).json({ error: "Please sign in to use Zynora Prime." });
      return;
    }
  }

  const validation = validateChatRequest(req.body);
  if (!validation.ok) {
    res.status(validation.status).json({ error: validation.error });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(500).json({ error: "Server is missing GEMINI_API_KEY. Add it in Vercel project settings." });
    return;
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
      }
    );

    if (!geminiResponse.ok || !geminiResponse.body) {
      const errorData = await geminiResponse.json().catch(() => ({}));
      res.status(geminiResponse.status || 500).json({
        error: errorData.error?.message || "Gemini request failed.",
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

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const jsonString = trimmed.slice(5).trim();
        if (!jsonString) continue;

        let event;
        try {
          event = JSON.parse(jsonString);
        } catch {
          continue;
        }

        const text = event.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) res.write(text);

        const chunks = event.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        for (const chunk of chunks) {
          if (chunk.web?.uri && !seenUris.has(chunk.web.uri)) {
            seenUris.add(chunk.web.uri);
            sources.push({ title: chunk.web.title || chunk.web.uri, uri: chunk.web.uri });
          }
        }
      }
    }

    if (sources.length > 0) res.write(`${SOURCES_MARKER}${JSON.stringify(sources)}`);
    res.end();
  } catch (error) {
    if (res.headersSent) {
      res.end();
    } else {
      res.status(500).json({ error: "The AI service could not complete this request." });
    }
  }
}
