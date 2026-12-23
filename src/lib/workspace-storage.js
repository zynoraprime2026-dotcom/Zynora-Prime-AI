// Account-isolated local storage primitives for Zynora Prime.
// Conversation data is namespaced by workspace; authentication remains
// in the existing device-level SESSION_KEY and is never routed here.

const LEGACY_PREFIX = "zynora-prime:";
const WORKSPACE_PREFIX = "zp:workspace:";

export function workspaceIdFor(session) {
  return session?.userId
    ? `user:${encodeURIComponent(String(session.userId))}`
    : "guest";
}

export function workspaceStorageKey(session, key) {
  if (typeof key !== "string" || !key.startsWith(LEGACY_PREFIX)) {
    return key;
  }

  const suffix = key.slice(LEGACY_PREFIX.length);
  // Keep account credentials and device-wide preferences outside the
  // conversation workspace. Only conversation data is isolated here.
  if (suffix === "session" || suffix === "settings" || suffix === "usage") {
    return key;
  }

  return `${WORKSPACE_PREFIX}${workspaceIdFor(session)}:${suffix}`;
}

export function createWorkspaceStorage(storage, session) {
  if (!storage || typeof storage.get !== "function" ||
      typeof storage.set !== "function" || typeof storage.delete !== "function") {
    throw new TypeError("A compatible storage adapter is required.");
  }

  return {
    get(key) {
      return storage.get(workspaceStorageKey(session, key));
    },
    set(key, value) {
      return storage.set(workspaceStorageKey(session, key), value);
    },
    delete(key) {
      return storage.delete(workspaceStorageKey(session, key));
    },
  };
}

// Copy legacy unscoped conversation data into the guest workspace.
// Source keys are deliberately retained. The marker is written only after
// all copy operations succeed, making retries safe and non-destructive.
export async function migrateLegacyGuestWorkspace(storage, keys) {
  const markerKey = `${WORKSPACE_PREFIX}guest:migration-v1-complete`;
  const marker = await storage.get(markerKey);
  if (marker?.value === "true") return { migrated: false, alreadyComplete: true };

  const entries = [
    [keys.conversations, `${WORKSPACE_PREFIX}guest:conversations`],
    [keys.activeConversation, `${WORKSPACE_PREFIX}guest:active-conversation`],
  ];

  for (const [legacyKey, guestKey] of entries) {
    const current = await storage.get(guestKey);
    if (current?.value !== undefined && current?.value !== null) continue;
    const legacy = await storage.get(legacyKey);
    if (legacy?.value !== undefined && legacy?.value !== null) {
      await storage.set(guestKey, legacy.value);
    }
  }

  const guestConversationsKey = `${WORKSPACE_PREFIX}guest:conversations`;
  const guestConversations = await storage.get(guestConversationsKey);
  let conversations = [];
  try {
    if (guestConversations?.value) conversations = JSON.parse(guestConversations.value);
  } catch {
    throw new Error("Legacy conversation list is invalid; migration was not completed.");
  }

  for (const conversation of conversations) {
    if (!conversation?.id) continue;
    const legacyMessageKey = keys.conversationMessagesKey(conversation.id);
    const guestMessageKey = `${WORKSPACE_PREFIX}guest:conversation:${conversation.id}`;
    const [legacy, existing] = await Promise.all([
      storage.get(legacyMessageKey),
      storage.get(guestMessageKey),
    ]);
    if ((existing?.value === undefined || existing?.value === null) &&
        legacy?.value !== undefined && legacy?.value !== null) {
      await storage.set(guestMessageKey, legacy.value);
    }
  }

  const legacyMessages = await storage.get(keys.legacyMessages);
  if (legacyMessages?.value !== undefined && legacyMessages?.value !== null) {
    const guestLegacyMessages = `${WORKSPACE_PREFIX}guest:messages`;
    const existing = await storage.get(guestLegacyMessages);
    if (existing?.value === undefined || existing?.value === null) {
      await storage.set(guestLegacyMessages, legacyMessages.value);
    }
  }

  await storage.set(markerKey, "true");
  return { migrated: true, alreadyComplete: false };
}
