import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { AlertTriangleIcon, PolicyIcon, ShieldIcon } from "./icons";

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*")) return <strong key={i}>{part.slice(1, -1)}</strong>;
    return <span key={i}>{part}</span>;
  });
}

interface Section {
  id: string;
  code: string | null;
  title: string;
  lines: string[];
}

function parsePolicy(source: string): { heading: string; intro: string[]; sections: Section[] } {
  let heading = "Refund Policy";
  const intro: string[] = [];
  const sections: Section[] = [];
  let current: Section | null = null;

  for (const raw of source.split("\n")) {
    const line = raw.trimEnd();
    if (line.startsWith("# ") && !current && intro.length === 0) {
      heading = line.slice(2).trim();
    } else if (line.startsWith("## ")) {
      const fullTitle = line.slice(3).trim();
      const match = fullTitle.match(/^(R\d+)\s*[—-]\s*(.+)$/);
      const code = match ? match[1] : null;
      const title = match ? match[2] : fullTitle;
      const id = (code ?? fullTitle).toLowerCase().replace(/[^a-z0-9]+/g, "-");
      current = { id, code, title, lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else if (line.trim()) {
      intro.push(line.trim());
    }
  }
  return { heading, intro, sections };
}

function SectionBody({ lines }: { lines: string[] }) {
  const blocks: JSX.Element[] = [];
  let list: string[] = [];
  let para: string[] = [];

  const flush = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length} className="body-6">
          {list.map((l, i) => (
            <li key={i}>{inline(l)}</li>
          ))}
        </ul>,
      );
    }
    if (para.length) {
      blocks.push(
        <p key={blocks.length} className="body-6">
          {inline(para.join(" "))}
        </p>,
      );
    }
    list = [];
    para = [];
  };

  for (const line of lines) {
    if (line.startsWith("- ")) {
      if (para.length) flush();
      list.push(line.slice(2));
    } else if (line.startsWith("  ") && list.length) {
      list[list.length - 1] += " " + line.trim();
    } else if (!line.trim()) {
      flush();
    } else {
      if (list.length) flush();
      para.push(line);
    }
  }
  flush();
  return <div className="policy-body">{blocks}</div>;
}

const HIGHLIGHTS = [
  { label: "Damaged or wrong item", value: "30 days", note: "Full refund · no return under $50" },
  { label: "Change of mind", value: "14 days", note: "Unused and original packaging" },
  { label: "Human review threshold", value: "Over $500", note: "Escalated, never auto denied" },
  { label: "Account risk trigger", value: "3 or more", note: "Refunds in 90 days or open dispute" },
];

export default function PolicyView() {
  const [md, setMd] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .policy()
      .then((p) => setMd(p.markdown))
      .catch((e) => setError(String(e.message)));
  }, []);

  const parsed = useMemo(() => (md ? parsePolicy(md) : null), [md]);

  if (error) {
    return (
      <div className="card error-banner">
        <AlertTriangleIcon size={18} />
        <div>
          <div className="body-4">Could not load the policy</div>
          <div className="caption-2 muted">{error}</div>
        </div>
      </div>
    );
  }

  if (!parsed) {
    return (
      <div className="policy-page" aria-label="Loading policy">
        <div className="card skeleton-table">
          <div className="skeleton skeleton-lg" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
        </div>
      </div>
    );
  }

  return (
    <div className="policy-page">
      <div className="card policy-hero">
        <div className="policy-hero-head">
          <div className="policy-icon">
            <PolicyIcon size={20} />
          </div>
          <div>
            <h1 className="heading-5" style={{ marginBottom: "4px" }}>{parsed.heading}</h1>
            {parsed.intro.length > 0 && <p className="body-6 muted">{inline(parsed.intro.join(" "))}</p>}
          </div>
        </div>

        <div className="policy-highlights">
          {HIGHLIGHTS.map((h) => (
            <div key={h.label} className="policy-highlight">
              <div className="caption-4 muted">{h.label}</div>
              <div className="heading-5 tabular">{h.value}</div>
              <div className="caption-5 muted">{h.note}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="policy-grid">
        <aside className="card policy-toc">
          <div className="toc-title caption-3">
            <ShieldIcon size={14} />
            <span>Rules index</span>
          </div>
          <nav aria-label="Policy sections">
            {parsed.sections.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="toc-link caption-2"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
              >
                {s.code ? <code className="rule-badge caption-3">{s.code}</code> : <span className="rule-badge caption-3">§</span>}
                <span>{s.title}</span>
              </a>
            ))}
          </nav>
        </aside>

        <div className="policy-sections">
          {parsed.sections.map((s) => (
            <article key={s.id} id={s.id} className={`card policy-rule ${s.code === null ? "precedence" : ""}`}>
              <div className="policy-rule-head">
                {s.code && <code className="rule-badge caption-3">{s.code}</code>}
                <h2 className="title-2">{s.title}</h2>
              </div>
              <SectionBody lines={s.lines} />
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
