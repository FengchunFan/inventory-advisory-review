/**
 * Minimal D1-compatible in-memory store for Vitest integration tests.
 */

type Row = Record<string, unknown>;

export class MemoryD1 {
  sessions = new Map<string, Row>();
  cases = new Map<string, Row>();
  snapshots = new Map<string, Row>();
  runs = new Map<string, Row>();
  results = new Map<string, Row>();
  chat = new Map<string, Row>();
  rates = new Map<string, Row>();

  prepare(query: string) {
    return new MemoryStatement(this, query);
  }

  async batch<T = unknown>(statements: MemoryStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const s of statements) {
      out.push((await s.run()) as D1Result<T>);
    }
    return out;
  }

  async exec(_query: string): Promise<D1ExecResult> {
    return { count: 0, duration: 0 };
  }

  withSession() {
    return this;
  }
}

function meta(changes = 0, rowsRead = 0): D1Meta & Record<string, unknown> {
  return {
    duration: 0,
    size_after: 0,
    rows_read: rowsRead,
    rows_written: changes,
    last_row_id: 0,
    changed_db: changes > 0,
    changes,
  };
}

class MemoryStatement {
  private params: unknown[] = [];

  constructor(
    private db: MemoryD1,
    private query: string,
  ) {}

  bind(...values: unknown[]) {
    this.params = values;
    return this;
  }

  async first<T = Row>(colName?: string): Promise<T | null> {
    const rows = this.select();
    const row = rows[0] as T | undefined;
    if (!row) return null;
    if (colName) return (row as Row)[colName] as T;
    return row;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.mutate();
    return { success: true, meta: meta(1), results: [] };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const results = this.select() as T[];
    return { success: true, meta: meta(0, results.length), results };
  }

  async raw<T = unknown[]>(_options?: unknown): Promise<T[]> {
    return [] as unknown as T[];
  }

  private mutate() {
    const q = this.query;
    const p = this.params;

    if (/INSERT INTO sessions/i.test(q)) {
      this.db.sessions.set(String(p[0]), {
        id: p[0],
        created_at: p[1],
        last_seen_at: p[2],
      });
      return;
    }
    if (/UPDATE sessions SET last_seen_at/i.test(q)) {
      const row = this.db.sessions.get(String(p[1]));
      if (row) row.last_seen_at = p[0];
      return;
    }
    if (/INSERT INTO cases/i.test(q)) {
      this.db.cases.set(String(p[0]), {
        id: p[0],
        session_id: p[1],
        title: p[2],
        status: "open",
        advisory_json: p[3],
        created_at: p[4],
        updated_at: p[5],
      });
      return;
    }
    if (/UPDATE cases SET status = 'triage'/i.test(q)) {
      const row = this.db.cases.get(String(p[1]));
      if (row) {
        row.status = "triage";
        row.updated_at = p[0];
      }
      return;
    }
    if (/UPDATE cases SET updated_at/i.test(q)) {
      const row = this.db.cases.get(String(p[1]));
      if (row) row.updated_at = p[0];
      return;
    }
    if (/INSERT INTO inventory_snapshots/i.test(q)) {
      for (const s of this.db.snapshots.values()) {
        if (s.case_id === p[1] && s.snapshot_id === p[2]) {
          throw new Error("UNIQUE constraint failed");
        }
      }
      this.db.snapshots.set(String(p[0]), {
        id: p[0],
        case_id: p[1],
        snapshot_id: p[2],
        as_of: p[3],
        payload_json: p[4],
        created_at: p[5],
      });
      return;
    }
    if (/INSERT INTO analysis_runs/i.test(q)) {
      for (const r of this.db.runs.values()) {
        if (r.case_id === p[1] && r.snapshot_row_id === p[2]) {
          throw new Error("UNIQUE constraint failed");
        }
      }
      this.db.runs.set(String(p[0]), {
        id: p[0],
        case_id: p[1],
        snapshot_row_id: p[2],
        status: "pending",
        step: "validate",
        brief_status: "pending",
        brief_text: null,
        error: null,
        created_at: p[3],
        updated_at: p[4],
      });
      return;
    }
    if (/UPDATE analysis_runs SET/i.test(q)) {
      const runId = String(p[p.length - 1]);
      const row = this.db.runs.get(runId);
      if (!row) return;
      const setClause = q
        .replace(/UPDATE analysis_runs SET/i, "")
        .replace(/WHERE id = \?/i, "")
        .trim();
      const keys = setClause.split(",").map((part) =>
        part.split("=")[0].trim(),
      );
      keys.forEach((key, i) => {
        row[key] = p[i];
      });
      return;
    }
    if (/INSERT INTO analysis_results/i.test(q)) {
      if (this.db.results.has(String(p[0]))) return;
      this.db.results.set(String(p[0]), {
        run_id: p[0],
        result_json: p[1],
        created_at: p[2],
      });
      return;
    }
    if (/INSERT INTO chat_messages/i.test(q)) {
      if (p[5]) {
        for (const m of this.db.chat.values()) {
          if (m.generation_key === p[5]) {
            throw new Error("UNIQUE constraint failed");
          }
        }
      }
      this.db.chat.set(String(p[0]), {
        id: p[0],
        case_id: p[1],
        run_id: p[2],
        role: p[3],
        content: p[4],
        generation_key: p[5],
        created_at: p[6],
      });
      return;
    }
    if (/INSERT INTO rate_limits/i.test(q)) {
      const key = `${p[0]}|${p[1]}`;
      const existing = this.db.rates.get(key);
      if (existing) existing.count = Number(existing.count) + 1;
      else
        this.db.rates.set(key, {
          session_id: p[0],
          bucket: p[1],
          count: 1,
        });
      return;
    }
  }

