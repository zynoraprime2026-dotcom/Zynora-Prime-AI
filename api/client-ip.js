import { isIP } from "node:net";

// Vercel documents x-real-ip as the platform-derived client IP.
// Do not trust an arbitrary client-supplied X-Forwarded-For chain here.
export function getClientIp(req) {
  const value = req?.headers?.["x-real-ip"];
  if (typeof value !== "string") return null;
  const ip = value.trim();
  return isIP(ip) ? ip : null;
}
