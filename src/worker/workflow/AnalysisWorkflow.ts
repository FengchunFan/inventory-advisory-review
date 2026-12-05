import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";
import { evaluateInventory } from "../../shared/evidence";
import { AdvisorySchema, InventorySchema } from "../../shared/schemas";
import {
  AiUnavailableError,
  aiModeFromEnv,
  generateBrief,
} from "../ai/client";
import * as repo from "../db/repo";

/**
 * Cloudflare Workflow coordinating analysis:
 * validate/snapshot → evaluate → AI brief (bounded retries) → persist.
 * All D1 writes are idempotent (unique keys / ON CONFLICT DO NOTHING).
 */
export class AnalysisWorkflow extends WorkflowEntrypoint<
  Env,
  AnalysisWorkflowParams
> {
  async run(
    event: WorkflowEvent<AnalysisWorkflowParams>,
    step: WorkflowStep,
  ) {
    const params = event.payload;

    const evaluated = await step.do("validate-and-evaluate", async () => {
      await repo.updateRun(this.env.DB, params.runId, {
        status: "evaluating",
        step: "validate",
        error: null,
      });

      const caseRow = await this.env.DB.prepare(
        `SELECT advisory_json FROM cases WHERE id = ?`,
      )
        .bind(params.caseId)
        .first<{ advisory_json: string }>();
      if (!caseRow) throw new Error("Case not found");

      const advisory = AdvisorySchema.parse(JSON.parse(caseRow.advisory_json));
      const inventoryRaw = await repo.getSnapshotPayload(
        this.env.DB,
        params.snapshotRowId,
      );
      if (!inventoryRaw) throw new Error("Snapshot missing");
      const inventory = InventorySchema.parse(inventoryRaw);

      const existing = await this.env.DB.prepare(
        `SELECT result_json FROM analysis_results WHERE run_id = ?`,
      )
        .bind(params.runId)
        .first<{ result_json: string }>();

      if (!existing) {
        await repo.updateRun(this.env.DB, params.runId, { step: "evaluate" });
        const result = evaluateInventory(advisory, inventory, params.runId);
        await repo.persistResultIdempotent(this.env.DB, params.runId, result);
      }

      return {
        advisory,
        snapshotId: inventory.snapshot_id,
      };
    });

    const brief = await step.do(
      "ai-brief",
      {
        retries: {
          limit: 3,
          delay: "2 seconds",
          backoff: "exponential",
        },
      },
      async () => {
        await repo.updateRun(this.env.DB, params.runId, {
          status: "briefing",
          step: "ai-brief",
        });

        const resultRow = await this.env.DB.prepare(
          `SELECT result_json FROM analysis_results WHERE run_id = ?`,
        )
          .bind(params.runId)
          .first<{ result_json: string }>();
        if (!resultRow) throw new Error("Missing analysis result");
        const result = JSON.parse(resultRow.result_json);

        const mode = aiModeFromEnv(this.env);
        try {
          const text = await generateBrief(
            { mode, ai: this.env.AI },
            evaluated.advisory,
            result,
            params.userQuestion,
          );
          return { status: "available" as const, text, error: null as string | null };
        } catch (e) {
          const msg =
            e instanceof AiUnavailableError || e instanceof Error
              ? e.message
              : "AI brief failed";
          if (mode === "live") {
            // Transient failures retry via Workflow; exhaust → caught below.
            throw e instanceof Error ? e : new Error(msg);
          }
          return { status: "unavailable" as const, text: null, error: msg };
        }
      },
    ).catch(async (e: unknown) => {
      const msg = e instanceof Error ? e.message : "AI brief failed";
      return {
        status: "unavailable" as const,
        text: null as string | null,
        error: msg,
      };
    });

    await step.do("persist", async () => {
      await repo.updateRun(this.env.DB, params.runId, {
        status: "completed",
        step: "persist",
        brief_status: brief.status,
        brief_text: brief.text,
        error: brief.error,
      });
      await this.env.DB.prepare(
        `UPDATE cases SET status = 'triage', updated_at = ? WHERE id = ?`,
      )
        .bind(new Date().toISOString(), params.caseId)
        .run();
      return { runId: params.runId, briefStatus: brief.status };
    });
  }
}
