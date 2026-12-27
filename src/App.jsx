import { useState, useRef, useEffect, useMemo } from "react";

import {
  CONVERSATIONS_KEY,
  ACTIVE_CONVERSATION_KEY,
  SETTINGS_KEY,
  LEGACY_MESSAGES_KEY,
  conversationMessagesKey,
  WHATSAPP_FEEDBACK_NUMBER,
  SESSION_KEY,
  PALETTES,
  DAILY_FREE_MESSAGE_LIMIT,
  recordUsage,
  usageSummary,
  speechLocaleFor,
} from "./lib/constants";
import {
  supabaseSignUp,
  supabaseSignIn,
  supabaseRefreshSession,
  fetchCloudConversations,
  fetchCloudMessages,
  cloudUpsertConversation,
  cloudSyncMessages,
  reconcileCloudMessages,
  cloudDeleteConversation,
} from "./lib/supabase";
import { genConversationId, deriveTitle } from "./lib/utils";
import { createWorkspaceStorage, migrateLegacyGuestWorkspace, workspaceIdFor } from "./lib/workspace-storage";
import { friendlyChatError, streamClaudeAPI } from "./lib/api";
import { speakText, stopSpeaking } from "./lib/voice";
import { getStyles } from "./lib/styles";

import { Header } from "./components/Header.jsx";
import { ChatArea } from "./components/ChatArea.jsx";
import { InputBar } from "./components/InputBar.jsx";
import { Sidebar } from "./components/Sidebar.jsx";
import { AuthScreen } from "./components/AuthScreen.jsx";
import { SettingsPanel } from "./components/SettingsPanel.jsx";
import { GlobalStyles } from "./components/GlobalStyles.jsx";

// ============================================================
// ZYNORA PRIME — v1
// A real-time AI chatbot: responsive layout, live AI API calls (via a
// serverless proxy), local persistence (including multiple saved
// chats and cloud sync), copy/regenerate/edit, error handling with
// retry, image/document attach, web search grounding, and a settings
// panel (theme, profile name, data saver, language, install, etc.)
//
// This file is just the top-level orchestration component. Everything
// else — API calls, storage helpers, styles, and every presentational
// component — lives in ./lib and ./components, split out specifically
// so no single file update is ever unmanageably large again.
// ============================================================

