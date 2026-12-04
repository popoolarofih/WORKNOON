import { useEffect, useState } from "react";
import AdminDashboard from "./AdminDashboard";
import CustomerChat from "./CustomerChat";
import LandingPage from "./LandingPage";
import PolicyView from "./PolicyView";
import { ChatIcon, DashboardIcon, HomeIcon, MoonIcon, PolicyIcon, SunIcon, XIcon } from "./icons";

type Tab = "home" | "customer" | "admin" | "policy" | "not-found";
type Theme = "light" | "dark";
type LegalDoc = "privacy" | "terms" | null;

const THEME_KEY = "refund-ui-theme";

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* ignore */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function parseHash(): Tab {
  const h = location.hash.slice(1);
  if (!h || h === "home") return "home";
  if (h === "customer" || h === "admin" || h === "policy") return h;
  return "not-found";
}

const NAV_ITEMS: { id: Exclude<Tab, "not-found">; label: string; Icon: typeof HomeIcon }[] = [
  { id: "home", label: "Overview", Icon: HomeIcon },
  { id: "customer", label: "Customer chat", Icon: ChatIcon },
  { id: "admin", label: "Support dashboard", Icon: DashboardIcon },
  { id: "policy", label: "Refund policy", Icon: PolicyIcon },
];

export default function App() {
  const [tab, setTab] = useState<Tab>(parseHash);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [menuOpen, setMenuOpen] = useState(false);
  const [legal, setLegal] = useState<LegalDoc>(null);

  useEffect(() => {
    if (tab !== "not-found") {
      location.hash = tab;
    }
    setMenuOpen(false);
  }, [tab]);

  useEffect(() => {
    const onHash = () => setTab(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch { /* ignore */ }
  }, [theme]);

  const navigate = (next: Exclude<Tab, "not-found">) => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="app">
      <a href="#main-content" className="skip-link button-sm">
        Skip to content
      </a>

      <div className="nav-shell">
        <nav className="floating-nav" aria-label="Primary navigation">
          <button
            type="button"
            className="brand-btn"
            onClick={() => navigate("home")}
            aria-label="Northwind Goods Overview"
          >
            <span className="logo" aria-hidden="true">
              N
            </span>
            <span className="title-4">Northwind</span>
          </button>

          <div className="nav-links">
            {NAV_ITEMS.map(({ id, label }) => (
              <button
                type="button"
                key={id}
                className={`nav-link button-sm ${tab === id ? "active" : ""}`}
                onClick={() => navigate(id)}
                aria-current={tab === id ? "page" : undefined}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="nav-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              {theme === "dark" ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            </button>

            <button
              type="button"
              className={`menu-toggle ${menuOpen ? "open" : ""}`}
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? "Close menu" : "Open menu"}
            >
              <span className="menu-lines" aria-hidden="true">
                <span />
                <span />
              </span>
            </button>
          </div>
        </nav>
      </div>

      {/* Mobile full height menu (B7) */}
      <div className={`mobile-panel ${menuOpen ? "open" : ""}`} aria-hidden={!menuOpen}>
        {NAV_ITEMS.map(({ id, label, Icon }, idx) => (
          <button
            type="button"
            key={id}
            style={{ transitionDelay: menuOpen ? `${Math.min(idx * 60, 360)}ms` : "0ms" }}
            className={`mobile-panel-link title-2 ${tab === id ? "active" : ""}`}
            onClick={() => navigate(id)}
            tabIndex={menuOpen ? 0 : -1}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <main id="main-content" className="main-container">
        {tab === "home" && <LandingPage onStartRefund={() => navigate("customer")} />}
        {tab === "customer" && <CustomerChat />}
        {tab === "admin" && <AdminDashboard />}
        {tab === "policy" && <PolicyView />}
        {tab === "not-found" && (
          <section className="card not-found">
            <span className="mono caption-3 muted">404</span>
            <h1 className="heading-4">Page not found</h1>
            <p className="body-6 muted">
              The view you requested does not exist. Return to the overview or open the refund desk.
            </p>
            <button type="button" className="primary button-md" onClick={() => navigate("home")}>
              Back to overview
            </button>
          </section>
        )}
      </main>

      <footer className="site-footer">
        <div className="footer-card">
          <div className="caption-2 muted">Northwind Goods · Automated Refund Desk</div>
          <div className="footer-links">
            <button type="button" className="footer-link caption-1" onClick={() => navigate("home")}>
              Overview
            </button>
            <button type="button" className="footer-link caption-1" onClick={() => navigate("customer")}>
              Customer chat
            </button>
            <button type="button" className="footer-link caption-1" onClick={() => navigate("admin")}>
              Support dashboard
            </button>
            <button type="button" className="footer-link caption-1" onClick={() => navigate("policy")}>
              Refund policy
            </button>
            <button type="button" className="footer-link caption-1" onClick={() => setLegal("privacy")}>
              Privacy policy
            </button>
            <button type="button" className="footer-link caption-1" onClick={() => setLegal("terms")}>
              Terms of service
            </button>
          </div>
        </div>
      </footer>

      {legal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="legal-title">
          <div className="modal-card">
            <div className="modal-head">
              <h2 id="legal-title" className="heading-6">
                {legal === "privacy" ? "Privacy policy" : "Terms of service"}
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setLegal(null)}
                aria-label="Close dialog"
              >
                <XIcon size={16} />
              </button>
            </div>
            <p className="body-6 text-secondary">
              {legal === "privacy"
                ? "Northwind Goods stores order details, refund requests, and audit events solely to evaluate refund eligibility and support specialist reviews. All customer records in this environment are synthetic demo profiles."
                : "Refund determinations follow the published Northwind Goods Refund Policy v2.1. Automated evaluations apply rules R1 through R10 deterministically, and claims over $500 route to a human support specialist prior to payout."}
            </p>
            <div>
              <button type="button" className="primary button-sm" onClick={() => setLegal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
