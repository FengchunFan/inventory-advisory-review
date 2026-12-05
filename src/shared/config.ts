/** Central configuration for Inventory Advisory Review. */

export const DEFAULT_AI_MODEL =
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as const;

export const STALE_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // 7 days; exactly 7 days is fresh

export const LIMITS = {
  maxJsonBytes: 100 * 1024,
  maxServices: 100,
  maxDependenciesTotal: 2000,
  maxChatChars: 2000,
  maxChatContextMessages: 20,
  maxAiOutputTokens: 1024,
  maxRequestsPerSessionPerMinute: 60,
  maxTicketServices: 50,
} as const;

export const SESSION_COOKIE = "iar_session";
export const SESSION_TTL_DAYS = 14;

export type AiMode = "mock" | "live";

export function resolveAiMode(raw: string | undefined): AiMode {
  return raw === "live" ? "live" : "mock";
}
