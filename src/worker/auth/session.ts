import { SESSION_COOKIE, SESSION_TTL_DAYS } from "../../shared/config";

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateSessionId(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function generateId(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToHex(bytes)}`;
}

export function parseCookies(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function sessionCookieHeader(
  sessionId: string,
  secure: boolean,
): string {
  const maxAge = SESSION_TTL_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export async function ensureSession(
  db: D1Database,
  request: Request,
  secureCookie: boolean,
): Promise<{ sessionId: string; setCookie?: string }> {
  const cookies = parseCookies(request.headers.get("Cookie"));
  const existing = cookies[SESSION_COOKIE];
  const now = new Date().toISOString();

  if (existing && /^[a-f0-9]{64}$/.test(existing)) {
    const row = await db
      .prepare("SELECT id FROM sessions WHERE id = ?")
      .bind(existing)
      .first<{ id: string }>();
    if (row) {
      await db
        .prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?")
        .bind(now, existing)
        .run();
      return { sessionId: existing };
    }
  }

  const sessionId = generateSessionId();
  await db
    .prepare(
      "INSERT INTO sessions (id, created_at, last_seen_at) VALUES (?, ?, ?)",
    )
    .bind(sessionId, now, now)
    .run();

  return {
    sessionId,
    setCookie: sessionCookieHeader(sessionId, secureCookie),
  };
}
