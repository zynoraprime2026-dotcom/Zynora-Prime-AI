# Zynora-Prime-AI
Zynora Prime is a fast, modern AI chatbot with real-time streaming replies, multiple saved conversations, document upload, and a lite/data-saver mode built for users on slower or costlier mobile connections. Crafted with Claude, powered by Gemini 2.5 Flash with real-time Google Search grounding. Built with React.

## Security

- The AI provider key lives only in Vercel server-side environment variables (`GEMINI_API_KEY`) — the browser never sees it.
- Optional strict auth: set `REQUIRE_CHAT_AUTH=true` in Vercel to require a valid signed-in Supabase session before the chat endpoint will spend AI quota. Guests (local-mode users) can still use the app with the flag off.

## Free tier

The browser maintains a local counter for the free-tier display and convenience guard. It is not a security boundary and can be reset by the user. When the server quota is configured and enabled as described below, the server-side limit is authoritative; changing the browser constant does not disable that server control.

## Server-enforced usage protection (ZP-M01)

The server-side daily quota is deliberately opt-in until the matching Supabase migration and Vercel secrets are configured. To enable it safely:

1. Review `supabase-chat-usage.sql` against the target Supabase project's existing schema before applying it.
2. Apply `supabase-chat-usage.sql` to the Supabase project used by this deployment.
3. In Vercel, configure `SUPABASE_SERVICE_ROLE_KEY` using the project's server-only service-role secret. Never add this key to a `VITE_*` variable or frontend code.
4. Configure `QUOTA_HASH_SECRET` as a long, random secret used to HMAC-hash user IDs / guest IP addresses before storage.
5. Set `ENFORCE_SERVER_QUOTA=true` and redeploy the preview.
6. Keep `REQUIRE_CHAT_AUTH` independent: it controls whether guests may chat; the quota applies to guests and signed-in users when enabled.

The quota table is stored in the non-exposed `private` schema. The RPC remains in `public` because the server calls it through Supabase's PostgREST `/rpc` endpoint; it uses `SECURITY INVOKER`, and execution is revoked from `PUBLIC`, `anon`, and `authenticated`, then granted only to `service_role`. The service role receives only the schema/table privileges required by the function. Never expose its key to the browser.

The current server quota is 20 requests per UTC day per signed-in user, or per guest IP. The quota is consumed before the Gemini request is sent, so a request that passes the quota check may count even if the AI provider later fails; this prevents unlimited retry attempts from bypassing the daily request budget. On Vercel, guest identity is read only from the platform-provided `x-real-ip` header and validated as an IPv4/IPv6 address; the function deliberately does not fall back to an arbitrary `x-forwarded-for` value. If the trusted header is missing or malformed, quota enforcement fails closed rather than accepting a caller-supplied identity. Vercel documents `x-real-ip` as the client IP header and documents that its forwarded IP header is overwritten to prevent spoofing. The database stores only a keyed hash, not the raw IP or user ID. The endpoint fails closed with HTTP 503 if quota protection is enabled but unavailable. Guest IP quotas can group people behind the same carrier NAT or shared network, and users with changing IPs may receive different guest buckets; authenticated quotas are per account. The client-side counter remains a convenience display, not the security boundary.

Do not enable the flag in production until the migration, secrets, preview tests, and usage behavior have been verified.
