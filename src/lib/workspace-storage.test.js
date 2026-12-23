import test from "node:test";
import assert from "node:assert/strict";
import {
  createWorkspaceStorage,
  migrateLegacyGuestWorkspace,
  workspaceIdFor,
  workspaceStorageKey,
} from "./workspace-storage.js";

function memoryStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    async get(key) {
      return values.has(key) ? { value: values.get(key) } : null;
    },
    async set(key, value) {
      values.set(key, value);
    },
    async delete(key) {
      values.delete(key);
    },
    values,
  };
}

test("guest and account workspaces receive separate conversation keys", () => {
  const key = "zynora-prime:conversations";
  assert.equal(workspaceStorageKey(null, key), "zp:workspace:guest:conversations");
  assert.equal(
    workspaceStorageKey({ userId: "user-a" }, key),
    "zp:workspace:user:user-a:conversations"
  );
  assert.notEqual(
    workspaceStorageKey({ userId: "user-a" }, key),
    workspaceStorageKey({ userId: "user-b" }, key)
  );
});

test("workspace identity safely encodes user identifiers", () => {
  assert.equal(workspaceIdFor(null), "guest");
  assert.equal(workspaceIdFor({ userId: "a/b" }), "user:a%2Fb");
});

test("session credentials and device-wide settings remain unscoped", () => {
  for (const key of ["zynora-prime:session", "zynora-prime:settings", "zynora-prime:usage"]) {
    assert.equal(workspaceStorageKey({ userId: "user-a" }, key), key);
  }
});

test("workspace adapter routes get, set, and delete to the selected namespace", async () => {
  const storage = memoryStorage();
  const accountStorage = createWorkspaceStorage(storage, { userId: "user-a" });
  await accountStorage.set("zynora-prime:conversation:chat-1", "messages");
  assert.equal(
    (await storage.get("zp:workspace:user:user-a:conversation:chat-1")).value,
    "messages"
  );
  assert.equal(await storage.get("zp:workspace:guest:conversation:chat-1"), null);
  assert.equal(
    (await accountStorage.get("zynora-prime:conversation:chat-1")).value,
    "messages"
  );
  await accountStorage.delete("zynora-prime:conversation:chat-1");
  assert.equal(await accountStorage.get("zynora-prime:conversation:chat-1"), null);
});

test("legacy migration copies guest data without deleting original keys", async () => {
  const storage = memoryStorage({
    "zynora-prime:conversations": '[{"id":"chat-1"}]',
    "zynora-prime:active-conversation": '"chat-1"',
    "zynora-prime:messages": '[{"role":"user","content":"legacy"}]',
    "zynora-prime:conversation:chat-1": '[{"role":"user","content":"saved chat"}]',
  });
  const keys = {
    conversations: "zynora-prime:conversations",
    activeConversation: "zynora-prime:active-conversation",
    legacyMessages: "zynora-prime:messages",
    conversationMessagesKey: (id) => `zynora-prime:conversation:${id}`,
  };

  const result = await migrateLegacyGuestWorkspace(storage, keys);
  assert.equal(result.migrated, true);
  assert.equal(
    (await storage.get("zp:workspace:guest:conversations")).value,
    '[{"id":"chat-1"}]'
  );
  assert.equal(
    (await storage.get("zp:workspace:guest:active-conversation")).value,
    '"chat-1"'
  );
  assert.equal(
    (await storage.get("zp:workspace:guest:messages")).value,
    '[{"role":"user","content":"legacy"}]'
  );
  assert.equal(
    (await storage.get("zp:workspace:guest:conversation:chat-1")).value,
    '[{"role":"user","content":"saved chat"}]'
  );
  assert.equal((await storage.get("zynora-prime:conversations")).value, '[{"id":"chat-1"}]');
  assert.equal((await storage.get("zp:workspace:guest:migration-v1-complete")).value, "true");
});

test("legacy migration is idempotent and does not overwrite existing guest data", async () => {
  const storage = memoryStorage({
    "zynora-prime:conversations": '[{"id":"legacy"}]',
    "zp:workspace:guest:conversations": '[{"id":"newer"}]',
  });
  const keys = {
    conversations: "zynora-prime:conversations",
    activeConversation: "zynora-prime:active-conversation",
    legacyMessages: "zynora-prime:messages",
    conversationMessagesKey: (id) => `zynora-prime:conversation:${id}`,
  };

  await migrateLegacyGuestWorkspace(storage, keys);
  assert.equal(
    (await storage.get("zp:workspace:guest:conversations")).value,
    '[{"id":"newer"}]'
  );
  const second = await migrateLegacyGuestWorkspace(storage, keys);
  assert.equal(second.alreadyComplete, true);
  assert.equal(second.migrated, false);
});

test("migration marker is not written when copying fails", async () => {
  const storage = memoryStorage({
    "zynora-prime:conversations": '[{"id":"chat-1"}]',
  });
  const failingStorage = {
    ...storage,
    async set(key, value) {
      if (key === "zp:workspace:guest:conversations") throw new Error("storage unavailable");
      return storage.set(key, value);
    },
  };
  await assert.rejects(
    migrateLegacyGuestWorkspace(failingStorage, {
      conversations: "zynora-prime:conversations",
      activeConversation: "zynora-prime:active-conversation",
      legacyMessages: "zynora-prime:messages",
      conversationMessagesKey: (id) => `zynora-prime:conversation:${id}`,
    }),
    /storage unavailable/
  );
  assert.equal(await storage.get("zp:workspace:guest:migration-v1-complete"), null);
});
