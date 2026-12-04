import { ReactNode, useEffect, useRef, useState } from "react";
import {
  ArrowRightIcon,
  CaretDownIcon,
  CheckCircleIcon,
  ClockIcon,
  PackageIcon,
  PolicyIcon,
  ShieldIcon,
  XCircleIcon,
} from "./icons";

interface LandingPageProps {
  onStartRefund: () => void;
}

function RevealSection({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section ref={ref} className={`reveal-block ${visible ? "visible" : ""} ${className}`}>
      {children}
    </section>
  );
}

const TAGLINE_LINES = [
  "Every customer deserves",
  "an honest answer in seconds,",
  "backed by written rules.",
];

function TaglineReveal() {
  const containerRef = useRef<HTMLDivElement>(null);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const [activeCount, setActiveCount] = useState(0);

  const allWords = TAGLINE_LINES.map((line) => line.split(" "));
  const totalWords = allWords.reduce((acc, line) => acc + line.length, 0);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setActiveCount(totalWords);
      return;
    }

    const el = containerRef.current;
    if (!el) return;

    let rafId = 0;
    let isNear = false;

    const updateWords = () => {
      rafId = 0;
      const triggerY = window.innerHeight * 0.72;
      let count = 0;
      for (let i = 0; i < totalWords; i++) {
        const wordEl = wordRefs.current[i];
        if (!wordEl) continue;
        const rect = wordEl.getBoundingClientRect();
        if (rect.top <= triggerY) {
          count = i + 1;
        }
      }
      setActiveCount((prev) => (prev === count ? prev : count));
    };

    const onScroll = () => {
      if (!isNear || rafId) return;
      rafId = window.requestAnimationFrame(updateWords);
    };

    const io = new IntersectionObserver(
      (entries) => {
        isNear = Boolean(entries[0]?.isIntersecting);
        if (isNear) {
          updateWords();
        }
      },
      { rootMargin: "120px 0px" },
    );
    io.observe(el);
    window.addEventListener("scroll", onScroll, { passive: true });
    updateWords();

    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [totalWords]);

  let wordIndex = 0;

  return (
    <section className="tagline-section" aria-label="Core promise">
      <div ref={containerRef} className="tagline-reveal">
        <h2 className="heading-2">
          {allWords.map((lineWords, lineIdx) => (
            <span key={lineIdx} style={{ display: "block" }}>
              {lineWords.map((word) => {
                const idx = wordIndex++;
                const isActive = idx < activeCount;
                return (
                  <span
                    key={idx}
                    ref={(node) => {
                      wordRefs.current[idx] = node;
                    }}
                    className={`reveal-word ${isActive ? "active" : ""}`}
                  >
                    {word}
                  </span>
                );
              })}
            </span>
          ))}
        </h2>
      </div>
    </section>
  );
}

const BENEFITS = [
  {
    Icon: CheckCircleIcon,
    title: "Instant approvals for eligible items",
    body: "Damaged, defective, or incorrect items delivered within 30 days are approved automatically, with no return shipment needed under $50.",
  },
  {
    Icon: PolicyIcon,
    title: "Exact policy rule citations",
    body: "Every decision explains which published rule applied, from R1 ownership verification through R10 claim clarity.",
  },
  {
    Icon: ShieldIcon,
    title: "Specialist escalation above $500",
    body: "High value orders, carrier investigations, and flagged accounts route directly to a human reviewer with the full rule trace attached.",
  },
  {
    Icon: PackageIcon,
    title: "Item level partial refunds",
    body: "Mixed orders are evaluated item by item, so an ineligible clearance piece never blocks a valid refund on another item in the box.",
  },
];

const STEPS = [
  {
    num: "01",
    title: "Describe what went wrong",
    body: "Pick a customer account and explain the issue in plain language, whether or not you select an order ID first.",
  },
  {
    num: "02",
    title: "Verify against written rules",
    body: "The policy engine checks delivery dates, item categories, final sale status, and prior refund history in milliseconds.",
  },
  {
    num: "03",
    title: "Receive a clear resolution",
    body: "Eligible claims settle immediately, denials cite the exact restriction, and complex cases enter the specialist queue.",
  },
];

const POLICY_NUMBERS = [
  { label: "Damaged or wrong item", value: "30 days", note: "Full item refund window" },
  { label: "Change of mind", value: "14 days", note: "Unused in original box" },
  { label: "Human review threshold", value: "Over $500", note: "Escalated, never denied" },
  { label: "Published policy rules", value: "10 rules", note: "Enforced on every request" },
];

