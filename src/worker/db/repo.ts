import type { Advisory, EvidenceResult, Inventory } from "../../shared/schemas";
import { generateId } from "../auth/session";

export async function assertCaseOwned(
  db: D1Database,
  caseId: string,
  sessionId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM cases WHERE id = ? AND session_id = ?")
    .bind(caseId, sessionId)
    .first();
  return !!row;
}

export async function listCases(db: D1Database, sessionId: string) {
  return db
    .prepare(
      `SELECT id, title, status, created_at, updated_at,
        json_extract(advisory_json, '$.id') AS advisory_id
       FROM cases WHERE session_id = ? ORDER BY updated_at DESC, id ASC`,
    )
    .bind(sessionId)
    .all();
}

export async function getCase(db: D1Database, caseId: string, sessionId: string) {
  return db
    .prepare(
      `SELECT id, session_id, title, status, advisory_json, created_at, updated_at
       FROM cases WHERE id = ? AND session_id = ?`,
    )
    .bind(caseId, sessionId)
    .first<{
      id: string;
      session_id: string;
      title: string;
      status: string;
      advisory_json: string;
      created_at: string;
      updated_at: string;
    }>();
}

export async function createDemoCase(
  db: D1Database,
  sessionId: string,
  advisory: Advisory,
  inventory: Inventory,
  now = new Date().toISOString(),
): Promise<{ caseId: string; snapshotRowId: string }> {
  const caseId = generateId("case");
  const snapshotRowId = generateId("snap");

  await db.batch([
    db
      .prepare(
        `INSERT INTO cases (id, session_id, title, status, advisory_json, created_at, updated_at)
         VALUES (?, ?, ?, 'open', ?, ?, ?)`,
      )
      .bind(
        caseId,
        sessionId,
        `${advisory.id}: ${advisory.title}`,
        JSON.stringify(advisory),
        now,
        now,
      ),
    db
      .prepare(
        `INSERT INTO inventory_snapshots (id, case_id, snapshot_id, as_of, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        snapshotRowId,
        caseId,
        inventory.snapshot_id,
        inventory.as_of,
        JSON.stringify(inventory),
        now,
      ),
  ]);

  return { caseId, snapshotRowId };
}

export async function addSnapshot(
  db: D1Database,
  caseId: string,
  inventory: Inventory,
): Promise<string> {
  const now = new Date().toISOString();
  const snapshotRowId = generateId("snap");
  try {
    await db
      .prepare(
        `INSERT INTO inventory_snapshots (id, case_id, snapshot_id, as_of, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        snapshotRowId,
        caseId,
        inventory.snapshot_id,
        inventory.as_of,
        JSON.stringify(inventory),
        now,
      )
      .run();
  } catch (e) {
    // Unique (case_id, snapshot_id) — return existing row for idempotency
    const existing = await db
      .prepare(
        `SELECT id FROM inventory_snapshots WHERE case_id = ? AND snapshot_id = ?`,
      )
      .bind(caseId, inventory.snapshot_id)
      .first<{ id: string }>();
    if (existing) return existing.id;
    throw e;
  }
  await db
    .prepare(`UPDATE cases SET updated_at = ? WHERE id = ?`)
    .bind(now, caseId)
    .run();
  return snapshotRowId;
}

export async function createOrGetRun(
  db: D1Database,
  caseId: string,
  snapshotRowId: string,
  runId?: string,
): Promise<{ runId: string; created: boolean }> {
  const existing = await db
    .prepare(
      `SELECT id FROM analysis_runs WHERE case_id = ? AND snapshot_row_id = ?`,
    )
    .bind(caseId, snapshotRowId)
    .first<{ id: string }>();
  if (existing) return { runId: existing.id, created: false };

  const id = runId ?? generateId("run");
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO analysis_runs
         (id, case_id, snapshot_row_id, status, step, brief_status, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', 'validate', 'pending', ?, ?)`,
      )
      .bind(id, caseId, snapshotRowId, now, now)
      .run();
    return { runId: id, created: true };
  } catch {
    const again = await db
      .prepare(
        `SELECT id FROM analysis_runs WHERE case_id = ? AND snapshot_row_id = ?`,
      )
      .bind(caseId, snapshotRowId)
      .first<{ id: string }>();
    if (again) return { runId: again.id, created: false };
    throw new Error("Failed to create analysis run");
  }
}

export async function updateRun(
  db: D1Database,
  runId: string,
  fields: {
    status?: string;
    step?: string;
    error?: string | null;
    brief_status?: string;
    brief_text?: string | null;
  },
) {
  const now = new Date().toISOString();
  const sets: string[] = ["updated_at = ?"];
  const vals: unknown[] = [now];
  for (const [k, v] of Object.entries(fields)) {
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  vals.push(runId);
  await db
    .prepare(`UPDATE analysis_runs SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...vals)
    .run();
}

export async function persistResultIdempotent(
  db: D1Database,
  runId: string,
  result: EvidenceResult,
) {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO analysis_results (run_id, result_json, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(run_id) DO NOTHING`,
    )
    .bind(runId, JSON.stringify(result), now)
    .run();
}

export async function getRun(
  db: D1Database,
  runId: string,
  sessionId: string,
) {
  return db
    .prepare(
      `SELECT r.* FROM analysis_runs r
       JOIN cases c ON c.id = r.case_id
       WHERE r.id = ? AND c.session_id = ?`,
    )
    .bind(runId, sessionId)
    .first();
}

export async function getResult(
  db: D1Database,
  runId: string,
  sessionId: string,
): Promise<EvidenceResult | null> {
  const row = await db
    .prepare(
      `SELECT ar.result_json FROM analysis_results ar
       JOIN analysis_runs r ON r.id = ar.run_id
       JOIN cases c ON c.id = r.case_id
       WHERE ar.run_id = ? AND c.session_id = ?`,
    )
    .bind(runId, sessionId)
    .first<{ result_json: string }>();
  return row ? (JSON.parse(row.result_json) as EvidenceResult) : null;
}

export async function listRuns(db: D1Database, caseId: string, sessionId: string) {
  return db
    .prepare(
      `SELECT r.id, r.status, r.step, r.brief_status, r.error, r.created_at, r.updated_at,
              s.snapshot_id, s.as_of
       FROM analysis_runs r
       JOIN cases c ON c.id = r.case_id
       JOIN inventory_snapshots s ON s.id = r.snapshot_row_id
       WHERE r.case_id = ? AND c.session_id = ?
       ORDER BY r.created_at ASC`,
    )
    .bind(caseId, sessionId)
    .all();
}

export async function listSnapshots(
  db: D1Database,
  caseId: string,
  sessionId: string,
) {
  return db
    .prepare(
      `SELECT s.id, s.snapshot_id, s.as_of, s.created_at
       FROM inventory_snapshots s
       JOIN cases c ON c.id = s.case_id
       WHERE s.case_id = ? AND c.session_id = ?
       ORDER BY s.created_at ASC`,
    )
    .bind(caseId, sessionId)
    .all();
}

export async function getSnapshotPayload(
  db: D1Database,
  snapshotRowId: string,
): Promise<Inventory | null> {
  const row = await db
    .prepare(`SELECT payload_json FROM inventory_snapshots WHERE id = ?`)
    .bind(snapshotRowId)
    .first<{ payload_json: string }>();
  return row ? (JSON.parse(row.payload_json) as Inventory) : null;
}

export async function insertChatMessage(
  db: D1Database,
  opts: {
    caseId: string;
    runId?: string | null;
    role: string;
    content: string;
    generationKey?: string | null;
  },
): Promise<{ id: string; duplicate: boolean }> {
  if (opts.generationKey) {
    const existing = await db
      .prepare(`SELECT id FROM chat_messages WHERE generation_key = ?`)
      .bind(opts.generationKey)
      .first<{ id: string }>();
    if (existing) return { id: existing.id, duplicate: true };
  }
  const id = generateId("msg");
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `INSERT INTO chat_messages (id, case_id, run_id, role, content, generation_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        opts.caseId,
        opts.runId ?? null,
        opts.role,
        opts.content,
        opts.generationKey ?? null,
        now,
      )
      .run();
    return { id, duplicate: false };
  } catch {
    if (opts.generationKey) {
      const again = await db
        .prepare(`SELECT id FROM chat_messages WHERE generation_key = ?`)
        .bind(opts.generationKey)
        .first<{ id: string }>();
      if (again) return { id: again.id, duplicate: true };
    }
    throw new Error("Failed to insert chat message");
  }
}

export async function listChat(
  db: D1Database,
  caseId: string,
  sessionId: string,
) {
  return db
    .prepare(
      `SELECT m.id, m.run_id, m.role, m.content, m.created_at
       FROM chat_messages m
       JOIN cases c ON c.id = m.case_id
       WHERE m.case_id = ? AND c.session_id = ?
       ORDER BY m.created_at ASC`,
    )
    .bind(caseId, sessionId)
    .all();
}

export async function checkRateLimit(
  db: D1Database,
  sessionId: string,
  limit: number,
): Promise<boolean> {
  const bucket = new Date().toISOString().slice(0, 16); // per-minute
  const row = await db
    .prepare(
      `SELECT count FROM rate_limits WHERE session_id = ? AND bucket = ?`,
    )
    .bind(sessionId, bucket)
    .first<{ count: number }>();
  const count = row?.count ?? 0;
  if (count >= limit) return false;
  await db
    .prepare(
      `INSERT INTO rate_limits (session_id, bucket, count) VALUES (?, ?, 1)
       ON CONFLICT(session_id, bucket) DO UPDATE SET count = count + 1`,
    )
    .bind(sessionId, bucket)
    .run();
  return true;
}
