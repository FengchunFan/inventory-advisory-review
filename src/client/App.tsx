import { useEffect, useState, useTransition } from "react";
import { api } from "./api";
import type { EvidenceResult } from "../shared/schemas";

interface CaseRow {
  id: string;
  title: string;
  status: string;
  created_at: string;
  advisory_id?: string;
}

interface RunRow {
  id: string;
  status: string;
  step: string;
  brief_status: string;
  error?: string | null;
  snapshot_id?: string;
  as_of?: string;
  created_at: string;
  updated_at: string;
}

interface ChatMsg {
  id: string;
  run_id?: string;
  role: string;
  content: string;
  created_at: string;
}

interface CaseDetail {
  case: {
    id: string;
    title: string;
    status: string;
    advisory: {
      id: string;
      title: string;
      package: string;
      affected_range: string;
      fixed_version: string;
      synthetic: boolean;
    };
  } | null;
  runs: RunRow[];
  snapshots: Array<{ id: string; snapshot_id: string; as_of: string }>;
}

function assessmentClass(a: string) {
  if (a === "potentially_affected") return "tag affected";
  if (a === "not_in_affected_range") return "tag ok";
  return "tag unknown";
}

function coverageClass(c: string) {
  if (c === "stale") return "tag stale";
  if (c === "missing") return "tag unknown";
  return "tag ok";
}