  private select(): Row[] {
    const q = this.query;
    const p = this.params;

    if (/FROM sessions WHERE id/i.test(q)) {
      const row = this.db.sessions.get(String(p[0]));
      return row ? [row] : [];
    }
    if (/SELECT id FROM cases WHERE id = \? AND session_id/i.test(q)) {
      const row = this.db.cases.get(String(p[0]));
      return row && row.session_id === p[1] ? [{ id: row.id }] : [];
    }
    if (/FROM cases WHERE id = \? AND session_id/i.test(q)) {
      const row = this.db.cases.get(String(p[0]));
      return row && row.session_id === p[1] ? [row] : [];
    }
    if (/FROM cases WHERE session_id/i.test(q)) {
      return [...this.db.cases.values()]
        .filter((c) => c.session_id === p[0])
        .map((c) => ({
          ...c,
          advisory_id: JSON.parse(String(c.advisory_json)).id,
        }));
    }
    if (/SELECT advisory_json FROM cases WHERE id/i.test(q)) {
      const row = this.db.cases.get(String(p[0]));
      return row ? [{ advisory_json: row.advisory_json }] : [];
    }
    if (/SELECT payload_json FROM inventory_snapshots WHERE id/i.test(q)) {
      const row = this.db.snapshots.get(String(p[0]));
      return row ? [{ payload_json: row.payload_json }] : [];
    }
    if (/SELECT id FROM inventory_snapshots WHERE id/i.test(q)) {
      const row = this.db.snapshots.get(String(p[0]));
      return row ? [{ id: row.id }] : [];
    }
    if (
      /FROM inventory_snapshots WHERE case_id = \? AND snapshot_id/i.test(q)
    ) {
      for (const s of this.db.snapshots.values()) {
        if (s.case_id === p[0] && s.snapshot_id === p[1]) return [s];
      }
      return [];
    }
    if (/FROM inventory_snapshots s/i.test(q)) {
      return [...this.db.snapshots.values()]
        .filter((s) => {
          const c = this.db.cases.get(String(s.case_id));
          return s.case_id === p[0] && c?.session_id === p[1];
        })
        .sort((a, b) =>
          String(a.created_at).localeCompare(String(b.created_at)),
        );
    }
    if (
      /FROM analysis_runs WHERE case_id = \? AND snapshot_row_id/i.test(q)
    ) {
      for (const r of this.db.runs.values()) {
        if (r.case_id === p[0] && r.snapshot_row_id === p[1]) return [r];
      }
      return [];
    }
    if (/FROM analysis_runs r[\s\S]*r\.id = \?/i.test(q)) {
      const r = this.db.runs.get(String(p[0]));
      if (!r) return [];
      const c = this.db.cases.get(String(r.case_id));
      if (!c || c.session_id !== p[1]) return [];
      return [r];
    }
    if (/FROM analysis_runs r[\s\S]*r\.case_id = \?/i.test(q)) {
      return [...this.db.runs.values()]
        .filter((r) => {
          const c = this.db.cases.get(String(r.case_id));
          return r.case_id === p[0] && c?.session_id === p[1];
        })
        .map((r) => {
          const s = this.db.snapshots.get(String(r.snapshot_row_id));
          return {
            ...r,
            snapshot_id: s?.snapshot_id,
            as_of: s?.as_of,
          } as Row;
        })
        .sort((a, b) =>
          String(a.created_at).localeCompare(String(b.created_at)),
        );
    }
    if (/SELECT result_json FROM analysis_results WHERE run_id/i.test(q)) {
      const row = this.db.results.get(String(p[0]));
      return row ? [row] : [];
    }
    if (/FROM analysis_results ar/i.test(q)) {
      const row = this.db.results.get(String(p[0]));
      if (!row) return [];
      const r = this.db.runs.get(String(row.run_id));
      const c = r ? this.db.cases.get(String(r.case_id)) : null;
      if (!c || c.session_id !== p[1]) return [];
      return [row];
    }
    if (/FROM chat_messages WHERE generation_key/i.test(q)) {
      for (const m of this.db.chat.values()) {
        if (m.generation_key === p[0]) return [m];
      }
      return [];
    }
    if (/FROM chat_messages m/i.test(q)) {
      return [...this.db.chat.values()]
        .filter((m) => {
          const c = this.db.cases.get(String(m.case_id));
          return m.case_id === p[0] && c?.session_id === p[1];
        })
        .sort((a, b) =>
          String(a.created_at).localeCompare(String(b.created_at)),
        );
    }
    if (/FROM rate_limits/i.test(q)) {
      const row = this.db.rates.get(`${p[0]}|${p[1]}`);
      return row ? [row] : [];
    }
    return [];
  }
}

export function createMemoryDb(): D1Database {
  return new MemoryD1() as unknown as D1Database;
}
