export type Decision = "approved" | "denied" | "escalated";

export interface Customer { id: string; name: string; email: string; tier: string; scenario: string }
export interface OrderItem { sku: string; name: string; category: string; price: number; qty: number; final_sale: boolean; refund_status: string }
export interface Order { id: string; status: string; ordered_at: string; delivered_at: string | null; days_since_delivery: number | null; total: number; items: OrderItem[] }

export interface PublicRequest {
  id: number; created_at: string; order_id: string | null; decision: Decision; status: string;
  refund_amount: number; reply: string;
  items: { sku: string; name: string; amount: number; outcome: Decision }[];
}

export type SubmitResult =
  | { type: "decision"; request: PublicRequest }
  | { type: "needs_info"; reply: string; orders: { id: string; status: string; total: number; items: string[] }[]; ai_mode: string };

export interface AdminRow {
  id: number; created_at: string; customer_name: string; customer_id: string; order_id: string | null;
  decision: Decision; status: string; decided_by: string; refund_amount: number; requested_amount: number;
  reason_category: string; rules_applied: string[]; risk_flags: string[]; summary: string; ai_mode: string;
}

export interface AdminDetail extends PublicRequest {
  customer: { id: string; name: string; email: string; tier: string };
  message: string; decided_by: string; requested_amount: number; reason_category: string;
  rules_applied: string[]; risk_flags: string[];
  item_results: { sku: string; name: string; amount: number; outcome: Decision; rule: string; reason: string }[];
  rule_trace: { rule: string; outcome: string; detail: string }[];
  ai_analysis: {
    mode: string; model: string | null; latency_ms: number; error: string | null;
    classification: { reason_category: string; confidence: number; summary: string; item_condition: string;
      manipulation_detected: boolean; conflicting_claims: boolean; conflict_notes: string; claimed_amount: number | null; item_skus: string[] };
    injection_signals: string[]; reply_mode: string; reply_error: string | null; reply_guard: string | null;
  };
  reviewer_note: string | null; reviewed_at: string | null;
  events: { at: string; actor: string; event: string; detail: Record<string, unknown> }[];
}

export interface Stats {
  total: number; approved: number; denied: number; escalated: number; open_reviews: number;
  refunded_amount: number; injection_attempts: number; ai_mode: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(path: string, init: RequestInit = {}, adminToken?: string): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (adminToken) headers["X-Admin-Token"] = adminToken;
  const res = await fetch(path, { ...init, headers: { ...headers, ...(init.headers as Record<string, string>) } });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const body = await res.json();
      msg = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail ?? body);
    } catch { /* non-JSON error */ }
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string; ai_mode: string; provider: string; model: string | null }>("/api/health"),
  policy: () => request<{ markdown: string }>("/api/policy"),
  customers: () => request<Customer[]>("/api/customers"),
  orders: (customerId: string) => request<Order[]>(`/api/customers/${encodeURIComponent(customerId)}/orders`),
  customerRequests: (customerId: string) =>
    request<PublicRequest[]>(`/api/customers/${encodeURIComponent(customerId)}/refund-requests`),
  submit: (customer_id: string, message: string, order_id: string | null) =>
    request<SubmitResult>("/api/refund-requests", { method: "POST", body: JSON.stringify({ customer_id, message, order_id }) }),
  adminList: (token: string, decision?: string) =>
    request<{ total: number; items: AdminRow[] }>(`/api/admin/refund-requests?limit=100${decision ? `&decision=${decision}` : ""}`, {}, token),
  adminDetail: (token: string, id: number) => request<AdminDetail>(`/api/admin/refund-requests/${id}`, {}, token),
  adminStats: (token: string) => request<Stats>("/api/admin/stats", {}, token),
  adminReview: (token: string, id: number, decision: "approved" | "denied", note: string) =>
    request<AdminDetail>(`/api/admin/refund-requests/${id}/review`, { method: "POST", body: JSON.stringify({ decision, note }) }, token),
  adminReset: (token: string) => request<{ status: string }>("/api/admin/reset", { method: "POST" }, token),
};

export const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
export const humanize = (s: string) => s.replace(/_/g, " ");
