# Zynora-Prime-AI
Zynora Prime is a fast, modern AI chatbot with real-time streaming replies, multiple saved conversations, document upload, and a lite/data-saver mode built for users on slower or costlier mobile connections. Crafted with Claude, powered by Gemini 2.5 Flash with real-time Google Search grounding. Built with React.

## Security

- The AI provider key lives only in Vercel server-side environment variables (`GEMINI_API_KEY`) — the browser never sees it.
- Optional strict auth: set `REQUIRE_CHAT_AUTH=true` in Vercel to require a valid signed-in Supabase session before the chat endpoint will spend AI quota. Guests (local-mode users) can still use the app with the flag off.

## Free tier

The browser maintains a local counter for the free-tier display and convenience guard. It is not a security boundary and can be reset by the user. When the server quota is configured and enabled as described below, the server-side limit is authoritative; changing the browser constant does not disable that server control.


## Server-enforced usage protection (ZP-M01)

The server-side daily quota is deliberately opt-in until the matching Supabase migration and Vercel secrets are configured. To enable it safely:

1. Apply `supabase-chat-usage.sql` to the Supabase project used by this deployment.
2. In Vercel, configure `SUPABASE_SERVICE_ROLE_KEY` using the project's server-only service-role secret. Never add this key to a `VITE_*` variable or frontend code.
3. Configure `QUOTA_HASH_SECRET` as a long, random secret used to HMAC-hash user IDs / guest IP addresses before storage.
4. Set `ENFORCE_SERVER_QUOTA=true` and redeploy the preview.
5. Keep `REQUIRE_CHAT_AUTH` independent: it controls whether guests may chat; the quota applies to guests and signed-in users when enabled.

The current server quota is 20 requests per UTC day per signed-in user, or per guest IP. The database stores only a keyed hash, not the raw IP or user ID. The endpoint fails closed with HTTP 503 if quota protection is enabled but unavailable. The client-side counter remains a convenience display, not the security boundary.

Do not enable the flag in production until the migration, secrets, preview tests, and usage behavior have been verified.
