import test from "node:test";
import assert from "node:assert/strict";
import { getClientIp } from "./client-ip.js";

test("uses a valid Vercel-provided x-real-ip address", () => {
  assert.equal(getClientIp({ headers: { "x-real-ip": "203.0.113.10" } }), "203.0.113.10");
  assert.equal(getClientIp({ headers: { "x-real-ip": "2001:db8::1" } }), "2001:db8::1");
});

test("rejects missing, malformed, and multi-value client IP headers", () => {
  assert.equal(getClientIp({ headers: {} }), null);
  assert.equal(getClientIp({ headers: { "x-real-ip": "not-an-ip" } }), null);
  assert.equal(getClientIp({ headers: { "x-real-ip": "203.0.113.1, 198.51.100.2" } }), null);
});

test("does not fall back to a client-controlled forwarded-for header", () => {
  assert.equal(getClientIp({ headers: { "x-forwarded-for": "198.51.100.99" } }), null);
  assert.equal(getClientIp({ headers: { "x-real-ip": "bad", "x-forwarded-for": "198.51.100.99" } }), null);
});