const FAQS = [
  {
    q: "How long do I have to request a refund for a damaged or incorrect item?",
    a: "Damaged, defective, or incorrect items qualify for a full refund within 30 days of delivery under Rule R3 and Rule R7.",
  },
  {
    q: "Can I return an item simply because I changed my mind?",
    a: "Yes. Change of mind returns are approved within 14 days of delivery as long as the item is unused and in its original packaging.",
  },
  {
    q: "Why are clearance items and gift cards excluded?",
    a: "Under Rules R2 and R4, final sale clearance items and stored value gift cards are nonrefundable. A human agent may still review store credit options separately.",
  },
  {
    q: "What happens when my refund claim is above $500?",
    a: "Rule R6 routes any refund totaling more than $500 to a support specialist for confirmation before funds are released. It is escalated rather than denied.",
  },
  {
    q: "What if my package shows shipped but never arrived?",
    a: "Under Rule R8, if the expected delivery date passed more than 5 days ago, the assistant escalates your order immediately for a carrier investigation.",
  },
  {
    q: "Do I have to mail back low cost damaged items?",
    a: "No return shipment is required for damaged, defective, or incorrect items priced under $50.",
  },
];

export default function LandingPage({ onStartRefund }: LandingPageProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="landing">
      {/* Above the fold Hero (A2 + B5) */}
      <section className="hero" aria-label="Introduction">
        <div className="hero-copy">
          <span className="hero-eyebrow caption-4">
            <ShieldIcon size={14} />
            <span>Northwind Goods Refund Desk · Policy v2.1</span>
          </span>

          <h1 className="heading-1 hero-heading">
            Clear refund decisions
            <br />
            without the support queue
          </h1>

          <p className="body-3 hero-sub">
            Describe an order issue in plain language and receive an instant policy check, item level
            breakdown, and transparent rule citations or direct escalation to a support specialist.
          </p>

          <button type="button" className="primary button-md" onClick={onStartRefund}>
            <span>Start a refund request</span>
            <ArrowRightIcon size={16} />
          </button>

          <div className="hero-proof caption-2">
            <span className="hero-proof-item">
              <CheckCircleIcon size={14} />
              <span>10 deterministic policy rules</span>
            </span>
            <span className="hero-proof-item">
              <ClockIcon size={14} />
              <span>30 day damage window</span>
            </span>
            <span className="hero-proof-item">
              <ShieldIcon size={14} />
              <span>Human review over $500</span>
            </span>
          </div>
        </div>

        {/* Hero visual: flat elevated decision preview */}
        <div className="hero-preview" aria-label="Sample refund decision preview">
          <div className="preview-card">
            <div className="preview-row">
              <span className="mono caption-4 muted">Order 1001 · Delivered 5 days ago</span>
              <span className="pill approved caption-3">Approved</span>
            </div>
            <div>
              <div className="title-3">Aurora Wireless Headphones</div>
              <p className="body-6 muted">
                Customer reported a cracked ear cup within the 30 day damage window.
              </p>
            </div>
            <div className="preview-row">
              <span className="caption-4 muted">Refund amount</span>
              <span className="heading-5 tabular">$129.00</span>
            </div>
          </div>

          <div className="preview-trace">
            <div className="preview-trace-row">
              <code className="rule-badge caption-3">R1</code>
              <span className="body-6 text-secondary">Order ownership verified for Amara Okafor</span>
            </div>
            <div className="preview-trace-row">
              <code className="rule-badge caption-3">R3</code>
              <span className="body-6 text-secondary">Delivered 5 days ago, within 30 day window</span>
            </div>
            <div className="preview-trace-row">
              <code className="rule-badge caption-3">R7</code>
              <span className="body-6 text-secondary">Damaged item qualifies for full item refund</span>
            </div>
          </div>
        </div>
      </section>

      {/* Problem to solution (A2.6) */}
      <RevealSection>
        <div className="section-header" style={{ marginBottom: "24px" }}>
          <span className="caption-3 muted">WHY IT EXISTS</span>
          <h2 className="heading-3">Policy clarity from the first message</h2>
          <p className="body-3 muted">
            Waiting days for a ticket reply only to receive a canned denial frustrates shoppers and
            overloads support teams.
          </p>
        </div>

        <div className="comparison-grid">
          <article className="compare-card">
            <div className="title-2">Traditional ticket queues</div>
            <ul className="compare-list body-6">
              <li>
                <XCircleIcon size={18} style={{ color: "var(--denied)", flexShrink: 0, marginTop: "2px" }} />
                <span>Manual back and forth just to confirm which order is affected</span>
              </li>
              <li>
                <XCircleIcon size={18} style={{ color: "var(--denied)", flexShrink: 0, marginTop: "2px" }} />
                <span>Unclear rejections that hide which policy window or restriction applied</span>
              </li>
              <li>
                <XCircleIcon size={18} style={{ color: "var(--denied)", flexShrink: 0, marginTop: "2px" }} />
                <span>Routine claims waiting behind high value escalations</span>
              </li>
            </ul>
          </article>

          <article className="compare-card highlighted">
            <div className="title-2">Northwind Refund Desk</div>
            <ul className="compare-list body-6">
              <li>
                <CheckCircleIcon size={18} style={{ color: "var(--approved)", flexShrink: 0, marginTop: "2px" }} />
                <span>Automatic order matching and instant interactive confirmation when ambiguous</span>
              </li>
              <li>
                <CheckCircleIcon size={18} style={{ color: "var(--approved)", flexShrink: 0, marginTop: "2px" }} />
                <span>Deterministic rule trace citing R1 through R10 on every outcome</span>
              </li>
              <li>
                <CheckCircleIcon size={18} style={{ color: "var(--approved)", flexShrink: 0, marginTop: "2px" }} />
                <span>Human review queue preloaded with risk signals and audit history</span>
              </li>
            </ul>
          </article>
        </div>
      </RevealSection>

      {/* Benefits (A2.7) */}
      <RevealSection>
        <div className="section-header" style={{ marginBottom: "24px" }}>
          <span className="caption-3 muted">OUTCOMES</span>
          <h2 className="heading-3">Built for fast resolution and strict guardrails</h2>
        </div>

        <div className="benefits-grid">
          {BENEFITS.map(({ Icon, title, body }) => (
            <article key={title} className="benefit-card">
              <div className="benefit-icon">
                <Icon size={20} />
              </div>
              <h3 className="title-2">{title}</h3>
              <p className="body-6 muted">{body}</p>
            </article>
          ))}
        </div>
      </RevealSection>

      {/* Mandatory Tagline Reveal Section (B11) */}
      <TaglineReveal />

      {/* How it works (A2.8) */}
      <RevealSection>
        <div className="section-header" style={{ marginBottom: "24px" }}>
          <span className="caption-3 muted">HOW IT WORKS</span>
          <h2 className="heading-3">Three steps from claim to settlement</h2>
        </div>

        <div className="steps-grid">
          {STEPS.map((s) => (
            <article key={s.num} className="step-card">
              <span className="step-num mono caption-3">{s.num}</span>
              <h3 className="title-2">{s.title}</h3>
              <p className="body-6 muted">{s.body}</p>
            </article>
          ))}
        </div>
      </RevealSection>

      {/* Proof / Policy Safeguards (A2.9) */}
      <RevealSection>
        <div className="section-header" style={{ marginBottom: "24px" }}>
          <span className="caption-3 muted">POLICY COVERAGE</span>
          <h2 className="heading-3">Published thresholds enforced on every order</h2>
        </div>

        <div className="proof-strip">
          {POLICY_NUMBERS.map((item) => (
            <div key={item.label} className="proof-card">
              <span className="caption-4 muted">{item.label}</span>
              <span className="heading-4 tabular">{item.value}</span>
              <span className="caption-5 muted">{item.note}</span>
            </div>
          ))}
        </div>
      </RevealSection>

      {/* FAQ (A2.10) */}
      <RevealSection>
        <div className="section-header" style={{ marginBottom: "24px" }}>
          <span className="caption-3 muted">FREQUENTLY ASKED QUESTIONS</span>
          <h2 className="heading-3">Common questions about eligibility</h2>
        </div>

        <div className="faq-list">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className={`faq-item ${isOpen ? "open" : ""}`}>
                <button
                  type="button"
                  className="faq-trigger title-3"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                >
                  <span>{item.q}</span>
                  <CaretDownIcon size={16} className="faq-caret" />
                </button>
                {isOpen && <p className="faq-answer body-6">{item.a}</p>}
              </div>
            );
          })}
        </div>
      </RevealSection>

      {/* Risk reversal & Final CTA (A2.11 + A2.12) */}
      <RevealSection>
        <div className="final-cta-card">
          <h2 className="heading-3">Test a refund scenario in seconds</h2>
          <p className="body-3 muted" style={{ maxWidth: "560px" }}>
            Choose any demo shopper profile to test approvals, exclusions, partial item refunds, and
            human escalation rules firsthand.
          </p>
          <button type="button" className="primary button-md" onClick={onStartRefund}>
            <span>Start a refund request</span>
            <ArrowRightIcon size={16} />
          </button>
          <span className="caption-4 muted">
            Every outcome cites exact policy rules · High value claims route to human review
          </span>
        </div>
      </RevealSection>
    </div>
  );
}
