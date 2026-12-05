import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Advisory, Inventory } from "../../src/shared/schemas";
import { draftTicketMarkdown } from "../../src/shared/ticket";
import { toExpectedProjection } from "../../src/shared/evidence";
import * as repo from "../../src/worker/db/repo";
import { runAnalysisPipeline } from "../../src/worker/workflow/pipeline";
import { createMemoryDb } from "../helpers/memory-d1";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtures = join(root, "fixtures");
const advisory = JSON.parse(
  readFileSync(join(fixtures, "advisory.json"), "utf8"),
) as Advisory;
const inventoryV1 = JSON.parse(
  readFileSync(join(fixtures, "inventory-v1.json"), "utf8"),
) as Inventory;
const inventoryV2 = JSON.parse(
  readFileSync(join(fixtures, "inventory-v2.json"), "utf8"),
) as Inventory;
const expectedV1 = JSON.parse(
  readFileSync(join(fixtures, "expected-v1.json"), "utf8"),
);
const expectedV2 = JSON.parse(
  readFileSync(join(fixtures, "expected-v2.json"), "utf8"),
);

describe("analysis pipeline integration", () => {
  it("persists deterministic results and mock brief; retries are idempotent", async () => {
    const db = createMemoryDb();
    await db
      .prepare(
        "INSERT INTO sessions (id, created_at, last_seen_at) VALUES (?, ?, ?)",
      )
      .bind("sess_a", "2026-12-04T00:00:00Z", "2026-12-04T00:00:00Z")
      .run();

    const { caseId, snapshotRowId } = await repo.createDemoCase(
      db,
      "sess_a",
      advisory,
      inventoryV1,
    );
    const { runId } = await repo.createOrGetRun(db, caseId, snapshotRowId);

    const out1 = await runAnalysisPipeline({
      db,
      runId,
      caseId,
      snapshotRowId,
      userQuestion: "Are any of our SaaS integrations affected?",
      ai: { mode: "mock" },
    });

    expect(toExpectedProjection(out1.result)).toEqual(expectedV1);
    expect(out1.briefStatus).toBe("available");
    expect(out1.briefText).toContain("identity-amer@example.com");

    const out2 = await runAnalysisPipeline({
      db,
      runId,
      caseId,
      snapshotRowId,
      userQuestion: "retry",
      retryBriefOnly: true,
      ai: { mode: "mock" },
    });
    expect(out2.result.run_id).toBe(runId);
    expect(toExpectedProjection(out2.result)).toEqual(expectedV1);

    // Duplicate run creation returns same id
    const again = await repo.createOrGetRun(db, caseId, snapshotRowId);
    expect(again.runId).toBe(runId);
    expect(again.created).toBe(false);
  });

  it("preserves evidence when AI fails; chat retry does not duplicate assistant", async () => {
    const db = createMemoryDb();
    await db
      .prepare(
        "INSERT INTO sessions (id, created_at, last_seen_at) VALUES (?, ?, ?)",
      )
      .bind("sess_b", "2026-12-04T00:00:00Z", "2026-12-04T00:00:00Z")
      .run();
    const { caseId, snapshotRowId } = await repo.createDemoCase(
      db,
      "sess_b",
      advisory,
      inventoryV1,
    );
    const { runId } = await repo.createOrGetRun(db, caseId, snapshotRowId);

    const out = await runAnalysisPipeline({
      db,
      runId,
      caseId,
      snapshotRowId,
      userQuestion: "q",
      ai: { mode: "mock", forceFail: true },
    });
    expect(toExpectedProjection(out.result)).toEqual(expectedV1);
    expect(out.briefStatus).toBe("unavailable");

    const user = await repo.insertChatMessage(db, {
      caseId,
      runId,
      role: "user",
      content: "hello",
    });
    const key = `chat:${runId}:${user.id}:assistant`;
    const a1 = await repo.insertChatMessage(db, {
      caseId,
      runId,
      role: "assistant",
      content: "reply",
      generationKey: key,
    });
    const a2 = await repo.insertChatMessage(db, {
      caseId,
      runId,
      role: "assistant",
      content: "reply-dup",
      generationKey: key,
    });
    expect(a2.duplicate).toBe(true);
    expect(a2.id).toBe(a1.id);
    const msgs = await repo.listChat(db, caseId, "sess_b");
    const assistants = (msgs.results ?? []).filter(
      (m) => (m as { role?: string }).role === "assistant",
    );
    expect(assistants).toHaveLength(1);
  });

  it("isolates cases across sessions", async () => {
    const db = createMemoryDb();
    for (const sid of ["sess_1", "sess_2"]) {
      await db
        .prepare(
          "INSERT INTO sessions (id, created_at, last_seen_at) VALUES (?, ?, ?)",
        )
        .bind(sid, "2026-12-04T00:00:00Z", "2026-12-04T00:00:00Z")
        .run();
    }
    const a = await repo.createDemoCase(db, "sess_1", advisory, inventoryV1);
    const owned = await repo.assertCaseOwned(db, a.caseId, "sess_1");
    const other = await repo.assertCaseOwned(db, a.caseId, "sess_2");
    expect(owned).toBe(true);
    expect(other).toBe(false);

    const { runId } = await repo.createOrGetRun(
      db,
      a.caseId,
      a.snapshotRowId,
    );
    await runAnalysisPipeline({
      db,
      runId,
      caseId: a.caseId,
      snapshotRowId: a.snapshotRowId,
      userQuestion: "q",
      ai: { mode: "mock" },
    });

    expect(await repo.getResult(db, runId, "sess_1")).not.toBeNull();
    expect(await repo.getResult(db, runId, "sess_2")).toBeNull();
    expect(await repo.getRun(db, runId, "sess_2")).toBeNull();
  });

  it("compares v1 and v2 runs and drafts ticket with required fields", async () => {
    const db = createMemoryDb();
    await db
      .prepare(
        "INSERT INTO sessions (id, created_at, last_seen_at) VALUES (?, ?, ?)",
      )
      .bind("sess_c", "2026-12-04T00:00:00Z", "2026-12-04T00:00:00Z")
      .run();
    const { caseId, snapshotRowId } = await repo.createDemoCase(
      db,
      "sess_c",
      advisory,
      inventoryV1,
    );
    const run1 = await repo.createOrGetRun(db, caseId, snapshotRowId);
    const out1 = await runAnalysisPipeline({
      db,
      runId: run1.runId,
      caseId,
      snapshotRowId,
      userQuestion: "q",
      ai: { mode: "mock" },
    });

    const snap2 = await repo.addSnapshot(db, caseId, inventoryV2);
    const run2 = await repo.createOrGetRun(db, caseId, snap2);
    const out2 = await runAnalysisPipeline({
      db,
      runId: run2.runId,
      caseId,
      snapshotRowId: snap2,
      userQuestion: "Can we close?",
      ai: { mode: "mock" },
    });

    expect(toExpectedProjection(out1.result)).toEqual(expectedV1);
    expect(toExpectedProjection(out2.result)).toEqual(expectedV2);
    expect(run1.runId).not.toBe(run2.runId);

    const amer = out1.result.services.find(
      (s) => s.service_id === "amer-scim-sync",
    )!;
    const md = draftTicketMarkdown(amer, advisory, out1.result);
    expect(md).toContain("Owner: identity-amer@example.com");
    expect(md).toContain("DEMO-2026-001");
    expect(md).toContain("inventory-v1/services/amer-scim-sync");
    expect(md).toContain("2.4.1");
    expect(md).toContain(">=2.0.0 <2.4.3");
    expect(md).toContain("2.4.3");
    expect(md).toContain("Verification checklist");
    expect(md).toContain("Open questions");
  });

  it("rejects oversize / malformed inventory via schema limits path", async () => {
    const { InventorySchema } = await import("../../src/shared/schemas");
    expect(() => JSON.parse("{")).toThrow();
    const big = {
      snapshot_id: "x",
      as_of: "2026-12-04T12:00:00Z",
      services: Array.from({ length: 101 }, (_, i) => ({
        id: `s${i}`,
        name: `s${i}`,
        region: "AMER",
        owner: "o@example.com",
        internet_exposed: false,
        business_criticality: "low",
        observed_at: "2026-12-04T10:00:00Z",
        inventory_complete: true,
        dependencies: [],
      })),
    };
    expect(InventorySchema.safeParse(big).success).toBe(false);
  });
});
