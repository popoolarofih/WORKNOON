import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { AdminDetail, AdminRow, api, ApiError, Decision, humanize, money, Stats, when } from "./api";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  RefreshIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldIcon,
  SparklesIcon,
  XCircleIcon,
  XIcon,
} from "./icons";

const TOKEN_KEY = "refund-admin-token";
const FILTERS: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "escalated", label: "Escalated" },
  { value: "approved", label: "Approved" },
  { value: "denied", label: "Denied" },
];

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export default function AdminDashboard() {
  const [token, setToken] = useState(readToken);
  const [tokenDraft, setTokenDraft] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [filter, setFilter] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setRefreshing(true);
    try {
      const [list, s] = await Promise.all([api.adminList(token, filter || undefined), api.adminStats(token)]);
      setRows(list.items);
      setStats(s);
      setAuthError(null);
      setInitialLoaded(true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setAuthError("Token rejected. Check the ADMIN_TOKEN value and try again.");
        setToken("");
        try {
          localStorage.removeItem(TOKEN_KEY);
        } catch { /* ignore */ }
      }
    } finally {
      setRefreshing(false);
    }
  }, [token, filter]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyOpen && r.status !== "open") return false;
      if (!q) return true;
      return (
        String(r.id).includes(q) ||
        r.customer_name.toLowerCase().includes(q) ||
        r.customer_id.toLowerCase().includes(q) ||
        (r.order_id ?? "").toLowerCase().includes(q) ||
        r.reason_category.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q)
      );
    });
  }, [rows, onlyOpen, search]);

  function signIn(e: FormEvent) {
    e.preventDefault();
    if (!tokenDraft.trim()) {
      setAuthError("Enter an admin token before signing in.");
      return;
    }
    setAuthError(null);
    try {
      localStorage.setItem(TOKEN_KEY, tokenDraft.trim());
    } catch { /* ignore */ }
    setToken(tokenDraft.trim());
  }

  async function handleReset() {
    await api.adminReset(token);
    setConfirmReset(false);
    setSelected(null);
    load();
  }

  if (!token) {
    return (
      <div className="signin-wrap">
        <form className="card signin" onSubmit={signIn} noValidate>
          <div className="signin-icon">
            <LockIcon size={20} />
          </div>
          <h1 className="heading-6">Support dashboard</h1>
          <p className="body-6 muted">
            Sign in with the <code>ADMIN_TOKEN</code> to review escalated claims, inspect intake
            analysis, and view the audit log.
          </p>

          <div className="token-input-wrap">
            <input
              type={showToken ? "text" : "password"}
              value={tokenDraft}
              onChange={(e) => {
                setTokenDraft(e.target.value);
                if (authError) setAuthError(null);
              }}
              placeholder="Enter admin token…"
              aria-label="Admin token"
              required
              autoFocus
            />
            <button
              type="button"
              className="icon-btn input-eye"
              onClick={() => setShowToken((s) => !s)}
              aria-label={showToken ? "Hide token" : "Show token"}
            >
              {showToken ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
          </div>

          {authError && (
            <div className="inline-error caption-2" role="alert">
              <AlertTriangleIcon size={14} />
              <span>{authError}</span>
            </div>
          )}

          <div className="signin-actions">
            <button type="submit" className="primary button-md">
              Sign in
            </button>
            <button
              type="button"
              className="ghost-btn button-sm"
              onClick={() => {
                setTokenDraft("admin-demo-token");
                setAuthError(null);
              }}
            >
              Fill demo token (<code>admin-demo-token</code>)
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="admin">
      {stats ? (
        <div className="stats">
          <Stat label="Total requests" value={stats.total} />
          <Stat label="Approved" value={stats.approved} tone="approved" />
          <Stat label="Denied" value={stats.denied} tone="denied" />
          <Stat label="Escalated" value={stats.escalated} tone="escalated" />
          <Stat
            label="Awaiting review"
            value={stats.open_reviews}
            tone={stats.open_reviews ? "escalated" : undefined}
            highlight={stats.open_reviews > 0}
          />
          <Stat label="Total refunded" value={money(stats.refunded_amount)} />
          <Stat
            label="Injection attempts"
            value={stats.injection_attempts}
            tone={stats.injection_attempts ? "denied" : undefined}
            highlight={stats.injection_attempts > 0}
          />
        </div>
      ) : (
        <div className="stats" aria-hidden="true">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="card stat">
              <div className="skeleton skeleton-sm" />
              <div className="skeleton skeleton-lg" />
            </div>
          ))}
        </div>
      )}

      {confirmReset && (
        <div className="card confirm-bar">
          <div className="confirm-bar-msg body-5">
            <AlertTriangleIcon size={16} />
            <span>Delete all refund requests and restore the original seed data?</span>
          </div>
          <div className="confirm-bar-actions">
            <button type="button" className="button-sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
            <button type="button" className="deny button-sm" onClick={handleReset}>
              Yes, reset data
            </button>
          </div>
        </div>
      )}

      <div className="admin-body">
        <section className="card list-card">
          <div className="list-head">
            <div className="filters-row">
              <div className="segmented">
                {FILTERS.map((f) => (
                  <button
                    type="button"
                    key={f.value}
                    className={`button-xsm ${filter === f.value ? "seg-btn active" : "seg-btn"}`}
                    onClick={() => setFilter(f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`toggle-pill button-xsm ${onlyOpen ? "active" : ""}`}
                onClick={() => setOnlyOpen((v) => !v)}
              >
                <ClockIcon size={14} />
                <span>Needs review</span>
                {stats && stats.open_reviews > 0 && <span className="count-pill caption-3">{stats.open_reviews}</span>}
              </button>
            </div>

            <div className="actions">
              <div className="search-wrap">
                <SearchIcon size={14} />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search customer, order, #ID…"
                  aria-label="Search refund requests"
                />
              </div>
              <button type="button" className="button-xsm" onClick={load} title="Refresh queue">
                <RefreshIcon size={14} className={refreshing ? "spin" : ""} />
                <span className="hide-sm">Refresh</span>
              </button>
              <button type="button" className="button-xsm" onClick={() => setConfirmReset(true)}>
                <RotateCcwIcon size={14} />
                <span className="hide-sm">Reset demo data</span>
              </button>
              <button
                type="button"
                className="button-xsm"
                onClick={() => {
                  try {
                    localStorage.removeItem(TOKEN_KEY);
                  } catch { /* ignore */ }
                  setToken("");
                }}
              >
                Sign out
              </button>
            </div>
          </div>

          {!initialLoaded ? (
            <div className="skeleton-table" aria-label="Loading refund requests">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="skeleton skeleton-row" />
              ))}
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="empty-list">
              <p className="body-6 muted">
                {rows.length === 0
                  ? "No refund requests yet. Submit one from the Customer chat tab."
                  : "No refund requests match your current filter."}
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr className="caption-3">
                    <th>#</th>
                    <th>When</th>
                    <th>Customer</th>
                    <th>Order</th>
                    <th>Reason</th>
                    <th>Amount</th>
                    <th>Decision</th>
                    <th>Risk flags</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((r) => (
                    <tr
                      key={r.id}
                      className={selected === r.id ? "selected" : ""}
                      onClick={() => setSelected(r.id)}
                    >
                      <td>
                        <code className="caption-3">#{r.id}</code>
                      </td>
                      <td className="nowrap muted caption-5">{when(r.created_at)}</td>
                      <td>
                        <div className="body-5">{r.customer_name}</div>
                        <div className="muted caption-5">{r.customer_id}</div>
                      </td>
                      <td>{r.order_id ? <code className="order-chip">{r.order_id}</code> : <span className="muted">—</span>}</td>
                      <td>
                        <span className="reason-tag caption-4">{humanize(r.reason_category)}</span>
                      </td>
                      <td className="tabular nowrap">
                        <span className="body-4">{money(r.decision === "denied" ? r.requested_amount : r.refund_amount)}</span>
                      </td>
                      <td>
                        <div className="decision-cell">
                          <DecisionPill decision={r.decision} />
                          {r.status === "open" && <span className="tag warn caption-4">needs review</span>}
                          {r.decided_by === "human" && <span className="tag info caption-4">human</span>}
                        </div>
                      </td>
                      <td>
                        <div className="flags-cell">
                          {r.risk_flags.length === 0 ? (
                            <span className="muted caption-5">—</span>
                          ) : (
                            r.risk_flags.map((f) => (
                              <span key={f} className="flag caption-4">
                                {humanize(f)}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selected !== null && (
          <DetailPanel
            key={selected}
            id={selected}
            token={token}
            onChanged={load}
            onClose={() => setSelected(null)}
          />
        )}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
  highlight,
}: {
  label: string;
  value: string | number;
  tone?: string;
  highlight?: boolean;
}) {
  return (
    <div className={`card stat ${tone ?? ""} ${highlight ? "highlight" : ""}`}>
      <div className="caption-4 muted">{label}</div>
      <div className="stat-value heading-5 tabular">{value}</div>
    </div>
  );
}

function DecisionPill({ decision }: { decision: Decision }) {
  return <span className={`pill caption-3 ${decision}`}>{decision}</span>;
}

function DetailPanel({
  id,
  token,
  onChanged,
  onClose,
}: {
  id: number;
  token: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<AdminDetail | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .adminDetail(token, id)
      .then(setD)
      .catch((e) => setError(e.message));
  }, [id, token]);

  async function review(decision: "approved" | "denied") {
    if (note.trim().length < 3) {
      setError("Add a reviewer note of at least 3 characters before deciding.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setD(await api.adminReview(token, id, decision, note));
      setNote("");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Review failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!d) {
    return (
      <aside className="card detail">
        {error ? (
          <p className="error-text body-6">{error}</p>
        ) : (
          <div className="skeleton-table" aria-label="Loading request details">
            <div className="skeleton skeleton-lg" />
            <div className="skeleton skeleton-row" />
            <div className="skeleton skeleton-row" />
          </div>
        )}
      </aside>
    );
  }

  const c = d.ai_analysis.classification;
  const escalationReasons = [
    ...new Set([
      ...d.rule_trace.filter((t) => t.outcome === "escalate").map((t) => `${t.rule}: ${t.detail}`),
      ...d.item_results.filter((i) => i.outcome === "escalated").map((i) => `${i.rule}: ${i.reason}`),
    ]),
  ];

  return (
    <aside className="card detail">
      <div className="detail-head">
        <div className="detail-title-group">
          <h2 className="heading-6">Request #{d.id}</h2>
          <DecisionPill decision={d.decision} />
          {d.decided_by === "human" && <span className="tag info caption-4">human</span>}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close detail panel">
          <XIcon size={16} />
        </button>
      </div>

      <div className="detail-meta caption-2">
        <strong className="body-4">{d.customer.name}</strong>
        <span className="muted">({d.customer.id})</span>
        <span className={`tier-badge caption-3 ${d.customer.tier}`}>{d.customer.tier}</span>
        <span className="muted">·</span>
        {d.order_id ? <code className="order-chip">{d.order_id}</code> : <span className="muted">no order</span>}
        <span className="muted">·</span>
        <span className="muted">{when(d.created_at)}</span>
      </div>

      {d.status === "open" && (
        <div className="review-box">
          <div className="review-header">
            <AlertTriangleIcon size={16} />
            <h3 className="caption-3">Human review required</h3>
          </div>
          {escalationReasons.length > 0 && (
            <ul className="escalation-reasons caption-2">
              {escalationReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <textarea
            rows={2}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Reviewer note (at least 3 characters, kept in audit log)…"
          />
          {error && <p className="error-text caption-2">{error}</p>}
          <div className="review-actions">
            <button
              type="button"
              className="approve button-sm"
              disabled={busy || note.trim().length < 3}
              onClick={() => review("approved")}
            >
              <CheckCircleIcon size={14} />
              <span>Approve {money(d.refund_amount)}</span>
            </button>
            <button
              type="button"
              className="deny button-sm"
              disabled={busy || note.trim().length < 3}
              onClick={() => review("denied")}
            >
              <XCircleIcon size={14} />
              <span>Deny</span>
            </button>
          </div>
        </div>
      )}

      {d.reviewer_note && (
        <div className="reviewer-note-card">
          <div className="caption-5 muted">Reviewer note {d.reviewed_at ? `· ${when(d.reviewed_at)}` : ""}</div>
          <div className="body-6">{d.reviewer_note}</div>
        </div>
      )}

      <div className="detail-section">
        <h3 className="caption-3 muted">Conversation</h3>
        <div className="quote-stack">
          <div>
            <div className="caption-5 muted" style={{ marginBottom: "4px" }}>Customer message</div>
            <blockquote className="body-6">{d.message}</blockquote>
          </div>
          <div>
            <div className="caption-5 muted" style={{ marginBottom: "4px" }}>Reply sent</div>
            <blockquote className="reply body-6">{d.reply}</blockquote>
          </div>
        </div>
      </div>

      <div className="detail-section">
        <div className="section-title-row">
          <h3 className="caption-3 muted" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <SparklesIcon size={13} />
            <span>Intake analysis</span>
          </h3>
          <span className="muted caption-5">
            {d.ai_analysis.mode} · <strong className="tabular">{d.ai_analysis.latency_ms} ms</strong>
          </span>
        </div>

        <div className="analysis-card">
          <dl className="kv body-6">
            <dt className="caption-2">Summary</dt>
            <dd>{c.summary}</dd>
            <dt className="caption-2">Reason</dt>
            <dd>
              <span className="reason-tag caption-4">{humanize(c.reason_category)}</span>
            </dd>
            <dt className="caption-2">Confidence</dt>
            <dd className="confidence-cell">
              <div className="confidence-bar">
                <div className="confidence-fill" style={{ width: `${Math.round(c.confidence * 100)}%` }} />
              </div>
              <span className="tabular caption-4">{(c.confidence * 100).toFixed(0)}%</span>
            </dd>
            <dt className="caption-2">Item condition</dt>
            <dd>{humanize(c.item_condition)}</dd>
            {c.claimed_amount !== null && (
              <>
                <dt className="caption-2">Claimed amount</dt>
                <dd className="tabular">{money(c.claimed_amount)}</dd>
              </>
            )}
            <dt className="caption-2">Manipulation</dt>
            <dd>
              {c.manipulation_detected ? (
                <span className="guard-alert caption-1">
                  <ShieldIcon size={14} /> Flagged by intake check
                </span>
              ) : (
                <span className="guard-ok caption-1">None detected</span>
              )}
            </dd>
            <dt className="caption-2">Injection guard</dt>
            <dd>
              {d.ai_analysis.injection_signals.length ? (
                <span className="guard-alert caption-1">
                  <ShieldIcon size={14} /> {d.ai_analysis.injection_signals.join(", ")}
                </span>
              ) : (
                <span className="guard-ok caption-1">Clean</span>
              )}
            </dd>
            {c.conflicting_claims && (
              <>
                <dt className="caption-2">Conflict</dt>
                <dd className="guard-alert caption-1">{c.conflict_notes}</dd>
              </>
            )}
            {d.ai_analysis.error && (
              <>
                <dt className="caption-2">Fallback</dt>
                <dd className="error-text">{d.ai_analysis.error}</dd>
              </>
            )}
            {d.ai_analysis.reply_guard && (
              <>
                <dt className="caption-2">Reply guard</dt>
                <dd className="error-text">{d.ai_analysis.reply_guard}</dd>
              </>
            )}
          </dl>
        </div>
      </div>

      <div className="detail-section">
        <h3 className="caption-3 muted">Item evaluation</h3>
        <div className="table-wrap">
          <table className="compact">
            <tbody>
              {d.item_results.map((i) => (
                <tr key={i.sku}>
                  <td>
                    <div className="body-5">{i.name}</div>
                    <div className="muted caption-5">
                      <code>{i.rule}</code> {i.reason}
                    </div>
                  </td>
                  <td className="tabular nowrap body-5">{money(i.amount)}</td>
                  <td className="nowrap">
                    <DecisionPill decision={i.outcome} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="detail-section">
        <h3 className="caption-3 muted">Policy trace</h3>
        <ol className="trace">
          {d.rule_trace.map((t, i) => (
            <li key={i} className={`trace-item caption-2 t-${t.outcome}`}>
              <code className="rule-badge caption-3">{t.rule}</code>
              <span className={`outcome-badge caption-3 ${t.outcome}`}>{t.outcome}</span>
              <span className="text-secondary">{t.detail}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="detail-section">
        <h3 className="caption-3 muted">Audit log</h3>
        <ul className="audit">
          {d.events.map((e, i) => (
            <li key={i} className="audit-item">
              <div className="audit-head caption-2">
                <span className="actor-badge caption-3">{e.actor}</span>
                <strong>{humanize(e.event)}</strong>
                <span className="muted caption-5 audit-time">{when(e.at)}</span>
              </div>
              <code className="audit-json">{JSON.stringify(e.detail)}</code>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
