import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./constants.js";

export async function supabaseSignUp(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.msg || data.error || "Sign up failed.");
  return data; // has access_token/refresh_token if email confirmation is off; otherwise just a user record
}

export async function supabaseSignIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.msg || "Login failed.");
  return data; // { access_token, refresh_token, expires_in, user }
}

export async function supabaseRefreshSession(refreshToken) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error("Session refresh failed.");
  return data;
}

// ---------- Cloud sync (Supabase REST/PostgREST) ----------
// These read/write the `conversations` and `messages` tables directly
// via Supabase's auto-generated REST API — no SDK needed. Row Level
// Security (set up in the SQL migration) means these calls can only
// ever see/modify the signed-in user's own rows, enforced by the
// database itself, not by anything in this client code.
function cloudHeaders(session) {
  if (!session?.accessToken || !session?.userId) throw new Error("A valid signed-in session is required for cloud sync.");
  return {
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${session.accessToken}`,
  };
}

export async function fetchCloudConversations(session) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/conversations?user_id=eq.${encodeURIComponent(session.userId)}&select=*&order=updated_at.desc`, {
    headers: cloudHeaders(session),
  });
  if (!res.ok) throw new Error("Failed to fetch conversations");
  return res.json();
}

export async function fetchCloudMessages(session, conversationId) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/messages?conversation_id=eq.${encodeURIComponent(conversationId)}&user_id=eq.${encodeURIComponent(session.userId)}&select=*&order=id.asc`,
    { headers: cloudHeaders(session) }
  );
  if (!res.ok) throw new Error("Failed to fetch messages");
  return res.json();
}

// Upsert (via Prefer: resolution=merge-duplicates) so this works for
// both a brand new conversation and updating an existing one's title.
export async function cloudUpsertConversation(session, conv) {
  await fetch(`${SUPABASE_URL}/rest/v1/conversations`, {
    method: "POST",
    headers: { ...cloudHeaders(session), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      id: conv.id,
      user_id: session.userId,
      title: conv.title,
      updated_at: new Date(conv.updatedAt).toISOString(),
    }),
  }).catch(() => {}); // best-effort — local storage remains the source of truth if this fails
}

// Append-only cloud sync. Existing rows are never deleted or rewritten here.
// The remote message sequence must be a prefix of the local sequence; if it
// diverges, stop and surface a conflict rather than silently losing history.
const messageSyncQueues = new Map();

function normalizeCloudMessage(message) {
  return {
    role: message.role,
    content: message.content || "",
    attachment_name: message.attachment_name ?? message.attachmentName ?? null,
    attachment_text: message.attachment_text ?? message.attachmentText ?? null,
  };
}

function sameCloudMessage(left, right) {
  const a = normalizeCloudMessage(left);
  const b = normalizeCloudMessage(right);
  return a.role === b.role && a.content === b.content &&
    a.attachment_name === b.attachment_name && a.attachment_text === b.attachment_text;
}

function cloudMessageToLocal(message) {
  return {
    role: message.role,
    content: message.content || "",
    ...(message.attachment_name ?? message.attachmentName
      ? {
          attachmentName: message.attachment_name ?? message.attachmentName,
          attachmentText: message.attachment_text ?? message.attachmentText ?? null,
        }
      : {}),
  };
}

// Reconcile two ordered histories without discarding either side's unique turns.
// A prefix relationship is safe to resolve; divergent histories require review.
export function reconcileCloudMessages(localMessages, cloudMessages) {
  const local = Array.isArray(localMessages) ? localMessages : [];
  const cloud = Array.isArray(cloudMessages) ? cloudMessages : [];
  const sharedLength = Math.min(local.length, cloud.length);

  for (let index = 0; index < sharedLength; index += 1) {
    if (!sameCloudMessage(local[index], cloud[index])) {
      return { messages: local, status: "conflict" };
    }
  }

  if (cloud.length > local.length) {
    return { messages: cloud.map(cloudMessageToLocal), status: "cloud-ahead" };
  }
  if (local.length > cloud.length) {
    return { messages: local, status: "local-ahead" };
  }
  return { messages: local, status: "current" };
}

export async function cloudSyncMessages(session, conversationId, messages) {
  const queueKey = `${session?.userId || "guest"}:${conversationId}`;
  const previous = messageSyncQueues.get(queueKey) || Promise.resolve();
  const current = previous.catch(() => {}).then(async () => {
    const headers = cloudHeaders(session);
    const query = `conversation_id=eq.${encodeURIComponent(conversationId)}&user_id=eq.${encodeURIComponent(session.userId)}&select=role,content,attachment_name,attachment_text&order=id.asc`;
    const remoteResponse = await fetch(`${SUPABASE_URL}/rest/v1/messages?${query}`, { headers });
    if (!remoteResponse.ok) throw new Error("Cloud backup couldn't be checked. Your local conversation is safe.");
    const remoteMessages = await remoteResponse.json();
    const localMessages = messages
      .filter((message) => message.content !== "")
      .map(normalizeCloudMessage);

    const sharedLength = Math.min(remoteMessages.length, localMessages.length);
    for (let index = 0; index < sharedLength; index += 1) {
      if (!sameCloudMessage(remoteMessages[index], localMessages[index])) {
        throw new Error("Cloud conversation differs from this device. No cloud messages were changed; review is needed before syncing.");
      }
    }

    // A longer remote history may reflect another device's newer messages.
    // Never truncate it to match a shorter local snapshot.
    if (remoteMessages.length >= localMessages.length) {
      return { synced: false, reason: remoteMessages.length > localMessages.length ? "cloud-ahead" : "already-current" };
    }

    const additions = localMessages.slice(remoteMessages.length).map((message) => ({
      conversation_id: conversationId,
      user_id: session.userId,
      ...message,
    }));
    if (additions.length === 0) return { synced: false, reason: "already-current" };

    const insertResponse = await fetch(`${SUPABASE_URL}/rest/v1/messages`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify(additions),
    });
    if (!insertResponse.ok) throw new Error("Cloud backup couldn't save the latest messages. Your local conversation is safe.");
    return { synced: true, added: additions.length };
  });
  messageSyncQueues.set(queueKey, current);
  try {
    return await current;
  } finally {
    if (messageSyncQueues.get(queueKey) === current) messageSyncQueues.delete(queueKey);
  }
}

export async function cloudDeleteConversation(session, id) {
  // Messages cascade-delete automatically (foreign key ON DELETE CASCADE).
  await fetch(`${SUPABASE_URL}/rest/v1/conversations?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(session.userId)}`, {
    method: "DELETE",
    headers: cloudHeaders(session),
  }).catch(() => {});
}
