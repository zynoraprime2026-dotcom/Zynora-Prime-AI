import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../supabase-chat-usage.sql", import.meta.url), "utf8");

test("quota data is kept in the private schema", () => {
  assert.match(sql, /create schema if not exists private/i);
  assert.match(sql, /create table if not exists private\.chat_usage/i);
  assert.match(sql, /alter table private\.chat_usage enable row level security/i);
});

test("quota RPC is invoker-only and executable only by service_role", () => {
  assert.match(sql, /create or replace function public\.consume_chat_quota/i);
  assert.match(sql, /security invoker/i);
  assert.doesNotMatch(sql, /security definer/i);
  assert.match(sql, /revoke all on function public\.consume_chat_quota\(text, date, integer\)[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.match(sql, /grant execute on function public\.consume_chat_quota\(text, date, integer\)[\s\S]*?to service_role/i);
});

test("quota RPC receives only the private-table privileges it needs", () => {
  assert.match(sql, /grant usage on schema private to service_role/i);
  assert.match(sql, /grant select, insert, update on private\.chat_usage to service_role/i);
  assert.match(sql, /revoke all on private\.chat_usage from public, anon, authenticated, service_role/i);
});

test("quota updates are atomic and capped at the requested daily limit", () => {
  assert.match(sql, /on conflict \(subject_hash, usage_date\)[\s\S]*?do update set[\s\S]*?where u\.request_count < p_daily_limit/i);
  assert.match(sql, /return query select false, coalesce\(v_count, p_daily_limit\), 0/i);
  assert.match(sql, /p_subject_hash !~ '\^\[0-9a-f\]\{64\}\$'/i);
});
