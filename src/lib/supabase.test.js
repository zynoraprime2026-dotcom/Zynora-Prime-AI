import test from "node:test";
import assert from "node:assert/strict";
import { cloudSyncMessages, reconcileCloudMessages } from "./supabase.js";

const session = { userId: "user-1", accessToken: "token" };
const conversationId = "00000000-0000-4000-8000-000000000001";
const message = (role, content) => ({ role, content });

function response(body, ok = true) {
  return { ok, async json() { return body; } };
}

test("cloud sync appends only missing messages and never issues DELETE", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body });
    if ((options.method || "GET") === "GET") return response([{ role: "user", content: "hello", attachment_name: null, attachment_text: null }]);
    return response(null);
  };

  try {
    const result = await cloudSyncMessages(session, conversationId, [
      message("user", "hello"),
      message("assistant", "hi"),
      message("user", ""), // streaming placeholder must not be persisted
    ]);
    assert.deepEqual(result, { synced: true, added: 1 });
    assert.equal(calls.some((call) => call.method === "DELETE"), false);
    assert.equal(calls.filter((call) => call.method === "POST").length, 1);
    const inserted = JSON.parse(calls.find((call) => call.method === "POST").body);
    assert.deepEqual(inserted.map((item) => item.content), ["hi"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloud sync refuses divergent histories without changing remote messages", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, options = {}) => {
    calls.push(options.method || "GET");
    return response([{ role: "user", content: "different", attachment_name: null, attachment_text: null }]);
  };

  try {
    await assert.rejects(
      cloudSyncMessages(session, conversationId, [message("user", "local")]),
      /differs from this device/
    );
    assert.deepEqual(calls, ["GET"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloud sync does not truncate a longer remote history", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, options = {}) => {
    calls.push(options.method || "GET");
    return response([
      { role: "user", content: "hello", attachment_name: null, attachment_text: null },
      { role: "assistant", content: "newer remote reply", attachment_name: null, attachment_text: null },
    ]);
  };

  try {
    const result = await cloudSyncMessages(session, conversationId, [message("user", "hello")]);
    assert.deepEqual(result, { synced: false, reason: "cloud-ahead" });
    assert.deepEqual(calls, ["GET"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloud sync reports read failures instead of silently continuing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => response(null, false);
  try {
    await assert.rejects(
      cloudSyncMessages(session, conversationId, [message("user", "hello")]),
      /couldn't be checked/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reconciliation restores a longer cloud history when local history is its prefix", () => {
  const result = reconcileCloudMessages(
    [message("user", "hello")],
    [
      { role: "user", content: "hello", attachment_name: null, attachment_text: null },
      { role: "assistant", content: "reply", attachment_name: null, attachment_text: null },
    ]
  );
  assert.equal(result.status, "cloud-ahead");
  assert.deepEqual(result.messages, [message("user", "hello"), message("assistant", "reply")]);
});

test("reconciliation keeps a longer local history when cloud history is its prefix", () => {
  const local = [message("user", "hello"), message("assistant", "reply")];
  const result = reconcileCloudMessages(local, [
    { role: "user", content: "hello", attachment_name: null, attachment_text: null },
  ]);
  assert.equal(result.status, "local-ahead");
  assert.deepEqual(result.messages, local);
});

test("reconciliation preserves local history when the two histories diverge", () => {
  const local = [message("user", "local version")];
  const result = reconcileCloudMessages(local, [
    { role: "user", content: "cloud version", attachment_name: null, attachment_text: null },
  ]);
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.messages, local);
});

test("reconciliation recognizes identical histories", () => {
  const local = [message("user", "hello")];
  const result = reconcileCloudMessages(local, [
    { role: "user", content: "hello", attachment_name: null, attachment_text: null },
  ]);
  assert.equal(result.status, "current");
  assert.deepEqual(result.messages, local);
});

test("reconciliation detects attachment metadata conflicts", () => {
  const local = [{
    role: "user",
    content: "Review this file",
    attachmentName: "local.txt",
    attachmentText: "local contents",
  }];
  const cloud = [{
    role: "user",
    content: "Review this file",
    attachment_name: "cloud.txt",
    attachment_text: "cloud contents",
  }];
  const result = reconcileCloudMessages(local, cloud);
  assert.equal(result.status, "conflict");
  assert.deepEqual(result.messages, local);
});

test("reconciliation treats legacy camelCase and cloud snake_case attachment fields as equivalent", () => {
  const local = [{
    role: "user",
    content: "Review this file",
    attachmentName: "notes.txt",
    attachmentText: "Important notes",
  }];
  const cloud = [{
    role: "user",
    content: "Review this file",
    attachment_name: "notes.txt",
    attachment_text: "Important notes",
  }];
  const result = reconcileCloudMessages(local, cloud);
  assert.equal(result.status, "current");
  assert.deepEqual(result.messages, local);
});

test("concurrent sync calls for one conversation run in order without duplicating the shared prefix", async () => {
  const originalFetch = globalThis.fetch;
  let remoteMessages = [];
  const insertedBatches = [];
  globalThis.fetch = async (_url, options = {}) => {
    if ((options.method || "GET") === "GET") {
      return response(remoteMessages.map((item) => ({ ...item })));
    }
    const batch = JSON.parse(options.body);
    insertedBatches.push(batch);
    remoteMessages = [...remoteMessages, ...batch.map((item) => ({
      role: item.role,
      content: item.content,
      attachment_name: item.attachment_name ?? null,
      attachment_text: item.attachment_text ?? null,
    }))];
    return response(null);
  };

  try {
    const first = cloudSyncMessages(session, conversationId, [
      message("user", "hello"),
    ]);
    const second = cloudSyncMessages(session, conversationId, [
      message("user", "hello"),
      message("assistant", "reply"),
    ]);
    const results = await Promise.all([first, second]);

    assert.deepEqual(results, [
      { synced: true, added: 1 },
      { synced: true, added: 1 },
    ]);
    assert.equal(insertedBatches.length, 2);
    assert.deepEqual(insertedBatches.map((batch) => batch.map((item) => item.content)), [
      ["hello"],
      ["reply"],
    ]);
    assert.deepEqual(remoteMessages.map((item) => item.content), ["hello", "reply"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("cloud sync preserves attachment metadata when appending a message", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, options = {}) => {
    calls.push(options);
    if ((options.method || "GET") === "GET") return response([]);
    return response(null);
  };

  try {
    const result = await cloudSyncMessages(session, conversationId, [{
      role: "user",
      content: "Please review this document.",
      attachmentName: "brief.txt",
      attachmentText: "Project brief contents",
    }]);
    assert.deepEqual(result, { synced: true, added: 1 });
    const inserted = JSON.parse(calls.find((call) => call.method === "POST").body);
    assert.deepEqual(inserted[0], {
      conversation_id: conversationId,
      user_id: session.userId,
      role: "user",
      content: "Please review this document.",
      attachment_name: "brief.txt",
      attachment_text: "Project brief contents",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a failed queued sync does not prevent the next sync from succeeding", async () => {
  const originalFetch = globalThis.fetch;
  let failFirstRead = true;
  const inserted = [];
  globalThis.fetch = async (_url, options = {}) => {
    if ((options.method || "GET") === "GET") {
      if (failFirstRead) {
        failFirstRead = false;
        return response(null, false);
      }
      return response([]);
    }
    inserted.push(...JSON.parse(options.body));
    return response(null);
  };

  try {
    const first = cloudSyncMessages(session, conversationId, [
      message("user", "first attempt"),
    ]);
    const second = cloudSyncMessages(session, conversationId, [
      message("user", "successful retry"),
    ]);
    const results = await Promise.allSettled([first, second]);
    assert.equal(results[0].status, "rejected");
    assert.equal(results[1].status, "fulfilled");
    assert.deepEqual(results[1].value, { synced: true, added: 1 });
    assert.deepEqual(inserted.map((item) => item.content), ["successful retry"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

