import { useEffect, useState } from "react";
import { api } from "./api";
import CustomerChat from "./CustomerChat";
import AdminDashboard from "./AdminDashboard";
import PolicyView from "./PolicyView";

type Tab = "customer" | "admin" | "policy";

export default function App() {
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || "customer");
  const [health, setHealth] = useState<{ ai_mode: string; provider: string; model: string | null } | null>(null);
  const [healthError, setHealthError] = useState(false);

  useEffect(() => { location.hash = tab; }, [tab]);
  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealthError(true));
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo">N</span> Northwind Goods · Refund Assistant</div>
        <nav>
          {(["customer", "admin", "policy"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t === "customer" ? "Customer chat" : t === "admin" ? "Support dashboard" : "Refund policy"}
            </button>
          ))}
        </nav>
        <div className="mode">
          {healthError ? <span className="pill denied">API offline</span>
            : health && (health.ai_mode === "llm"
              ? <span className="pill approved" title="LLM used for intake analysis and replies">AI: {health.provider === "groq" ? "Groq" : "Claude"} · {health.model}</span>
              : <span className="pill escalated" title="No LLM API key set; heuristic intake and template replies">AI: offline heuristics</span>)}
        </div>
      </header>
      <main>
        {tab === "customer" && <CustomerChat />}
        {tab === "admin" && <AdminDashboard />}
        {tab === "policy" && <PolicyView />}
      </main>
    </div>
  );
}
