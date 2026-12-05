import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../../src/shared/config";
import { handleApi } from "../../src/worker/routes/api";
import { createMemoryDb } from "../helpers/memory-d1";

function testEnv(db: D1Database): Env {
  return {
    DB: db,
    AI_MODE: "mock",
  } as Env;
}

function cookiePair(setCookie: string | null): string | undefined {
  if (!setCookie) return undefined;
  const pair = setCookie.split(";")[0]?.trim();
  if (!pair?.startsWith(`${SESSION_COOKIE}=`)) return undefined;
  return pair;
}

async function call(
  db: D1Database,
  path: string,
  init: RequestInit = {},
  cookie?: string,
) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("Cookie", cookie);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await handleApi(
    new Request(`http://127.0.0.1${path}`, { ...init, headers }),
    testEnv(db),
    path,
  );
  const text = await res.text();
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  return {
    status: res.status,
    body,
    cookie: cookiePair(res.headers.get("Set-Cookie")) ?? cookie,
  };
}

describe("HTTP API", () => {
  it("keeps sessions isolated and analyzes the newest snapshot", async () => {
    const db = createMemoryDb();
    const health = await call(db, "/api/health");
    expect(health.status).toBe(200);
    expect(health.body.ai_mode).toBe("mock");
    const owner = health.cookie;
    expect(owner).toBeTruthy();

    const loaded = await call(
      db,
      "/api/demo/load",
      { method: "POST", body: "{}" },
      owner,
    );
    expect(loaded.status).toBe(201);
    const caseId = String(loaded.body.case_id);
    const listed = await call(db, "/api/cases", {}, owner);
    const advisoryIds = (
      listed.body.cases as Array<{ advisory_id: string }>
    ).map((row) => row.advisory_id);
    expect(advisoryIds.sort()).toEqual([
      "DEMO-2026-001",
      "DEMO-2026-002",
      "DEMO-2026-003",
    ]);
    const again = await call(
      db,
      "/api/demo/load",
      { method: "POST", body: "{}" },
      owner,
    );
    expect(again.status).toBe(200);
    const listedAgain = await call(db, "/api/cases", {}, owner);
    expect(listedAgain.body.cases).toHaveLength(3);

    const stranger = await call(db, `/api/cases/${caseId}`);
    expect(stranger.status).toBe(404);

    const v1 = await call(
      db,
      `/api/cases/${caseId}/analyze`,
      {
        method: "POST",
        body: JSON.stringify({
          use_workflow: false,
          user_question:
            "Are any of our SaaS integrations affected? Who should follow up?",
        }),
      },
      owner,
    );
    expect(v1.status).toBe(201);
    const v1Result = v1.body.result as {
      snapshot_id: string;
      summary: {
        potentially_affected: number;
        not_in_affected_range: number;
        unknown: number;
      };
    };
    expect(v1Result.snapshot_id).toBe("inventory-v1");
    expect(v1Result.summary).toMatchObject({
      potentially_affected: 2,
      not_in_affected_range: 1,
      unknown: 2,
    });
    expect(String(v1.body.brief_text)).toContain("identity-amer@example.com");

    const snap = await call(
      db,
      `/api/cases/${caseId}/snapshots/demo-v2`,
      { method: "POST", body: "{}" },
      owner,
    );
    expect(snap.status).toBe(201);

    const v2 = await call(
      db,
      `/api/cases/${caseId}/analyze`,
      {
        method: "POST",
        body: JSON.stringify({
          use_workflow: false,
          user_question: "The AMER bridge was updated. Can we close this case?",
        }),
      },
      owner,
    );
    expect(v2.status).toBe(201);
    const v2Result = v2.body.result as {
      snapshot_id: string;
      summary: { potentially_affected: number; not_in_affected_range: number };
    };
    expect(v2Result.snapshot_id).toBe("inventory-v2");
    expect(v2Result.summary.potentially_affected).toBe(1);
    expect(v2Result.summary.not_in_affected_range).toBe(2);
    expect(String(v2.body.brief_text)).toContain("remain open");
    expect(String(v2.body.run_id)).not.toBe(String(v1.body.run_id));

    const foreign = await call(
      db,
      `/api/cases/${caseId}/analyze`,
      {
        method: "POST",
        body: JSON.stringify({
          snapshot_row_id: "snap_other_session",
          use_workflow: false,
        }),
      },
      owner,
    );
    expect(foreign.status).toBe(404);

    const probes: Array<[string, string, string | undefined]> = [
      ["GET", `/api/cases/${caseId}`, undefined],
      ["GET", `/api/cases/${caseId}/runs/${String(v1.body.run_id)}`, undefined],
      ["GET", `/api/cases/${caseId}/chat`, undefined],
      ["GET", `/api/cases/${caseId}/compare`, undefined],
      ["POST", `/api/cases/${caseId}/chat`, JSON.stringify({ content: "hi" })],
      [
        "POST",
        `/api/cases/${caseId}/ticket`,
        JSON.stringify({ service_id: "amer-scim-sync" }),
      ],
      [
        "POST",
        `/api/cases/${caseId}/snapshots`,
        JSON.stringify({
          snapshot_id: "intruder",
          as_of: "2026-12-04T12:00:00Z",
          services: [],
        }),
      ],
      ["POST", `/api/cases/${caseId}/snapshots/demo-v2`, "{}"],
      ["POST", `/api/cases/${caseId}/analyze`, "{}"],
      ["GET", `/api/runs/${String(v1.body.run_id)}`, undefined],
    ];
    for (const [method, path, body] of probes) {
      const res = await call(db, path, { method, body }, stranger.cookie);
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    const malformed = await call(
      db,
      `/api/cases/${caseId}/snapshots`,
      { method: "POST", body: "{" },
      owner,
    );
    expect(malformed.status).toBe(400);
    expect(String(malformed.body.error)).toMatch(/Malformed JSON/);

    const oversize = await call(
      db,
      `/api/cases/${caseId}/snapshots`,
      { method: "POST", body: "x".repeat(100 * 1024 + 1) },
      owner,
    );
    expect(oversize.status).toBe(413);

    const chat = await call(
      db,
      `/api/cases/${caseId}/chat`,
      {
        method: "POST",
        body: JSON.stringify({
          content: "Why does the internal Slack worker still need attention?",
          run_id: v1.body.run_id,
        }),
      },
      owner,
    );
    expect(chat.status).toBe(201);
    expect(String(chat.body.content).toLowerCase()).toContain("transitive");
    expect(chat.body.run_id).toBe(v1.body.run_id);

    const ticket = await call(
      db,
      `/api/cases/${caseId}/ticket`,
      {
        method: "POST",
        body: JSON.stringify({
          service_id: "amer-scim-sync",
          run_id: v1.body.run_id,
        }),
      },
      owner,
    );
    expect(ticket.status).toBe(200);
    expect(String(ticket.body.markdown)).toContain("identity-amer@example.com");
    expect(String(ticket.body.markdown)).toContain(
      "inventory-v1/services/amer-scim-sync",
    );

    const restored = await call(db, `/api/cases/${caseId}`, {}, owner);
    expect(restored.status).toBe(200);
    const messages = await call(db, `/api/cases/${caseId}/chat`, {}, owner);
    expect(
      (messages.body.messages as unknown[]).length,
    ).toBeGreaterThanOrEqual(2);
  });
});
