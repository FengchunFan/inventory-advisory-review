import { evaluateInventory } from "../../shared/evidence";
import type { Advisory, EvidenceResult, Inventory } from "../../shared/schemas";
import { AdvisorySchema, InventorySchema } from "../../shared/schemas";
import {
  generateBrief,
  AiUnavailableError,
  type AiClientOptions,
} from "../ai/client";
import * as repo from "../db/repo";

export interface PipelineInput {
  db: D1Database;
  runId: string;
  caseId: string;
  snapshotRowId: string;
  userQuestion: string;
  ai: AiClientOptions;
  retryBriefOnly?: boolean;
}

export interface PipelineOutput {
  result: EvidenceResult;
  briefStatus: "available" | "unavailable";
  briefText: string | null;
  briefError?: string;
}

/**
 * Durable analysis steps shared by the Workflow and local/sync runners.
 * Each step is idempotent against D1 unique keys / upserts.
 */
export async function runAnalysisPipeline(
  input: PipelineInput,
): Promise<PipelineOutput> {
  const { db, runId, caseId, snapshotRowId, userQuestion, ai } = input;

  const caseRow = await db
    .prepare(`SELECT advisory_json FROM cases WHERE id = ?`)
    .bind(caseId)
    .first<{ advisory_json: string }>();
  if (!caseRow) throw new Error("Case not found");

  const advisoryParsed = AdvisorySchema.safeParse(
    JSON.parse(caseRow.advisory_json),
  );
  if (!advisoryParsed.success) {
    await repo.updateRun(db, runId, {
      status: "failed",
      step: "validate",
      error: "Invalid stored advisory",
    });
    throw new Error("Invalid stored advisory");
  }
  const advisory: Advisory = advisoryParsed.data;

  // Step 1: validate / load snapshot
  await repo.updateRun(db, runId, {
    status: "evaluating",
    step: "validate",
    error: null,
  });

  const inventoryRaw = await repo.getSnapshotPayload(db, snapshotRowId);
  if (!inventoryRaw) {
    await repo.updateRun(db, runId, {
      status: "failed",
      step: "validate",
      error: "Snapshot missing",
    });
    throw new Error("Snapshot missing");
  }
  const invParsed = InventorySchema.safeParse(inventoryRaw);
  if (!invParsed.success) {
    await repo.updateRun(db, runId, {
      status: "failed",
      step: "validate",
      error: invParsed.error.message,
    });
    throw new Error(`Inventory validation failed: ${invParsed.error.message}`);
  }
  const inventory: Inventory = invParsed.data;

  // Step 2: evaluate (or reuse immutable result)
  let result: EvidenceResult;
  const existing = await db
    .prepare(`SELECT result_json FROM analysis_results WHERE run_id = ?`)
    .bind(runId)
    .first<{ result_json: string }>();

  if (existing && input.retryBriefOnly) {
    result = JSON.parse(existing.result_json) as EvidenceResult;
  } else if (existing) {
    result = JSON.parse(existing.result_json) as EvidenceResult;
  } else {
    await repo.updateRun(db, runId, { step: "evaluate" });
    try {
      result = evaluateInventory(advisory, inventory, runId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await repo.updateRun(db, runId, {
        status: "failed",
        step: "evaluate",
        error: msg,
      });
      throw e;
    }
    await repo.persistResultIdempotent(db, runId, result);
  }

  // Step 3: AI brief (bounded retries handled by caller/workflow)
  await repo.updateRun(db, runId, {
    status: "briefing",
    step: "ai-brief",
  });

  let briefStatus: "available" | "unavailable" = "unavailable";
  let briefText: string | null = null;
  let briefError: string | undefined;

  try {
    briefText = await generateBrief(ai, advisory, result, userQuestion);
    briefStatus = "available";
  } catch (e) {
    briefError =
      e instanceof AiUnavailableError
        ? e.message
        : e instanceof Error
          ? e.message
          : "AI brief failed";
    briefStatus = "unavailable";
  }

  // Step 4: persist completion
  await repo.updateRun(db, runId, {
    status: "completed",
    step: "persist",
    brief_status: briefStatus,
    brief_text: briefText,
    error: briefError ?? null,
  });

  await db
    .prepare(`UPDATE cases SET status = 'triage', updated_at = ? WHERE id = ?`)
    .bind(new Date().toISOString(), caseId)
    .run();

  return { result, briefStatus, briefText, briefError };
}
