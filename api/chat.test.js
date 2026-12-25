import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import handler from "./chat.js";

const ENV_KEYS = [
  "GEMINI_API_KEY",
  "REQUIRE_CHAT_AUTH",
  "ENFORCE_SERVER_QUOTA",
  "SUPABASE_SERVICE_ROLE_KEY",
  "QUOTA_HASH_SECRET",
];

const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    headersSent: false,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; this.headersSent = true; return this; },
    write(value) { this.body = (this.body || "") + value; this.headersSent = true; },
    end(value = "") { this.body = (this.body || "") + value; this.ended = true; },
    flushHeaders() { this.headersSent = true; },
  };
}

function validRequest(overrides = {}) {
  return {
    method: "POST",
    headers: {},
    body: { messages: [{ role: "user", content: "Hello" }], systemPrompt: "Be helpful." },
    ...overrides,
  };
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = "test-gemini-key";
  delete process.env.REQUIRE_CHAT_AUTH;
  delete process.env.ENFORCE_SERVER_QUOTA;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.QUOTA_HASH_SECRET;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

test("rejects non-POST requests without making upstream calls", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected fetch"); };
  const res = makeResponse();

  await handler({ method: "GET", headers: {}, body: {} }, res);

  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST");
  assert.equal(calls, 0);
});

test("rejects invalid input before authentication or provider calls", async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected fetch"); };
  const res = makeResponse();

  await handler(validRequest({ body: { messages: [] } }), res);

  assert.equal(res.statusCode, 400);
  assert.equal(calls, 0);
});

test("returns a configuration error when the Gemini key is missing", async () => {
  delete process.env.GEMINI_API_KEY;
  const res = makeResponse();

  await handler(validRequest(), res);

  assert.equal(res.statusCode, 500);
  assert.match(res.body.error, /GEMINI_API_KEY/);
});

test("rejects an invalid Supabase session without calling Gemini", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response("", { status: 401 });
  };
  const res = makeResponse();

  await handler(validRequest({ headers: { authorization: "Bearer expired-token" } }), res);

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/auth\/v1\/user$/);
});

test("fails closed when Supabase authentication verification is unavailable", async () => {
  globalThis.fetch = async () => new Response("", { status: 503 });
  const res = makeResponse();

  await handler(validRequest({ headers: { authorization: "Bearer token" } }), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "AUTH_VERIFICATION_UNAVAILABLE");
});

test("sanitizes Gemini provider errors while preserving rate-limit status", async () => {
  globalThis.fetch = async () => new Response(
    JSON.stringify({ error: { message: "private upstream diagnostic" } }),
    { status: 429, headers: { "Content-Type": "application/json" } },
  );
  const res = makeResponse();

  await handler(validRequest(), res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, "AI_RATE_LIMITED");
  assert.match(res.body.error, /rate-limited/);
  assert.doesNotMatch(res.body.error, /private upstream diagnostic/);
});

test("fails closed when server quota enforcement is unavailable", async () => {
  process.env.ENFORCE_SERVER_QUOTA = "true";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  process.env.QUOTA_HASH_SECRET = "x".repeat(40);
  globalThis.fetch = async () => new Response("quota unavailable", { status: 503 });
  const res = makeResponse();

  await handler(validRequest(), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, "USAGE_PROTECTION_UNAVAILABLE");
});

test("returns the daily-limit response and does not call Gemini when quota is exhausted", async () => {
  process.env.ENFORCE_SERVER_QUOTA = "true";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  process.env.QUOTA_HASH_SECRET = "x".repeat(40);
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ allowed: false, used: 20, remaining: 0 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const res = makeResponse();

  await handler(validRequest({ headers: { "x-real-ip": "203.0.113.10" } }), res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, "DAILY_CHAT_LIMIT");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /rpc\/consume_chat_quota$/);
  assert.ok(Number(res.headers["Retry-After"]) > 0);
});

test("checks quota before calling Gemini when usage protection is enabled", async () => {
  process.env.ENFORCE_SERVER_QUOTA = "true";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
  process.env.QUOTA_HASH_SECRET = "x".repeat(40);
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("/rpc/consume_chat_quota")) {
      return new Response(JSON.stringify({ allowed: true, used: 1, remaining: 19 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("", { status: 429 });
  };
  const res = makeResponse();

  await handler(validRequest({ headers: { "x-real-ip": "203.0.113.10" } }), res);

  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, "AI_RATE_LIMITED");
  assert.equal(calls.length, 2);
  assert.match(calls[0], /rpc\/consume_chat_quota$/);
  assert.match(calls[1], /generativelanguage\.googleapis\.com/);
});

test("streams model text and appends deduplicated grounding sources", async () => {
  const event = {
    candidates: [{
      content: { parts: [{ text: "Hello from Zynora." }] },
      groundingMetadata: {
        groundingChunks: [
          { web: { title: "Example", uri: "https://example.com/source" } },
          { web: { title: "Example duplicate", uri: "https://example.com/source" } },
        ],
      },
    }],
  };
  globalThis.fetch = async () => new Response(
    `data: ${JSON.stringify(event)}\n\n`,
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
  const res = makeResponse();

  await handler(validRequest(), res);

  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Hello from Zynora\./);
  assert.equal((res.body.match(/https:\/\/example\.com\/source/g) || []).length, 1);
  assert.equal(res.ended, true);
});

test("preserves every text part and processes a final SSE event without a newline", async () => {
  const event = {
    candidates: [{
      content: { parts: [{ text: "First part. " }, { text: "Second part." }] },
      groundingMetadata: {
        groundingChunks: [{ web: { title: "Final source", uri: "https://example.com/final" } }],
      },
    }],
  };
  // Deliberately omit the final newline to cover a stream-close edge case.
  globalThis.fetch = async () => new Response(
    `data: ${JSON.stringify(event)}`,
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
  const res = makeResponse();

  await handler(validRequest(), res);

  assert.match(res.body, /First part\. Second part\./);
  assert.match(res.body, /https:\/\/example\.com\/final/);
  assert.equal(res.ended, true);
});