export function App() {
  const [aiMode, setAiMode] = useState<"mock" | "live">("mock");
  const [cases, setCases] = useState<CaseRow[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [result, setResult] = useState<EvidenceResult | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  const [briefStatus, setBriefStatus] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState(
    "Are any of our SaaS integrations affected? Who should follow up?",
  );
  const [ticket, setTicket] = useState<string | null>(null);
  const [selectedService, setSelectedService] = useState<string>("amer-scim-sync");
  const [compare, setCompare] = useState<
    Array<{ run: RunRow; result: EvidenceResult | null }>
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  async function refreshCases() {
    const data = await api<{ cases: CaseRow[] }>("/api/cases");
    setCases(data.cases);
    return data.cases;
  }

  async function loadCase(caseId: string) {
    const data = await api<CaseDetail>(`/api/cases/${caseId}`);
    setDetail(data);
    const runs = data.runs ?? [];
    const latest = runs[runs.length - 1];
    if (latest) {
      setSelectedRunId(latest.id);
      await loadRun(caseId, latest.id);
    } else {
      setSelectedRunId(null);
      setResult(null);
      setBrief(null);
    }
    const chat = await api<{ messages: ChatMsg[] }>(
      `/api/cases/${caseId}/chat`,
    );
    setMessages(chat.messages);
    setTicket(null);
    const cmp = await api<{
      comparisons: Array<{ run: RunRow; result: EvidenceResult | null }>;
    }>(`/api/cases/${caseId}/compare`);
    setCompare(cmp.comparisons);
    await refreshCases();
  }

  async function loadRun(caseId: string, runId: string) {
    const data = await api<{
      run: RunRow & { brief_text?: string | null; brief_status: string };
      result: EvidenceResult | null;
    }>(`/api/cases/${caseId}/runs/${runId}`);
    setResult(data.result);
    if (data.result) {
      setSelectedService((current) => {
        if (data.result?.services.some((s) => s.service_id === current)) {
          return current;
        }
        return (
          data.result?.services.find(
            (s) => s.assessment === "potentially_affected",
          )?.service_id ??
          data.result?.services[0]?.service_id ??
          current
        );
      });
    }
    setBrief(data.run.brief_text ?? null);
    setBriefStatus(data.run.brief_status);
    setSelectedRunId(runId);
  }

  useEffect(() => {
    (async () => {
      try {
        const health = await api<{ ai_mode: "mock" | "live" }>("/api/health");
        setAiMode(health.ai_mode);
        const list = await refreshCases();
        if (list[0]) {
          setSelectedCaseId(list[0].id);
          await loadCase(list[0].id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  async function withBusy(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const workflowSteps = (() => {
    const run = detail?.runs.find((r) => r.id === selectedRunId);
    const order = ["validate", "evaluate", "ai-brief", "persist"];
    const current = run?.step ?? "validate";
    const failed = run?.status === "failed";
    const completed = run?.status === "completed";
    const idx = order.indexOf(current);
    return order.map((step, i) => {
      let state: "done" | "active" | "pending" | "failed" = "pending";
      if (failed && i === idx) state = "failed";
      else if (completed || i < idx) state = "done";
      else if (i === idx) state = "active";
      return { step, state };
    });
  })();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>Inventory Advisory Review</h1>
          <p>
            Compare one dependency advisory with the services that might be
            running it. Demo only — no real CVEs.
          </p>
        </div>
        <div className="badges">
          <span className={`badge ${aiMode === "mock" ? "mock" : "live"}`}>
            AI_MODE={aiMode}
          </span>
          <span className="badge">npm ecosystem MVP</span>
          <span className="badge">session cookie auth</span>
        </div>
      </header>

      <div className="actions">
        <button
          className="btn primary"
          disabled={busy}
          onClick={() =>
            withBusy(async () => {
              const created = await api<{ case_id: string }>(
                "/api/demo/load",
                { method: "POST", body: "{}" },
              );
              await refreshCases();
              setSelectedCaseId(created.case_id);
              setTicket(null);
              await loadCase(created.case_id);
            })
          }
        >
          Load synthetic demos
        </button>
        <button
          className="btn"
          disabled={busy || !selectedCaseId}
          onClick={() =>
            withBusy(async () => {
              if (!selectedCaseId) return;
              const latestSnapshot =
                detail?.snapshots[detail.snapshots.length - 1];
              const out = await api<{
                run_id: string;
                mode?: string;
                result?: EvidenceResult;
                brief_text?: string;
                brief_status?: string;
              }>(`/api/cases/${selectedCaseId}/analyze`, {
                method: "POST",
                body: JSON.stringify({
                  user_question: chatInput,
                  snapshot_row_id: latestSnapshot?.id,
                }),
              });
              if (out.mode === "workflow") {
                const deadline = Date.now() + 30_000;
                while (Date.now() < deadline) {
                  await new Promise((resolve) => setTimeout(resolve, 400));
                  const polled = await api<{
                    run: {
                      status: string;
                      brief_text?: string | null;
                      brief_status: string;
                    };
                    result: EvidenceResult | null;
                  }>(`/api/cases/${selectedCaseId}/runs/${out.run_id}`);
                  if (
                    polled.run.status === "completed" ||
                    polled.run.status === "failed"
                  ) {
                    setResult(polled.result);
                    setBrief(polled.run.brief_text ?? null);
                    setBriefStatus(polled.run.brief_status);
                    setSelectedRunId(out.run_id);
                    break;
                  }
                }
              } else if (out.result) {
                setResult(out.result);
                setBrief(out.brief_text ?? null);
                setBriefStatus(out.brief_status ?? null);
                setSelectedRunId(out.run_id);
              }
              await loadCase(selectedCaseId);
            })
          }
        >
          Analyze
        </button>
        <button
          className="btn"
          disabled={busy || !selectedCaseId}
          onClick={() =>
            withBusy(async () => {
              if (!selectedCaseId) return;
              await api(`/api/cases/${selectedCaseId}/snapshots/demo-v2`, {
                method: "POST",
                body: "{}",
              });
              await loadCase(selectedCaseId);
            })
          }
        >
          Load updated demo snapshot
        </button>
        <label className="btn file-input">
          Upload inventory JSON
          <input
            type="file"
            accept="application/json,.json"
            hidden
            disabled={busy || !selectedCaseId}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file || !selectedCaseId) return;
              withBusy(async () => {
                const text = await file.text();
                let body: unknown;
                try {
                  body = JSON.parse(text);
                } catch {
                  throw new Error("Malformed JSON");
                }
                await api(`/api/cases/${selectedCaseId}/snapshots`, {
                  method: "POST",
                  body: JSON.stringify(body),
                });
                await loadCase(selectedCaseId);
              });
            }}
          />
        </label>
        <button
          className="btn"
          disabled={busy || !selectedCaseId || !selectedRunId}
          onClick={() =>
            withBusy(async () => {
              if (!selectedCaseId || !selectedService) return;
              const out = await api<{ markdown: string }>(
                `/api/cases/${selectedCaseId}/ticket`,
                {
                  method: "POST",
                  body: JSON.stringify({
                    service_id: selectedService,
                    run_id: selectedRunId,
                  }),
                },
              );
              setTicket(out.markdown);
            })
          }
        >
          Draft ticket
        </button>
      </div>

      {error && <div className="error">{error}</div>}

      <div className="layout">
        <aside className="panel">
          <h2>Cases</h2>
          <ul className="case-list">
            {cases.length === 0 && (
              <li className="meta">No cases yet — load the synthetic demos.</li>
            )}
            {cases.map((c) => (
              <li key={c.id}>
                <button
                  className={c.id === selectedCaseId ? "active" : ""}
                  onClick={() =>
                    startTransition(() => {
                      setSelectedCaseId(c.id);
                      withBusy(async () => loadCase(c.id));
                    })
                  }
                >
                  {c.title}
                  <span className="meta">
                    {c.status} · {c.advisory_id ?? c.id.slice(0, 12)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <main className="main">
          <section className="panel">
            <h2>Workflow progress</h2>
            <div className="steps">
              {workflowSteps.map((s) => (
                <div key={s.step} className={`step ${s.state}`}>
                  <span>{s.step}</span>
                  <span className="meta">{s.state}</span>
                </div>
              ))}
            </div>
            {briefStatus === "unavailable" && (
              <p className="error">
                AI brief unavailable — deterministic evidence is preserved.{" "}
                <button
                  className="btn"
                  disabled={busy || !selectedCaseId || !selectedRunId}
                  onClick={() =>
                    withBusy(async () => {
                      if (!selectedCaseId || !selectedRunId) return;
                      const out = await api<{
                        brief_text?: string;
                        brief_status?: string;
                      }>(
                        `/api/cases/${selectedCaseId}/runs/${selectedRunId}/retry-brief`,
                        { method: "POST", body: "{}" },
                      );
                      setBrief(out.brief_text ?? null);
                      setBriefStatus(out.brief_status ?? null);
                      await loadCase(selectedCaseId);
                    })
                  }
                >
                  Retry AI brief
                </button>
              </p>
            )}
          </section>

          <div className="grid-2">
            <section className="panel">
              <h2>Evidence table</h2>
              {result ? (
                <>
                  <div className="summary-row">
                    <span>run {result.run_id}</span>
                    <span>snapshot {result.snapshot_id}</span>
                    <span>as_of {result.as_of}</span>
                    <span>affected {result.summary.potentially_affected}</span>
                    <span>
                      outside {result.summary.not_in_affected_range}
                    </span>
                    <span>unknown {result.summary.unknown}</span>
                  </div>
                  {brief && (
                    <p style={{ color: "var(--muted)", fontSize: "0.9rem" }}>
                      <strong style={{ color: "var(--text)" }}>AI brief</strong>{" "}
                      ({aiMode}
                      {briefStatus ? ` · ${briefStatus}` : ""}): {brief}
                    </p>
                  )}
                  <table className="evidence">
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>Match</th>
                        <th>Coverage</th>
                        <th>Assessment</th>
                        <th>Owner / reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.services.map((s) => (
                        <tr key={s.service_id}>
                          <td>
                            <label>
                              <input
                                type="radio"
                                name="svc"
                                checked={selectedService === s.service_id}
                                onChange={() => setSelectedService(s.service_id)}
                              />{" "}
                              {s.service_id}
                            </label>
                          </td>
                          <td>
                            <span className="tag">{s.version_match}</span>
                          </td>
                          <td>
                            <span className={coverageClass(s.coverage)}>
                              {s.coverage}
                            </span>
                          </td>
                          <td>
                            <span className={assessmentClass(s.assessment)}>
                              {s.assessment}
                            </span>
                          </td>
                          <td>
                            <div>{s.owner}</div>
                            <div style={{ color: "var(--muted)" }}>{s.reason}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              ) : (
                <p className="meta">Run Analyze to populate evidence.</p>
              )}
            </section>

            <section className="panel chat">
              <h2>Chat</h2>
              <div className="chat-log">
                {messages.map((m) => (
                  <div key={m.id} className={`bubble ${m.role}`}>
                    <div className="meta">
                      {m.role}
                      {m.run_id ? ` · run ${m.run_id}` : ""}
                    </div>
                    {m.content}
                  </div>
                ))}
              </div>
              <form
                className="chat-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  withBusy(async () => {
                    if (!selectedCaseId) return;
                    await api(`/api/cases/${selectedCaseId}/chat`, {
                      method: "POST",
                      body: JSON.stringify({
                        content: chatInput,
                        run_id: selectedRunId,
                      }),
                    });
                    const chat = await api<{ messages: ChatMsg[] }>(
                      `/api/cases/${selectedCaseId}/chat`,
                    );
                    setMessages(chat.messages);
                  });
                }}
              >
                <textarea
                  value={chatInput}
                  maxLength={2000}
                  onChange={(e) => setChatInput(e.target.value)}
                />
                <button className="btn primary" disabled={busy || !selectedCaseId}>
                  Send
                </button>
              </form>
            </section>
          </div>

          <section className="panel compare">
            <h2>Run comparison</h2>
            {compare.length < 2 ? (
              <p className="meta">
                Load an updated snapshot and re-analyze to compare runs.
              </p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Snapshot</th>
                    <th>Affected</th>
                    <th>Outside</th>
                    <th>Unknown</th>
                  </tr>
                </thead>
                <tbody>
                  {compare.map(({ run, result: r }) => (
                    <tr key={run.id}>
                      <td>
                        <button
                          className="btn"
                          onClick={() =>
                            selectedCaseId &&
                            withBusy(() => loadRun(selectedCaseId, run.id))
                          }
                        >
                          {run.id.slice(0, 14)}…
                        </button>
                      </td>
                      <td>{run.snapshot_id}</td>
                      <td>{r?.summary.potentially_affected ?? "—"}</td>
                      <td>{r?.summary.not_in_affected_range ?? "—"}</td>
                      <td>{r?.summary.unknown ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel ticket">
            <h2>Ticket draft</h2>
            {ticket ? (
              <>
                <div className="actions">
                  <button
                    className="btn"
                    onClick={() => navigator.clipboard.writeText(ticket)}
                  >
                    Copy Markdown
                  </button>
                  <a
                    className="btn"
                    href={`data:text/markdown;charset=utf-8,${encodeURIComponent(ticket)}`}
                    download={`${selectedService}-ticket.md`}
                  >
                    Download
                  </a>
                </div>
                <pre>{ticket}</pre>
              </>
            ) : (
              <p className="meta">
                Select a service in the evidence table, then Draft ticket.
              </p>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
