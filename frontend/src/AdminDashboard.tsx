import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminDetail, AdminRow, api, ApiError, Decision, money, Stats, when } from "./api";

const TOKEN_KEY = "refund-admin-token";
const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" }, { value: "escalated", label: "Escalated" },
  { value: "approved", label: "Approved" }, { value: "denied", label: "Denied" },
];

function readToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; }
}

export default function AdminDashboard() {
  const [token, setToken] = useState(readToken);
  const [tokenDraft, setTokenDraft] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [list, s] = await Promise.all([api.adminList(token, filter || undefined), api.adminStats(token)]);
      setRows(list.items); setStats(s); setAuthError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setAuthError("That token was rejected."); setToken("");
        try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
      }
    }
  }, [token, filter]);

  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [load]);

  function signIn(e: FormEvent) {
    e.preventDefault();
    try { localStorage.setItem(TOKEN_KEY, tokenDraft); } catch { /* ignore */ }
    setToken(tokenDraft);
  }

  if (!token) {
    return (
      <form className="card signin" onSubmit={signIn}>
        <h2>Support dashboard</h2>
        <p className="muted">Enter the admin token (the <code>ADMIN_TOKEN</code> env var; the demo default is <code>admin-demo-token</code>).</p>
        <input type="password" value={tokenDraft} onChange={(e) => setTokenDraft(e.target.value)} placeholder="Admin token" autoFocus />
        {authError && <p className="error">{authError}</p>}
        <button className="primary" disabled={!tokenDraft}>Sign in</button>
      </form>
    );
  }

  return (
    <div className="admin">
      {stats && (
        <div className="stats">
          <Stat label="Requests" value={stats.total} />
          <Stat label="Approved" value={stats.approved} tone="approved" />
          <Stat label="Denied" value={stats.denied} tone="denied" />
          <Stat label="Escalated" value={stats.escalated} tone="escalated" />
          <Stat label="Awaiting review" value={stats.open_reviews} tone={stats.open_reviews ? "escalated" : undefined} />
          <Stat label="Refunded" value={money(stats.refunded_amount)} />
          <Stat label="Injection attempts" value={stats.injection_attempts} tone={stats.injection_attempts ? "denied" : undefined} />
        </div>
      )}
      <div className="admin-body">
        <section className="card list">
          <div className="list-head">
            <div className="filters">
              {FILTERS.map((f) => (
                <button key={f.value} className={filter === f.value ? "tab active" : "tab"} onClick={() => setFilter(f.value)}>{f.label}</button>
              ))}
            </div>
            <div className="actions">
              <button onClick={load}>Refresh</button>
              <button onClick={async () => {
                if (confirm("Delete all refund requests and restore the seed data?")) { await api.adminReset(token); setSelected(null); load(); }
              }}>Reset demo data</button>
              <button onClick={() => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } setToken(""); }}>Sign out</button>
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="muted empty-list">No refund requests yet. Submit one from the Customer chat tab.</p>
          ) : (
            <table>
              <thead>
                <tr><th>#</th><th>When</th><th>Customer</th><th>Order</th><th>Reason</th><th>Amount</th><th>Decision</th><th>Flags</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={selected === r.id ? "selected" : ""} onClick={() => setSelected(r.id)}>
                    <td>{r.id}</td>
                    <td className="nowrap">{when(r.created_at)}</td>
                    <td>{r.customer_name}</td>
                    <td>{r.order_id ?? "—"}</td>
                    <td>{r.reason_category.replace("_", " ")}</td>
                    <td>{money(r.decision === "denied" ? r.requested_amount : r.refund_amount)}</td>
                    <td>
                      <DecisionPill decision={r.decision} />
                      {r.status === "open" && <span className="tag">needs review</span>}
                      {r.decided_by === "human" && <span className="tag">human</span>}
                    </td>
                    <td>{r.risk_flags.map((f) => <span key={f} className="flag">{f.replace(/_/g, " ")}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {selected !== null && <DetailPanel key={selected} id={selected} token={token} onChanged={load} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return <div className={`card stat ${tone ?? ""}`}><div className="stat-value">{value}</div><div className="muted small">{label}</div></div>;
}

function DecisionPill({ decision }: { decision: Decision }) {
  return <span className={`pill ${decision}`}>{decision}</span>;
}

function DetailPanel({ id, token, onChanged, onClose }: { id: number; token: string; onChanged: () => void; onClose: () => void }) {
  const [d, setD] = useState<AdminDetail | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.adminDetail(token, id).then(setD).catch((e) => setError(e.message)); }, [id, token]);

  async function review(decision: "approved" | "denied") {
    setBusy(true); setError(null);
    try { setD(await api.adminReview(token, id, decision, note)); setNote(""); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "Review failed"); }
    finally { setBusy(false); }
  }

  if (!d) return <aside className="card detail">{error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}</aside>;
  const c = d.ai_analysis.classification;

  return (
    <aside className="card detail">
      <div className="detail-head">
        <h2>Request #{d.id} <DecisionPill decision={d.decision} /></h2>
        <button onClick={onClose} aria-label="Close">×</button>
      </div>
      <p className="muted small">{d.customer.name} ({d.customer.id}, {d.customer.tier}) · {d.order_id ?? "no order"} · {when(d.created_at)} · decided by {d.decided_by}</p>

      <h3>Customer message</h3>
      <blockquote>{d.message}</blockquote>

      <h3>Reply sent</h3>
      <blockquote className="reply">{d.reply}</blockquote>

      {d.status === "open" && (
        <div className="review">
          <h3>Human review</h3>
          <p className="small">Escalated because:</p>
          <ul className="small">
            {[...new Set([
              ...d.rule_trace.filter((t) => t.outcome === "escalate").map((t) => `${t.rule}: ${t.detail}`),
              ...d.item_results.filter((i) => i.outcome === "escalated").map((i) => `${i.rule}: ${i.reason}`),
            ])].map((r) => <li key={r}>{r}</li>)}
          </ul>
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reviewer note (required, kept in the audit log)" />
          {error && <p className="error">{error}</p>}
          <div className="review-actions">
            <button className="approve" disabled={busy || note.trim().length < 3} onClick={() => review("approved")}>Approve {money(d.refund_amount)}</button>
            <button className="deny" disabled={busy || note.trim().length < 3} onClick={() => review("denied")}>Deny</button>
          </div>
        </div>
      )}
      {d.reviewer_note && <p><strong>Reviewer note:</strong> {d.reviewer_note}</p>}

      <h3>AI analysis <span className="muted small">({d.ai_analysis.mode}{d.ai_analysis.model ? ` · ${d.ai_analysis.model}` : ""} · {d.ai_analysis.latency_ms} ms)</span></h3>
      <dl className="kv">
        <dt>Summary</dt><dd>{c.summary}</dd>
        <dt>Reason</dt><dd>{c.reason_category.replace("_", " ")} (confidence {c.confidence.toFixed(2)})</dd>
        <dt>Item condition</dt><dd>{c.item_condition}</dd>
        {c.claimed_amount !== null && <><dt>Claimed amount</dt><dd>{money(c.claimed_amount)}</dd></>}
        <dt>Manipulation</dt><dd>{c.manipulation_detected ? "⚠ flagged by model" : "none detected by model"}</dd>
        <dt>Injection guard</dt><dd>{d.ai_analysis.injection_signals.length ? `⚠ ${d.ai_analysis.injection_signals.join(", ")}` : "clean"}</dd>
        {c.conflicting_claims && <><dt>Conflict</dt><dd>⚠ {c.conflict_notes}</dd></>}
        {d.ai_analysis.error && <><dt>AI fallback</dt><dd className="error">{d.ai_analysis.error}</dd></>}
        {d.ai_analysis.reply_guard && <><dt>Reply guard</dt><dd className="error">{d.ai_analysis.reply_guard}</dd></>}
      </dl>

      <h3>Items</h3>
      <table className="compact">
        <tbody>
          {d.item_results.map((i) => (
            <tr key={i.sku}><td>{i.name}</td><td>{money(i.amount)}</td><td><DecisionPill decision={i.outcome} /></td><td><code>{i.rule}</code> {i.reason}</td></tr>
          ))}
        </tbody>
      </table>

      <h3>Policy trace</h3>
      <ol className="trace">
        {d.rule_trace.map((t, i) => (
          <li key={i} className={`t-${t.outcome}`}><code>{t.rule}</code> <span className="outcome">{t.outcome}</span> {t.detail}</li>
        ))}
      </ol>

      <h3>Audit log</h3>
      <ul className="audit">
        {d.events.map((e, i) => (
          <li key={i}><span className="muted small">{when(e.at)}</span> <strong>{e.actor}</strong> {e.event.replace(/_/g, " ")}
            <code className="small">{JSON.stringify(e.detail)}</code></li>
        ))}
      </ul>
    </aside>
  );
}
