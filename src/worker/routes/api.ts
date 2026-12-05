import { LIMITS, resolveAiMode } from "../../shared/config";
import { demoByAdvisoryId, SYNTHETIC_DEMOS } from "../../shared/demos";
import {
  AdvisorySchema,
  ChatMessageInputSchema,
  InventorySchema,
} from "../../shared/schemas";
import { draftTicketMarkdown } from "../../shared/ticket";
import { ensureSession, generateId } from "../auth/session";
import {
  AiUnavailableError,
  aiModeFromEnv,
  generateChat,
} from "../ai/client";
import * as repo from "../db/repo";
import { runAnalysisPipeline } from "../workflow/pipeline";

function json(data: unknown, init: ResponseInit = {}, setCookie?: string) {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (setCookie) headers.append("Set-Cookie", setCookie);
  return new Response(JSON.stringify(data), { ...init, headers });
}

function err(status: number, message: string, setCookie?: string) {
  return json({ error: message }, { status }, setCookie);
}

async function readJsonLimited(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > LIMITS.maxJsonBytes) {
    throw new HttpError(413, `JSON exceeds ${LIMITS.maxJsonBytes} byte limit`);
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Malformed JSON");
  }
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function handleApi(
  request: Request,
  env: Env,
  path: string,
): Promise<Response> {
  const secure =
    env.SESSION_SECURE_COOKIE === "true" ||
    new URL(request.url).protocol === "https:";
  const { sessionId, setCookie } = await ensureSession(
    env.DB,
    request,
    secure,
  );

  const okRate = await repo.checkRateLimit(
    env.DB,
    sessionId,
    LIMITS.maxRequestsPerSessionPerMinute,
  );
  if (!okRate) return err(429, "Rate limit exceeded", setCookie);

  const method = request.method;
  const aiMode = aiModeFromEnv(env);

  try {
    if (method === "GET" && path === "/api/health") {
      return json(
        {
          ok: true,
          ai_mode: aiMode,
          model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
          demo: "synthetic",
        },
        {},
        setCookie,
      );
    }

    if (method === "GET" && path === "/api/session") {
      return json({ session_bound: true, ai_mode: aiMode }, {}, setCookie);
    }

    if (method === "GET" && path === "/api/cases") {
      const rows = await repo.listCases(env.DB, sessionId);
      return json({ cases: rows.results ?? [] }, {}, setCookie);
    }

    if (method === "POST" && path === "/api/demo/load") {
      const existing = await repo.listCases(env.DB, sessionId);
      const rows = (existing.results ?? []) as Array<{
        id: string;
        advisory_id: string | null;
      }>;
      const cases: Array<{
        case_id: string;
        snapshot_row_id?: string;
        snapshot_id: string;
        advisory_id: string;
        created: boolean;
      }> = [];
      let createdCount = 0;
      for (const [index, demo] of SYNTHETIC_DEMOS.entries()) {
        const found = rows.find((row) => row.advisory_id === demo.advisory.id);
        if (found) {
          cases.push({
            case_id: found.id,
            snapshot_id: demo.inventory.snapshot_id,
            advisory_id: demo.advisory.id,
            created: false,
          });
          continue;
        }
        const { caseId, snapshotRowId } = await repo.createDemoCase(
          env.DB,
          sessionId,
          demo.advisory,
          demo.inventory,
          new Date(Date.now() + index).toISOString(),
        );
        createdCount += 1;
        cases.push({
          case_id: caseId,
          snapshot_row_id: snapshotRowId,
          snapshot_id: demo.inventory.snapshot_id,
          advisory_id: demo.advisory.id,
          created: true,
        });
      }
      const primary = cases[0];
      return json(
        {
          case_id: primary?.case_id,
          snapshot_row_id: primary?.snapshot_row_id,
          snapshot_id: primary?.snapshot_id,
          advisory_id: primary?.advisory_id,
          cases,
        },
        { status: createdCount > 0 ? 201 : 200 },
        setCookie,
      );
    }

    const caseMatch = path.match(/^\/api\/cases\/([^/]+)(.*)$/);
    if (caseMatch) {
      const caseId = caseMatch[1];
      const rest = caseMatch[2] || "";
      const owned = await repo.assertCaseOwned(env.DB, caseId, sessionId);
      if (!owned) return err(404, "Case not found", setCookie);

      if (method === "GET" && rest === "") {
        const c = await repo.getCase(env.DB, caseId, sessionId);
        const runs = await repo.listRuns(env.DB, caseId, sessionId);
        const snapshots = await repo.listSnapshots(env.DB, caseId, sessionId);
        return json(
          {
            case: c
              ? {
                  id: c.id,
                  title: c.title,
                  status: c.status,
                  advisory: JSON.parse(c.advisory_json),
                  created_at: c.created_at,
                  updated_at: c.updated_at,
                }
              : null,
            runs: runs.results ?? [],
            snapshots: snapshots.results ?? [],
          },
          {},
          setCookie,
        );
      }

      if (method === "POST" && rest === "/snapshots/demo-v2") {
        const current = await repo.getCase(env.DB, caseId, sessionId);
        const advisory = current
          ? AdvisorySchema.parse(JSON.parse(current.advisory_json))
          : null;
        const demo = advisory ? demoByAdvisoryId(advisory.id) : undefined;
        if (!demo) {
          return err(404, "No updated demo snapshot for this case", setCookie);
        }
        const snapshotRowId = await repo.addSnapshot(
          env.DB,
          caseId,
          demo.updatedInventory,
        );
        return json(
          {
            snapshot_row_id: snapshotRowId,
            snapshot_id: demo.updatedInventory.snapshot_id,
          },
          { status: 201 },
          setCookie,
        );
      }

      if (method === "POST" && rest === "/snapshots") {
        const body = await readJsonLimited(request);
        const parsed = InventorySchema.safeParse(body);
        if (!parsed.success) {
          return err(400, parsed.error.message, setCookie);
        }
        const snapshotRowId = await repo.addSnapshot(
          env.DB,
          caseId,
          parsed.data,
        );
        return json(
          {
            snapshot_row_id: snapshotRowId,
            snapshot_id: parsed.data.snapshot_id,
          },
          { status: 201 },
          setCookie,
        );
      }

      if (method === "POST" && rest === "/analyze") {
        const body = (await readJsonLimited(request)) as {
          snapshot_row_id?: string;
          user_question?: string;
          use_workflow?: boolean;
        };
        const snaps = await repo.listSnapshots(env.DB, caseId, sessionId);
        const snapList = (snaps.results ?? []) as Array<{ id: string }>;
        if (snapList.length === 0) {
          return err(400, "No inventory snapshot", setCookie);
        }
        // Default to the newest snapshot so a loaded v2 inventory is analyzed
        // instead of silently reusing the original run.
        const snapshotRowId =
          body.snapshot_row_id ?? snapList[snapList.length - 1]?.id;
        if (!snapshotRowId || !snapList.some((s) => s.id === snapshotRowId)) {
          return err(404, "Snapshot not found", setCookie);
        }

        const { runId, created } = await repo.createOrGetRun(
          env.DB,
          caseId,
          snapshotRowId,
        );
        const userQuestion =
          body.user_question ??
          "Are any of our SaaS integrations affected? Who should follow up?";

        // Prefer Workflow when binding available and requested; always have sync fallback.
        const useWorkflow =
          body.use_workflow !== false &&
          env.ANALYSIS_WORKFLOW &&
          typeof env.ANALYSIS_WORKFLOW.create === "function";

        if (useWorkflow && created) {
          try {
            await env.ANALYSIS_WORKFLOW.create({
              id: runId,
              params: {
                runId,
                caseId,
                sessionId,
                snapshotRowId,
                userQuestion,
              },
            });
            return json(
              { run_id: runId, mode: "workflow", created },
              { status: 202 },
              setCookie,
            );
          } catch {
            // Fall through to sync pipeline (local/dev without workflow engine)
          }
        }

        if (!created) {
          const existingResult = await repo.getResult(
            env.DB,
            runId,
            sessionId,
          );
          const run = await repo.getRun(env.DB, runId, sessionId);
          return json(
            {
              run_id: runId,
              mode: "existing",
              created: false,
              run,
              result: existingResult,
            },
            {},
            setCookie,
          );
        }

        const out = await runAnalysisPipeline({
          db: env.DB,
          runId,
          caseId,
          snapshotRowId,
          userQuestion,
          ai: { mode: aiMode, ai: env.AI },
        });

        return json(
          {
            run_id: runId,
            mode: "sync",
            created: true,
            result: out.result,
            brief_status: out.briefStatus,
            brief_text: out.briefText,
            brief_error: out.briefError,
          },
          { status: 201 },
          setCookie,
        );
      }

      if (method === "POST" && rest.match(/^\/runs\/[^/]+\/retry-brief$/)) {
        const runId = rest.split("/")[2];
        const run = await repo.getRun(env.DB, runId, sessionId);
        if (!run) return err(404, "Run not found", setCookie);
        const snapshotRowId = (run as { snapshot_row_id: string })
          .snapshot_row_id;
        const out = await runAnalysisPipeline({
          db: env.DB,
          runId,
          caseId,
          snapshotRowId,
          userQuestion:
            "Are any of our SaaS integrations affected? Who should follow up?",
          retryBriefOnly: true,
          ai: { mode: aiMode, ai: env.AI },
        });
        return json(
          {
            run_id: runId,
            brief_status: out.briefStatus,
            brief_text: out.briefText,
            brief_error: out.briefError,
            result: out.result,
          },
          {},
          setCookie,
        );
      }

      if (method === "GET" && rest.match(/^\/runs\/[^/]+$/)) {
        const runId = rest.slice("/runs/".length);
        const run = await repo.getRun(env.DB, runId, sessionId);
        if (!run) return err(404, "Run not found", setCookie);
        const result = await repo.getResult(env.DB, runId, sessionId);
        return json({ run, result }, {}, setCookie);
      }

      if (method === "GET" && rest === "/compare") {
        const runs = await repo.listRuns(env.DB, caseId, sessionId);
        const detailed = [];
        for (const r of (runs.results ?? []) as Array<{ id: string }>) {
          const result = await repo.getResult(env.DB, r.id, sessionId);
          detailed.push({ run: r, result });
        }
        return json({ comparisons: detailed }, {}, setCookie);
      }

      if (method === "GET" && rest === "/chat") {
        const msgs = await repo.listChat(env.DB, caseId, sessionId);
        return json({ messages: msgs.results ?? [] }, {}, setCookie);
      }

      if (method === "POST" && rest === "/chat") {
        const body = await readJsonLimited(request);
        const parsed = ChatMessageInputSchema.safeParse(body);
        if (!parsed.success) {
          return err(400, parsed.error.message, setCookie);
        }

        const runs = await repo.listRuns(env.DB, caseId, sessionId);
        const runList = (runs.results ?? []) as Array<{ id: string }>;
        const runId = parsed.data.run_id ?? runList[runList.length - 1]?.id;
        if (!runId) return err(400, "No analysis run to chat against", setCookie);

        const result = await repo.getResult(env.DB, runId, sessionId);
        if (!result) return err(400, "Run has no results yet", setCookie);

        const caseRow = await repo.getCase(env.DB, caseId, sessionId);
        if (!caseRow) return err(404, "Case not found", setCookie);
        const advisory = AdvisorySchema.parse(
          JSON.parse(caseRow.advisory_json),
        );

        const userMsg = await repo.insertChatMessage(env.DB, {
          caseId,
          runId,
          role: "user",
          content: parsed.data.content,
        });

        const generationKey = `chat:${runId}:${userMsg.id}:assistant`;
        const historyRows = await repo.listChat(env.DB, caseId, sessionId);
        const history = ((historyRows.results ?? []) as Array<{
          role: string;
          content: string;
        }>).map((m) => ({ role: m.role, content: m.content }));

        let assistantText: string;
        let aiError: string | undefined;
        try {
          assistantText = await generateChat(
            { mode: aiMode, ai: env.AI },
            advisory,
            result,
            history,
            parsed.data.content,
          );
        } catch (e) {
          aiError =
            e instanceof AiUnavailableError || e instanceof Error
              ? e.message
              : "AI unavailable";
          assistantText = `[AI unavailable] Deterministic evidence for run ${runId} is unchanged. ${aiError}. You may retry.`;
        }

        const assistant = await repo.insertChatMessage(env.DB, {
          caseId,
          runId,
          role: "assistant",
          content: assistantText,
          generationKey,
        });

        return json(
          {
            user_message_id: userMsg.id,
            assistant_message_id: assistant.id,
            duplicate: assistant.duplicate,
            run_id: runId,
            content: assistantText,
            ai_error: aiError,
          },
          { status: 201 },
          setCookie,
        );
      }

      if (method === "POST" && rest === "/ticket") {
        const body = (await readJsonLimited(request)) as {
          service_id?: string;
          run_id?: string;
        };
        if (!body.service_id) {
          return err(400, "service_id required", setCookie);
        }
        const runs = await repo.listRuns(env.DB, caseId, sessionId);
        const runList = (runs.results ?? []) as Array<{ id: string }>;
        const runId = body.run_id ?? runList[runList.length - 1]?.id;
        if (!runId) return err(400, "No analysis run", setCookie);
        const result = await repo.getResult(env.DB, runId, sessionId);
        if (!result) return err(400, "Run has no results", setCookie);
        const service = result.services.find(
          (s) => s.service_id === body.service_id,
        );
        if (!service) return err(404, "Service not in run results", setCookie);
        const caseRow = await repo.getCase(env.DB, caseId, sessionId);
        if (!caseRow) return err(404, "Case not found", setCookie);
        const advisory = AdvisorySchema.parse(
          JSON.parse(caseRow.advisory_json),
        );
        const markdown = draftTicketMarkdown(service, advisory, result);
        return json(
          { markdown, run_id: runId, service_id: service.service_id },
          {},
          setCookie,
        );
      }
    }

    // Cross-session probe helpers used by tests (still session-authorized)
    if (method === "GET" && path.startsWith("/api/runs/")) {
      const runId = path.slice("/api/runs/".length);
      const run = await repo.getRun(env.DB, runId, sessionId);
      if (!run) return err(404, "Run not found", setCookie);
      return json({ run }, {}, setCookie);
    }

    return err(404, "Not found", setCookie);
  } catch (e) {
    if (e instanceof HttpError) {
      return err(e.status, e.message, setCookie);
    }
    const message = e instanceof Error ? e.message : "Server error";
    return err(400, message, setCookie);
  }
}

export { generateId, resolveAiMode };
