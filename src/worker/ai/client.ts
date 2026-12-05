import {
  DEFAULT_AI_MODEL,
  LIMITS,
  resolveAiMode,
  type AiMode,
} from "../../shared/config";
import type { Advisory, EvidenceResult } from "../../shared/schemas";
import {
  BRIEF_SYSTEM_PROMPT,
  CHAT_SYSTEM_PROMPT,
  buildBriefUserPrompt,
  buildChatUserPrompt,
  mockBriefForSnapshot,
  mockChatReply,
} from "../../shared/prompts";

export class AiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiUnavailableError";
  }
}

export interface AiClientOptions {
  mode: AiMode;
  ai?: Ai;
  model?: string;
  /** Test hook to force failure */
  forceFail?: boolean;
}

export function aiModeFromEnv(env: { AI_MODE?: string }): AiMode {
  return resolveAiMode(env.AI_MODE);
}

async function liveComplete(
  ai: Ai,
  system: string,
  user: string,
  model: string,
): Promise<string> {
  const response: unknown = await ai.run(
    model as Parameters<Ai["run"]>[0],
    {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: LIMITS.maxAiOutputTokens,
    } as Parameters<Ai["run"]>[1],
  );

  if (typeof response === "string") return response.slice(0, 8000);
  if (response && typeof response === "object") {
    const maybe = (response as { response?: unknown }).response;
    if (typeof maybe === "string") return maybe.slice(0, 8000);
  }
  throw new AiUnavailableError("Unexpected Workers AI response shape");
}

export async function generateBrief(
  opts: AiClientOptions,
  advisory: Advisory,
  result: EvidenceResult,
  userQuestion: string,
): Promise<string> {
  if (opts.forceFail) {
    throw new AiUnavailableError("Forced AI failure");
  }
  if (opts.mode === "mock") {
    return mockBriefForSnapshot(result.snapshot_id);
  }
  if (!opts.ai) {
    throw new AiUnavailableError("AI binding missing");
  }
  const user = buildBriefUserPrompt(advisory, result, userQuestion);
  return liveComplete(
    opts.ai,
    BRIEF_SYSTEM_PROMPT,
    user,
    opts.model ?? DEFAULT_AI_MODEL,
  );
}

export async function generateChat(
  opts: AiClientOptions,
  advisory: Advisory,
  result: EvidenceResult,
  history: Array<{ role: string; content: string }>,
  userMessage: string,
): Promise<string> {
  if (opts.forceFail) {
    throw new AiUnavailableError("Forced AI failure");
  }
  if (opts.mode === "mock") {
    return mockChatReply(userMessage, result);
  }
  if (!opts.ai) {
    throw new AiUnavailableError("AI binding missing");
  }
  const user = buildChatUserPrompt(advisory, result, history, userMessage);
  return liveComplete(
    opts.ai,
    CHAT_SYSTEM_PROMPT,
    user,
    opts.model ?? DEFAULT_AI_MODEL,
  );
}