export default function ZynoraPrime() {
  // All saved conversations, as lightweight metadata (not their messages —
  // those load on demand for whichever one is active).
  const [conversations, setConversations] = useState([]);
  // Keep async bootstrap work aligned with the latest rendered conversation list.
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  // id of the conversation currently shown in the chat area
  const [activeId, setActiveId] = useState(null);
  // Message history for the active conversation only:
  // [{ role: "user" | "assistant", content: string, streaming?: boolean }]
  const [messages, setMessages] = useState([]);
  const latestMessagesRef = useRef(messages);
  latestMessagesRef.current = messages;
  const latestActiveIdRef = useRef(activeId);
  latestActiveIdRef.current = activeId;
  // A newer chat selection invalidates any slower, earlier storage read.
  const conversationSwitchRequestRef = useRef(0);
  // Current text in the input box
  const [input, setInput] = useState("");
  // "idle" while waiting for user input, "streaming" while a reply is arriving
  const [status, setStatus] = useState("idle");
  // True once the initial load from storage finishes, so we don't
  // overwrite saved history/settings with the empty initial state.
  const [loaded, setLoaded] = useState(false);
  const [workspaceLoadError, setWorkspaceLoadError] = useState(null);
  const [workspaceLoadAttempt, setWorkspaceLoadAttempt] = useState(0);
  // { message: string, retry: () => void } | null
  const [error, setError] = useState(null);
  // "dark" | "light"
  const [theme, setTheme] = useState("light");
  // Display name shown in the settings panel / greeting. Optional.
  const [profileName, setProfileName] = useState("");
  // Whether the settings panel is open
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Whether the chat-list sidebar is open
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // A document attached but not yet sent: { name, text } | null. Cleared
  // once the message carrying it is sent.
  const [pendingAttachment, setPendingAttachment] = useState(null);
  // Transient error from a failed file read/attach — separate from the
  // API `error` state since it has no "retry the request" meaning.
  const [attachError, setAttachError] = useState(null);
  // When on: shorter replies and no web font download, for people on
  // expensive or slow mobile data.
  const [dataSaver, setDataSaver] = useState(false);
  // "auto" (match whatever language the person writes in) or a fixed
  // language code the assistant should always reply in.
  const [replyLanguage, setReplyLanguage] = useState("auto");

  // ---------- Talk Mode (hands-free voice conversation) ----------
  // Mic listens while idle → the spoken sentence is sent automatically →
  // the reply is read aloud → mic reopens. ttsSpeaking gates the mic so
  // recognition never hears the app's own voice.
  const [talkMode, setTalkMode] = useState(false);
  const [ttsSpeaking, setTtsSpeaking] = useState(false);
  const spokenReplyRef = useRef(true);

  function toggleTalkMode() {
    const next = !talkMode;
    setTalkMode(next);
    if (next) {
      // Turning Talk Mode on shouldn't read out old chat history —
      // only replies that arrive from now on.
      spokenReplyRef.current = true;
    } else {
      stopSpeaking();
      setTtsSpeaking(false);
    }
  }

  // When a streamed reply completes, read it aloud (Talk Mode only).
  useEffect(() => {
    if (!talkMode || status !== "idle" || spokenReplyRef.current) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant" || !last.content) return;
    spokenReplyRef.current = true;
    setTtsSpeaking(true);
    speakText(last.content, speechLocaleFor(replyLanguage)).then(() => {
      setTtsSpeaking(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, messages, talkMode]);

  // Leaving the page must never leave a voice playing.
  useEffect(() => {
    return () => stopSpeaking();
  }, []);
  // Tracks actual network connectivity so a send attempt while offline
  // can fail fast with a clear message instead of hanging on a timeout,
  // and so a reconnect can automatically retry the last failed request.
  const [isOnline, setIsOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine
  );

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
    }
    function handleOffline() {
      setIsOnline(false);
    }
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  // ---- Install to home screen ----
  // Chrome/Android fires "beforeinstallprompt" and lets us trigger the
  // native install dialog on demand. Safari/iOS never fires this event
  // at all — there's no programmatic install API there, so instead we
  // detect iOS and show manual "Share → Add to Home Screen" instructions.
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const [isInstalled, setIsInstalled] = useState(
    typeof window !== "undefined" &&
      (window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true)
  );
  const isIOS =
    typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

  useEffect(() => {
    function handleBeforeInstallPrompt(e) {
      e.preventDefault(); // stop the browser's default mini-banner; we show our own button instead
      setInstallPromptEvent(e);
    }
    function handleInstalled() {
      setIsInstalled(true);
      setInstallPromptEvent(null);
    }
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  async function handleInstallClick() {
    if (!installPromptEvent) return;
    installPromptEvent.prompt();
    await installPromptEvent.userChoice;
    // Whether they accepted or dismissed, this specific prompt event
    // can only be used once — clear it either way.
    setInstallPromptEvent(null);
  }

  // When the connection comes back after an offline-caused error, retry
  // automatically rather than making the person notice and tap Retry
  // themselves. autoRetriedErrorRef prevents retrying the same error
  // object twice if this effect re-runs for an unrelated reason.
  const autoRetriedErrorRef = useRef(null);
  useEffect(() => {
    if (isOnline && error?.isOffline && autoRetriedErrorRef.current !== error) {
      autoRetriedErrorRef.current = error;
      error.retry();
    }
  }, [isOnline, error]);

  // ---- Account (Supabase auth) — separate from chat presentation.
  // Each identity loads its own local workspace; signed-in workspaces also
  // bootstrap from that account's cloud copy before cloud writes are enabled.
  // { accessToken, refreshToken, expiresAt, userId, email } | null
  const [session, setSession] = useState(null);
  // Async cloud work may finish after logout or account replacement. Keep the
  // exact session object current so stale completions cannot update this UI.
  const currentSessionRef = useRef(session);
  currentSessionRef.current = session;
  const [authRestored, setAuthRestored] = useState(false);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState(null);
  const workspaceStorage = useMemo(() => createWorkspaceStorage(window.storage, session), [session?.userId]);
  const [authScreenOpen, setAuthScreenOpen] = useState(false);
  const [authMode, setAuthMode] = useState("login"); // "login" | "signup"
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [authNotice, setAuthNotice] = useState(null); // e.g. "check your email to confirm"

  // Restore a saved session on mount, refreshing it first if it's
  // expired (access tokens are short-lived; refresh tokens last much
  // longer, so this is normal and doesn't require logging in again).
  useEffect(() => {
    async function restoreSession() {
      try {
        const result = await window.storage.get(SESSION_KEY);
        if (!result?.value) return;
        const saved = JSON.parse(result.value);
        if (Date.now() < saved.expiresAt - 60000) {
          setSession(saved);
        } else {
          const refreshed = await supabaseRefreshSession(saved.refreshToken);
          const next = {
            accessToken: refreshed.access_token,
            refreshToken: refreshed.refresh_token,
            expiresAt: Date.now() + refreshed.expires_in * 1000,
            userId: refreshed.user.id,
            email: refreshed.user.email,
          };
          setSession(next);
          window.storage.set(SESSION_KEY, JSON.stringify(next)).catch(() => {});
        }
      } catch {
        // No saved session, or refresh failed (e.g. revoked) — just stay
        // logged out rather than showing an error for something this routine.
        window.storage.delete(SESSION_KEY).catch(() => {});
      } finally {
        setAuthRestored(true);
      }
    }
    restoreSession();
  }, []);

  // Keep the session alive: schedule a refresh a minute before it expires,
  // rather than waiting for a request to fail and reacting after the fact.
  useEffect(() => {
    if (!session) return;
    const msUntilRefresh = session.expiresAt - Date.now() - 60000;
    const timer = setTimeout(async () => {
      // A refresh already in flight must not replace a newer login/session.
      if (currentSessionRef.current !== session) return;
      try {
        const refreshed = await supabaseRefreshSession(session.refreshToken);
        if (currentSessionRef.current !== session) return;
        const next = {
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token,
          expiresAt: Date.now() + refreshed.expires_in * 1000,
          userId: refreshed.user.id,
          email: refreshed.user.email,
        };
        setSession(next);
        window.storage.set(SESSION_KEY, JSON.stringify(next)).catch(() => {});
      } catch {
        // A failed refresh for an old session must not sign out a newer one.
        if (currentSessionRef.current !== session) return;
        // Refresh token expired or was revoked — sign out cleanly instead
        // of leaving a broken session sitting around.
        setLoaded(false);
        setLoadedWorkspaceId(null);
        setSession(null);
        cloudSyncedUserRef.current = null;
        window.storage.delete(SESSION_KEY).catch(() => {});
      }
    }, Math.max(msUntilRefresh, 0));
    return () => clearTimeout(timer);
  }, [session]);

  // Pull only this account's cloud conversations into its isolated local workspace.
  // Guest conversations are never silently imported into a new account.
  const cloudSyncedUserRef = useRef(null);
  // Cloud writes stay paused until this account's initial cloud bootstrap has completed.
  const [cloudReadyUserId, setCloudReadyUserId] = useState(null);
  const [cloudBootstrapAttempt, setCloudBootstrapAttempt] = useState(0);
  useEffect(() => {
    if (!session || !loaded || loadedWorkspaceId !== workspaceIdFor(session)) return;
    if (cloudSyncedUserRef.current === session.userId) return;
    cloudSyncedUserRef.current = session.userId;
    setCloudReadyUserId(null);
    let cancelled = false;
    let completed = false;

    async function bootstrapCloudSync() {
      try {
        const cloudConvs = await fetchCloudConversations(session);
        if (cancelled) return;
        const localIds = new Set(conversations.map((conversation) => conversation.id));
        const restoredConversations = [];
        let hasHistoryConflict = false;

        // Reconcile every cloud conversation, not just conversations missing locally.
        // Only prefix-compatible histories are merged; divergent histories stay local
        // and are reported for review rather than silently overwriting either copy.
        for (const conversation of cloudConvs) {
          const cloudMsgs = await fetchCloudMessages(session, conversation.id);
          if (cancelled) return;

          let localMsgs = [];
          try {
            const localResult = await workspaceStorage.get(conversationMessagesKey(conversation.id));
            if (localResult?.value) {
              localMsgs = JSON.parse(localResult.value);
              if (!Array.isArray(localMsgs)) {
                throw new Error("Invalid local conversation history");
              }
            }
          } catch {
            throw new Error("Local conversation history couldn't be read safely.");
          }
          if (cancelled) return;

          const reconciled = reconcileCloudMessages(localMsgs, cloudMsgs);
          if (reconciled.status === "cloud-ahead") {
            await workspaceStorage.set(
              conversationMessagesKey(conversation.id),
              JSON.stringify(reconciled.messages)
            );
            if (cancelled) return;
            if (latestActiveIdRef.current === conversation.id) setMessages(reconciled.messages);
          } else if (reconciled.status === "conflict") {
            hasHistoryConflict = true;
          }

          if (!localIds.has(conversation.id)) {
            restoredConversations.push({
              id: conversation.id,
              title: conversation.title,
              updatedAt: new Date(conversation.updated_at).getTime(),
              manuallyTitled: true,
            });
          }
        }

        if (cancelled) return;
        if (restoredConversations.length > 0) {
          // Persist restored metadata before enabling cloud writes. If the list
          // changes while storage is pending, merge against the newer rendered
          // list and retry rather than overwriting a conversation created meanwhile.
          let base = conversationsRef.current;
          let merged = [];
          let persisted = false;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            merged = [
              ...base,
              ...restoredConversations.filter(
                (restored) => !base.some((existing) => existing.id === restored.id)
              ),
            ];
            await workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(merged));
            if (cancelled) return;
            const latest = conversationsRef.current;
            if (latest === base) {
              persisted = true;
              break;
            }
            base = latest;
          }
          if (!persisted) {
            throw new Error("Conversation metadata changed during cloud bootstrap.");
          }
          setConversations(merged);
        }
        if (hasHistoryConflict) {
          setError({
            message: "One or more conversations differ between this device and the cloud. Both copies were preserved; review is needed before those conversations can sync."
          });
        }
        if (!cancelled) {
          completed = true;
          setCloudReadyUserId(session.userId);
        }
      } catch {
        if (!cancelled) {
          cloudSyncedUserRef.current = null;
          setCloudReadyUserId(null);
          setError({
            message: "Cloud sync is temporarily unavailable. Your conversations remain saved on this device.",
            retry: () => {
              setError(null);
              setCloudBootstrapAttempt((attempt) => attempt + 1);
            },
          });
        }
      }
    }

    bootstrapCloudSync();
    return () => {
      cancelled = true;
      // A session refresh can replace the session object while this user's
      // bootstrap is still running. Release the in-flight marker so the new
      // effect can retry instead of leaving cloud writes paused indefinitely.
      if (!completed && cloudSyncedUserRef.current === session.userId) {
        cloudSyncedUserRef.current = null;
      }
    };
  }, [session, loaded, loadedWorkspaceId, cloudBootstrapAttempt]);

  async function handleAuthSubmit(email, password) {
    setAuthError(null);
    setAuthNotice(null);
    setAuthSubmitting(true);
    try {
      if (authMode === "signup") {
        const data = await supabaseSignUp(email, password);
        if (data.access_token) {
          // Email confirmation is off — signed in immediately.
          const next = {
            accessToken: data.access_token,
            refreshToken: data.refresh_token,
            expiresAt: Date.now() + data.expires_in * 1000,
            userId: data.user.id,
            email: data.user.email,
          };
          conversationSwitchRequestRef.current += 1;
          setLoaded(false);
          setLoadedWorkspaceId(null);
          cloudSyncedUserRef.current = null;
          setSession(next);
          window.storage.set(SESSION_KEY, JSON.stringify(next)).catch(() => {});
          setAuthScreenOpen(false);
        } else {
          // Email confirmation is on — no session yet until they click the link.
          setAuthNotice("Account created. Check your email to confirm before logging in.");
          setAuthMode("login");
        }
      } else {
        const data = await supabaseSignIn(email, password);
        const next = {
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          expiresAt: Date.now() + data.expires_in * 1000,
          userId: data.user.id,
          email: data.user.email,
        };
        conversationSwitchRequestRef.current += 1;
        setLoaded(false);
        setLoadedWorkspaceId(null);
        cloudSyncedUserRef.current = null;
        setSession(next);
        window.storage.set(SESSION_KEY, JSON.stringify(next)).catch(() => {});
        setAuthScreenOpen(false);
      }
    } catch (err) {
      setAuthError(err.message || "Something went wrong. Please try again.");
    } finally {
      setAuthSubmitting(false);
    }
  }

  // Logout returns to the guest workspace without deleting account history.
  async function handleLogOut() {
    // Invalidate pending conversation reads before changing workspace identity.
    conversationSwitchRequestRef.current += 1;
    setLoaded(false);
    setLoadedWorkspaceId(null);
    setSession(null);
    setMessages([]);
    setConversations([]);
    setActiveId(null);
    setError(null);
    cloudSyncedUserRef.current = null;
    await window.storage.delete(SESSION_KEY).catch(() => {});
  }

  const palette = PALETTES[theme];
  // getStyles() builds a fairly large object of style tokens — memoize
  // it so that only a theme change triggers a rebuild, not every
  // keystroke or message update.
  const styles = useMemo(() => getStyles(palette), [theme]);

  // Load the active identity's workspace after auth restoration and on every account change.
  useEffect(() => {
    if (!authRestored) return;
    let cancelled = false;

    async function load() {
      setLoaded(false);
      setWorkspaceLoadError(null);
      const owner = workspaceIdFor(session);
      try {
        const result = await window.storage.get(SETTINGS_KEY);
        if (result?.value) {
          const saved = JSON.parse(result.value);
          if (saved.theme) setTheme(saved.theme);
          if (saved.profileName) setProfileName(saved.profileName);
          if (typeof saved.dataSaver === "boolean") setDataSaver(saved.dataSaver);
          if (saved.replyLanguage) setReplyLanguage(saved.replyLanguage);
        }
      } catch {
        // Preferences are optional; defaults remain usable.
      }

      if (!session) {
        try {
          await migrateLegacyGuestWorkspace(window.storage, {
            conversations: CONVERSATIONS_KEY,
            activeConversation: ACTIVE_CONVERSATION_KEY,
            legacyMessages: LEGACY_MESSAGES_KEY,
            conversationMessagesKey,
          });
        } catch {
          if (!cancelled) setError({ message: "Some older local conversations could not be migrated. Their original data has been preserved." });
        }
      }

      let convList = [];
      try {
        const result = await workspaceStorage.get(CONVERSATIONS_KEY);
        if (result?.value) {
          convList = JSON.parse(result.value);
          if (!Array.isArray(convList)) throw new Error("Invalid conversation list");
        }
      } catch {
        if (!cancelled) setWorkspaceLoadError("Saved conversations couldn't be read safely. Your existing data has been left untouched.");
        return;
      }

      let active = null;
      try {
        const result = await workspaceStorage.get(ACTIVE_CONVERSATION_KEY);
        if (result?.value) {
          active = JSON.parse(result.value);
          if (typeof active !== "string") throw new Error("Invalid active conversation pointer");
        }
      } catch {
        if (!cancelled) setWorkspaceLoadError("Your saved active-conversation setting couldn't be read safely. Your existing data has been left untouched.");
        return;
      }

      if (convList.length === 0) {
        let legacyMessages = [];
        if (!session) {
          try {
            const result = await workspaceStorage.get(LEGACY_MESSAGES_KEY);
            if (result?.value) {
              legacyMessages = JSON.parse(result.value);
              if (!Array.isArray(legacyMessages)) throw new Error("Invalid legacy message history");
            }
          } catch {
            if (!cancelled) setWorkspaceLoadError("An older conversation couldn't be read safely. Its original data has been left untouched.");
            return;
          }
        }
        const id = genConversationId();
        convList = [{ id, title: deriveTitle(legacyMessages), updatedAt: Date.now() }];
        active = id;
        try {
          // Persist the initial workspace before marking it loaded. If any write
          // fails, keep the loading gate closed so autosave cannot overwrite the
          // workspace with a partially initialized empty state.
          await workspaceStorage.set(conversationMessagesKey(id), JSON.stringify(legacyMessages));
          await workspaceStorage.set(ACTIVE_CONVERSATION_KEY, JSON.stringify(active));
          await workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(convList));
        } catch {
          if (!cancelled) setWorkspaceLoadError("Your new workspace couldn't be saved completely. Existing data has been left untouched; please retry before continuing.");
          return;
        }
      } else if (!active || !convList.some((conversation) => conversation.id === active)) {
        active = convList[0].id;
      }

      let activeMessages = [];
      try {
        const result = await workspaceStorage.get(conversationMessagesKey(active));
        if (result?.value) {
          activeMessages = JSON.parse(result.value);
          if (!Array.isArray(activeMessages)) throw new Error("Invalid conversation history");
        }
      } catch {
        if (!cancelled) setWorkspaceLoadError("This conversation couldn't be read safely. Its saved history has been left untouched.");
        return;
      }

      if (cancelled) return;
      setConversations(convList);
      setActiveId(active);
      setMessages(activeMessages);
      setInput("");
      setPendingAttachment(null);
      setLoadedWorkspaceId(owner);
      setLoaded(true);
    }

    load();
    return () => { cancelled = true; };
  }, [authRestored, session?.userId, workspaceLoadAttempt]);

  // Save the active conversation's messages whenever they change, and
  // keep that conversation's title/timestamp in the list up to date
  // (the title only gets set once, from "New chat" to a snippet of the
  // first user message — later edits don't keep re-titling it).
  //
  // Skipped while status === "streaming": a streamed reply updates
  // `messages` on every single token, and writing to storage that often
  // both wastes calls and risks the storage rate limit on a long reply.
  // The final save happens naturally once streaming finishes and status
  // flips back to "idle".
  useEffect(() => {
    if (!loaded || !activeId || loadedWorkspaceId !== workspaceIdFor(session) || status === "streaming") return;
    // Base64 image data can be several MB per message — persisting that
    // to localStorage forever risks filling the browser's storage quota
    // entirely, which would silently break saving for every conversation,
    // not just the ones with images. `isImage` (a cheap boolean) is kept
    // so a reloaded image message still shows something sensible; the
    // heavy `imageData` only lives in memory for the current session.
    const messagesToStore = messages.map(({ imageData, ...rest }) => rest);
    workspaceStorage.set(conversationMessagesKey(activeId), JSON.stringify(messagesToStore)).catch(() => {});
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.id === activeId && !c.manuallyTitled
          ? { ...c, title: c.title === "New chat" ? deriveTitle(messages) : c.title, updatedAt: Date.now() }
          : c.id === activeId
          ? { ...c, updatedAt: Date.now() }
          : c
      );
      workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(updated)).catch(() => {});

      // Push to the cloud too, if signed in and online. Best-effort —
      // the local storage writes above are the actual safety net; this
      // just keeps the account's copy current when possible.
      if (session && isOnline && cloudReadyUserId === session.userId) {
        const activeConv = updated.find((c) => c.id === activeId);
        if (activeConv) {
          cloudUpsertConversation(session, activeConv);
          const syncSession = session;
          const syncConversationId = activeId;
          const syncMessagesSnapshot = messages;
          cloudSyncMessages(syncSession, syncConversationId, syncMessagesSnapshot)
            .then(async (result) => {
              if (result.reason !== "cloud-ahead") return;
              // Another device has appended turns. Fetch its complete ordered
              // history, then merge only if this exact local snapshot is still
              // current; otherwise the next save cycle will retry safely.
              const cloudMessages = await fetchCloudMessages(syncSession, syncConversationId);
              if (
                currentSessionRef.current !== syncSession ||
                latestActiveIdRef.current !== syncConversationId ||
                latestMessagesRef.current !== syncMessagesSnapshot
              ) return;

              const reconciled = reconcileCloudMessages(syncMessagesSnapshot, cloudMessages);
              if (reconciled.status === "cloud-ahead") {
                // Let the normal guarded save effect persist the merged state.
                // Avoid an async storage write here that could finish after a
                // newer local edit and replace it with this older snapshot.
                if (
                  currentSessionRef.current === syncSession &&
                  latestActiveIdRef.current === syncConversationId &&
                  latestMessagesRef.current === syncMessagesSnapshot
                ) {
                  setMessages(reconciled.messages);
                }
              } else if (reconciled.status === "conflict") {
                setError({ message: "This conversation changed on another device. Both histories are preserved; review is needed before syncing." });
              }
            })
            .catch((syncError) => {
              // A request from a previous login must not surface errors in a
              // different account's workspace after an account switch/logout.
              if (currentSessionRef.current !== syncSession) return;
              setError({ message: syncError.message || "Cloud backup couldn't be updated. Your local conversation remains saved." });
            });
        }
      }

      return updated;
    });
  }, [messages, loaded, loadedWorkspaceId, activeId, status, session, isOnline, workspaceStorage, cloudReadyUserId]);

  // Save settings (theme + profile name + data saver + reply language) whenever they change.
  useEffect(() => {
    if (!loaded) return;
    window.storage
      .set(SETTINGS_KEY, JSON.stringify({ theme, profileName, dataSaver, replyLanguage }))
      .catch(() => {});
  }, [theme, profileName, dataSaver, replyLanguage, loaded]);

  // Streams a reply into messages[index] one token at a time. Shared by
  // both sending a new message and regenerating an old one, so retry
  // logic and error handling only need to exist once. `apiHistory` is
  // what gets sent to the AI service; `index` is where the streamed reply lands
  // in the messages array (kept stable across the whole stream so
  // updates never race with re-renders).
  function runStream(apiHistory, index) {
    // Fail fast with a clear message instead of waiting on a fetch that's
    // just going to time out — and mark it isOffline so the reconnect
    // effect below knows it's safe to retry automatically.
    if (!navigator.onLine) {
      setStatus("idle");
      setMessages((prev) => {
        if (!prev[index]) return prev;
        const copy = [...prev];
        copy[index] = { ...copy[index], streaming: false };
        return copy;
      });
      setError({
        message: "You're offline. This will retry automatically once your connection returns.",
        isOffline: true,
        retry: () => {
          setMessages((prev) => {
            if (!prev[index]) return prev;
            const copy = [...prev];
            copy[index] = { role: "assistant", content: "", streaming: true };
            return copy;
          });
          runStream(apiHistory, index);
        },
      });
      return;
    }

    setStatus("streaming");
    setError(null);

    streamClaudeAPI(apiHistory, profileName, dataSaver, replyLanguage, (deltaText, sources) => {
      setMessages((prev) => {
        if (!prev[index]) return prev;
        const copy = [...prev];
        copy[index] = {
          ...copy[index],
          content: copy[index].content + deltaText,
          ...(sources && sources.length > 0 ? { sources } : {}),
        };
        return copy;
      });
    })
      .then(() => {
        setStatus("idle");
        setMessages((prev) => {
          if (!prev[index]) return prev;
          const copy = [...prev];
          copy[index] = { ...copy[index], streaming: false };
          return copy;
        });
      })
      .catch((err) => {
        setStatus("idle");
        // Mark whatever partial text arrived as no-longer-streaming rather
        // than discarding it — if the connection dropped mid-reply, the
        // user can still see what came through before hitting Retry.
        setMessages((prev) => {
          if (!prev[index]) return prev;
          const copy = [...prev];
          copy[index] = { ...copy[index], streaming: false };
          return copy;
        });
        setError({
          message: friendlyChatError(err, navigator.onLine),
          isOffline: !navigator.onLine,
          retry: () => {
            setMessages((prev) => {
              if (!prev[index]) return prev;
              const copy = [...prev];
              copy[index] = { role: "assistant", content: "", streaming: true };
              return copy;
            });
            runStream(apiHistory, index);
          },
        });
      });
  }

  // Core send used by both the text box and Talk Mode. Returns false
  // (without sending) if the message was empty or the free limit hit.
  function sendMessage(content, attachment) {
    if (!content && !attachment) return false;

    // Free-tier limit: after DAILY_FREE_MESSAGE_LIMIT messages in a day,
    // hold the message and point to the Mobile Money upgrade path.
    // Set the limit to 0 in constants.js to turn this off entirely.
    if (DAILY_FREE_MESSAGE_LIMIT > 0) {
      const { remaining } = usageSummary();
      if (remaining <= 0) {
        setError({
          message: `You've used today's ${DAILY_FREE_MESSAGE_LIMIT} free messages. To keep chatting, subscribe via Mobile Money — open Settings → Usage.`,
        });
        return false;
      }
    }
    recordUsage();

    let userMessage = { role: "user", content };
    if (attachment) {
      userMessage = {
        role: "user",
        content: content || (attachment.kind === "image" ? "What's in this image?" : "Please look at the attached document."),
        attachmentName: attachment.name,
        ...(attachment.kind === "image"
          ? {
              isImage: true, // small, cheap to persist — the heavy imageData below is not
              imageData: attachment.imageData,
              imageMimeType: attachment.imageMimeType,
            }
          : { attachmentText: attachment.text }),
      };
    }

    const nextMessages = [...messages, userMessage];
    const placeholderIndex = nextMessages.length; // where the streamed reply will land
    setMessages([...nextMessages, { role: "assistant", content: "", streaming: true }]);
    setInput("");
    setPendingAttachment(null);
    spokenReplyRef.current = false; // Talk Mode: this reply isn't read yet

    runStream(nextMessages, placeholderIndex);
    return true;
  }

  function handleSend() {
    sendMessage(input.trim(), pendingAttachment);
  }

  // Reads a .txt/.md file directly, extracts text from a .docx via
  // mammoth (loaded on demand — see note below), or encodes an image as
  // base64 for Gemini's vision input. PDFs aren't supported here — this
  // app runs client-side with no server, and reliable PDF text
  // extraction needs a library that isn't available in that
  // environment. Converting a PDF to .docx, .txt, or a photo of the
  // page first works around that.
  //
  // Honest tradeoff: image uploads work against this app's whole
  // data-saver philosophy — a photo is much heavier than any text file
  // we support. The size cap below (2.25MB) is deliberately tight to keep
  // that cost bounded, not just an arbitrary technical limit.
  const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"];
  const MAX_IMAGE_BYTES = 2.25 * 1024 * 1024;

  async function handleFileSelected(file) {
    setAttachError(null);
    const ext = file.name.split(".").pop().toLowerCase();
    const MAX_CHARS = 15000;

    if (IMAGE_EXTENSIONS.includes(ext)) {
      if (file.size > MAX_IMAGE_BYTES) {
        setAttachError("That image is too large (max 2.25MB) — try a smaller photo or a screenshot.");
        return;
      }
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("read failed"));
          reader.readAsDataURL(file);
        });
        // dataUrl looks like "data:image/png;base64,AAAA..." — Gemini
        // wants just the base64 portion, with the mime type separate.
        const base64 = dataUrl.split(",")[1];
        setPendingAttachment({
          name: file.name,
          kind: "image",
          imageData: base64,
          imageMimeType: file.type || `image/${ext === "jpg" ? "jpeg" : ext}`,
        });
      } catch {
        setAttachError("Couldn't read that image. Try a different one.");
      }
      return;
    }

    try {
      let text;
      if (ext === "txt" || ext === "md") {
        text = await file.text();
      } else if (ext === "docx") {
        // Imported dynamically, only when actually needed, rather than
        // as a static top-level import — a static import that fails to
        // resolve can block the entire app from loading, not just the
        // .docx feature. A dynamic import here fails locally instead.
        let mammoth;
        try {
          mammoth = (await import("mammoth")).default;
        } catch {
          setAttachError("Couldn't load the .docx reader. Try .txt or .md instead.");
          return;
        }
        const arrayBuffer = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer });
        text = result.value;
      } else if (ext === "pdf") {
        setAttachError("PDFs aren't supported yet — try converting to .docx, .txt, or a photo instead.");
        return;
      } else {
        setAttachError("Unsupported file type. Use .txt, .md, .docx, or an image.");
        return;
      }

      if (!text || !text.trim()) {
        setAttachError("Couldn't find any text in that file.");
        return;
      }

      const truncated = text.length > MAX_CHARS;
      setPendingAttachment({
        name: file.name,
        kind: "text",
        text: truncated ? text.slice(0, MAX_CHARS) + "\n\n[content truncated]" : text,
      });
    } catch {
      setAttachError("Couldn't read that file. It may be corrupted or password-protected.");
    }
  }

  function handleRegenerate(index) {
    const historyUpToPrompt = messages.slice(0, index);
    if (historyUpToPrompt.length === 0) return;

    setMessages((prev) => {
      const copy = [...prev];
      copy[index] = { role: "assistant", content: "", streaming: true };
      return copy;
    });

    runStream(historyUpToPrompt, index);
  }

  // Editing a past user message discards everything after it (the old
  // assistant reply and any later turns no longer make sense once the
  // prompt that led to them has changed) and streams a fresh reply,
  // same as sending a brand new message.
  function handleEditMessage(index, newContent) {
    const trimmed = newContent.trim();
    if (!trimmed) return;

    const editedMessage = { ...messages[index], content: trimmed };
    const nextMessages = [...messages.slice(0, index), editedMessage];
    const placeholderIndex = nextMessages.length;
    setMessages([...nextMessages, { role: "assistant", content: "", streaming: true }]);
    setError(null);

    runStream(nextMessages, placeholderIndex);
  }

  function handleClearChat() {
    setMessages([]);
    setError(null);
  }

  // Note: switching, creating, or deleting a conversation is disabled
  // (via `disabled={status !== "idle"}` on the Sidebar) whenever a reply
  // is streaming. A stream writes into `messages` by array index, not by
  // conversation id — if the active conversation changed mid-stream,
  // those writes would land in the new chat instead of the old one.
  // Blocking the switch is far simpler than teaching the stream to
  // detect and abort on a conversation change.

  function handleNewChat() {
    // A pending read for an older selection must never replace this new chat.
    conversationSwitchRequestRef.current += 1;
    const id = genConversationId();
    const newConv = { id, title: "New chat", updatedAt: Date.now() };
    setConversations((prev) => {
      const updated = [newConv, ...prev];
      workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(updated)).catch(() => {});
      return updated;
    });
    setActiveId(id);
    workspaceStorage.set(ACTIVE_CONVERSATION_KEY, JSON.stringify(id)).catch(() => {});
    setMessages([]);
    setInput("");
    setError(null);
    setSidebarOpen(false);
  }

  async function handleSwitchConversation(id) {
    // Every selection, including a tap on the already-active chat, invalidates
    // older reads. Otherwise a slow earlier selection could win after a newer one.
    const requestId = ++conversationSwitchRequestRef.current;
    if (id === activeId) {
      setSidebarOpen(false);
      return;
    }

    // Read first, then update the active ID and messages together. Updating
    // activeId before the read completes lets the autosave effect write the
    // previous conversation's messages under the newly selected ID.
    const owner = loadedWorkspaceId;
    let nextMessages = [];
    try {
      const result = await workspaceStorage.get(conversationMessagesKey(id));
      nextMessages = result?.value ? JSON.parse(result.value) : [];
      if (!Array.isArray(nextMessages)) {
        throw new Error("Invalid conversation history");
      }
    } catch {
      // Do not turn a failed read into an apparently empty conversation.
      if (
        requestId === conversationSwitchRequestRef.current &&
        loaded &&
        owner === loadedWorkspaceId &&
        owner === workspaceIdFor(session)
      ) {
        setError({ message: "This conversation couldn't be loaded. Your saved history was left unchanged; please try again." });
      }
      return;
    }

    // Ignore a late read if another chat was selected or the workspace changed.
    if (
      requestId !== conversationSwitchRequestRef.current ||
      !loaded ||
      owner !== loadedWorkspaceId ||
      owner !== workspaceIdFor(session)
    ) return;

    setActiveId(id);
    setMessages(nextMessages);
    workspaceStorage.set(ACTIVE_CONVERSATION_KEY, JSON.stringify(id)).catch(() => {});
    setInput("");
    setError(null);
    setSidebarOpen(false);
  }

  async function handleDeleteConversation(id) {
    const deletingActive = id === activeId;
    const owner = loadedWorkspaceId;
    let nextActive = null;
    let nextMessages = [];

    // Load the replacement chat before changing activeId. Otherwise the
    // autosave effect can briefly write the deleted chat's messages under
    // the replacement conversation ID.
    if (deletingActive) {
      const requestId = ++conversationSwitchRequestRef.current;
      const remaining = conversations.filter((conversation) => conversation.id !== id);
      nextActive = remaining[0]?.id || genConversationId();
      if (remaining.length > 0) {
        try {
          const result = await workspaceStorage.get(conversationMessagesKey(nextActive));
          nextMessages = result?.value ? JSON.parse(result.value) : [];
          if (!Array.isArray(nextMessages)) throw new Error("Invalid conversation history");
        } catch {
          if (
            requestId === conversationSwitchRequestRef.current &&
            owner === loadedWorkspaceId &&
            owner === workspaceIdFor(session) &&
            latestActiveIdRef.current === id
          ) {
            setError({ message: "The replacement conversation couldn't be loaded. Nothing was deleted; please try again." });
          }
          return;
        }
      }

      // A newer chat selection or account change wins over this pending delete.
      if (
        requestId !== conversationSwitchRequestRef.current ||
        !loaded ||
        owner !== loadedWorkspaceId ||
        owner !== workspaceIdFor(session) ||
        latestActiveIdRef.current !== id
      ) return;
    }

    const remaining = conversations.filter((conversation) => conversation.id !== id);
    workspaceStorage.delete(conversationMessagesKey(id)).catch(() => {});
    if (session) cloudDeleteConversation(session, id);

    if (remaining.length === 0) {
      // Always leave at least one conversation to land in.
      const fresh = [{ id: nextActive || genConversationId(), title: "New chat", updatedAt: Date.now() }];
      setConversations(fresh);
      workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(fresh)).catch(() => {});
      setActiveId(fresh[0].id);
      workspaceStorage.set(ACTIVE_CONVERSATION_KEY, JSON.stringify(fresh[0].id)).catch(() => {});
      setMessages([]);
    } else {
      setConversations(remaining);
      workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(remaining)).catch(() => {});
      if (deletingActive) {
        setActiveId(nextActive);
        workspaceStorage.set(ACTIVE_CONVERSATION_KEY, JSON.stringify(nextActive)).catch(() => {});
        setMessages(nextMessages);
      }
    }
    setError(null);
  }

  // Renaming sets a manual title and marks it so the auto-title-from-
  // first-message logic (in the save effect above) never overwrites it.
  function handleRenameConversation(id, newTitle) {
    const trimmed = newTitle.trim();
    if (!trimmed) return; // ignore attempts to rename to a blank title
    setConversations((prev) => {
      const updated = prev.map((c) =>
        c.id === id ? { ...c, title: trimmed, manuallyTitled: true } : c
      );
      workspaceStorage.set(CONVERSATIONS_KEY, JSON.stringify(updated)).catch(() => {});
      if (session) {
        const renamed = updated.find((c) => c.id === id);
        if (renamed) cloudUpsertConversation(session, renamed);
      }
      return updated;
    });
  }

  // Downloads the active conversation as a plain-text file the person
  // can keep or share outside the app.
  function handleExportChat() {
    const title = conversations.find((c) => c.id === activeId)?.title || "Zynora Prime chat";
    const lines = [`# ${title}`, ""];
    for (const m of messages) {
      const speaker = m.role === "user" ? "You" : "Zynora Prime";
      lines.push(`${speaker}:`, m.content, "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^\w\- ]/g, "").slice(0, 60) || "zynora-prime-chat"}.txt`;
    // Some browsers (Safari, several Android WebViews) only fire the
    // download if the anchor is actually attached to the document —
    // clicking a detached element silently does nothing there.
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Opens WhatsApp with a pre-filled subscribe message — the Mobile
  // Money upgrade path for the free tier. wa.me links need no API.
  function handleUpgrade() {
    const text =
      "Hi! I'd like to subscribe to Zynora Prime and pay via Mobile Money. Please share the MoMo number and details.";
    window.open(`https://wa.me/${WHATSAPP_FEEDBACK_NUMBER}?text=${encodeURIComponent(text)}`, "_blank");
  }

  // Opens WhatsApp with a pre-filled feedback message to a fixed number.
  // wa.me links work with no API, no approval, no cost — just a URL.
  function handleWhatsAppFeedback() {
    const text = "Hi! I have feedback about Zynora Prime:\n\n";
    window.open(`https://wa.me/${WHATSAPP_FEEDBACK_NUMBER}?text=${encodeURIComponent(text)}`, "_blank");
  }

  // Shares the current conversation via WhatsApp to whoever the person
  // picks (no fixed number — wa.me/?text= with no number lets the
  // WhatsApp app show its own contact picker).
  function handleShareChat() {
    const title = conversations.find((c) => c.id === activeId)?.title || "Zynora Prime chat";
    const lines = [`${title} — shared from Zynora Prime`, ""];
    for (const m of messages) {
      const speaker = m.role === "user" ? "You" : "Zynora Prime";
      lines.push(`${speaker}: ${m.content}`);
    }
    let text = lines.join("\n");
    // WhatsApp links get unreliable well before their technical URL
    // limit — long conversations are truncated with a clear note
    // rather than silently failing or getting cut off mid-sentence.
    const MAX_CHARS = 1800;
    if (text.length > MAX_CHARS) {
      text = text.slice(0, MAX_CHARS) + "\n\n[…conversation truncated for sharing]";
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
  }

  if (!loaded) {
    return (
      <div role="status" aria-live="polite" style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: palette.bg, color: palette.text, padding: 24, textAlign: "center" }}>
        <div>
          {workspaceLoadError ? (
            <>
              <p>{workspaceLoadError}</p>
              <button type="button" onClick={() => setWorkspaceLoadAttempt((attempt) => attempt + 1)}>
                Try again
              </button>
            </>
          ) : "Loading your workspace…"}
        </div>
      </div>
    );
  }

  return (
    <div style={styles.app}>
      <GlobalStyles palette={palette} dataSaver={dataSaver} />
      <Header
        styles={styles}
        isOnline={isOnline}
        status={status}
        onOpenSidebar={() => {
          setSettingsOpen(false);
          setSidebarOpen(true);
        }}
        onOpenSettings={() => {
          setSidebarOpen(false);
          setSettingsOpen(true);
        }}
      />
      <ChatArea
        styles={styles}
        messages={messages}
        status={status}
        error={error}
        onRegenerate={handleRegenerate}
        onEditMessage={handleEditMessage}
        onDismissError={() => setError(null)}
        profileName={profileName}
        dataSaver={dataSaver}
        replyLanguage={replyLanguage}
        onSuggestion={(text) => sendMessage(text, null)}
      />
      <InputBar
        styles={styles}
        input={input}
        setInput={setInput}
        status={status}
        onSend={handleSend}
        pendingAttachment={pendingAttachment}
        onRemoveAttachment={() => setPendingAttachment(null)}
        onFileSelected={handleFileSelected}
        attachError={attachError}
        onDismissAttachError={() => setAttachError(null)}
        replyLanguage={replyLanguage}
        talkMode={talkMode}
        talkListen={talkMode && status === "idle" && !ttsSpeaking}
        onToggleTalkMode={toggleTalkMode}
        onTalkTranscript={(text) => sendMessage(text, null)}
      />
      <Sidebar
        styles={styles}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        conversations={conversations}
        activeId={activeId}
        onSwitch={handleSwitchConversation}
        onNew={handleNewChat}
        onDelete={handleDeleteConversation}
        onRename={handleRenameConversation}
        disabled={status !== "idle"}
      />
      <SettingsPanel
        styles={styles}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        theme={theme}
        setTheme={setTheme}
        profileName={profileName}
        setProfileName={setProfileName}
        onClearChat={handleClearChat}
        onExportChat={handleExportChat}
        onShareChat={handleShareChat}
        onWhatsAppFeedback={handleWhatsAppFeedback}
        onUpgrade={handleUpgrade}
        hasMessages={messages.length > 0}
        dataSaver={dataSaver}
        setDataSaver={setDataSaver}
        replyLanguage={replyLanguage}
        setReplyLanguage={setReplyLanguage}
        session={session}
        onOpenAuth={(mode) => {
          setAuthMode(mode);
          setAuthError(null);
          setAuthNotice(null);
          setSettingsOpen(false);
          setAuthScreenOpen(true);
        }}
        onLogOut={handleLogOut}
        isInstalled={isInstalled}
        isIOS={isIOS}
        canInstall={!!installPromptEvent}
        onInstallClick={handleInstallClick}
      />
      <AuthScreen
        styles={styles}
        open={authScreenOpen}
        onClose={() => setAuthScreenOpen(false)}
        mode={authMode}
        setMode={setAuthMode}
        onSubmit={handleAuthSubmit}
        submitting={authSubmitting}
        error={authError}
        notice={authNotice}
      />
    </div>
  );
}

