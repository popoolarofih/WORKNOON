import { useEffect, useState } from "react";
import { api } from "./api";

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>);
}

/** Tiny renderer for the subset of Markdown the policy uses (headings, lists, paragraphs). */
export function Markdown({ source }: { source: string }) {
  const blocks: JSX.Element[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    if (para.length) blocks.push(<p key={blocks.length}>{inline(para.join(" "))}</p>);
    list = []; para = [];
  };
  for (const raw of source.split("\n")) {
    const line = raw.trimEnd();
    if (line.startsWith("# ")) { flush(); blocks.push(<h1 key={blocks.length}>{line.slice(2)}</h1>); }
    else if (line.startsWith("## ")) { flush(); blocks.push(<h2 key={blocks.length}>{line.slice(3)}</h2>); }
    else if (line.startsWith("- ")) { if (para.length) flush(); list.push(line.slice(2)); }
    else if (line.startsWith("  ") && list.length) { list[list.length - 1] += " " + line.trim(); }
    else if (!line.trim()) flush();
    else { if (list.length) flush(); para.push(line); }
  }
  flush();
  return <div className="markdown">{blocks}</div>;
}

export default function PolicyView() {
  const [md, setMd] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.policy().then((p) => setMd(p.markdown)).catch((e) => setError(String(e.message))); }, []);
  return (
    <div className="card policy">
      {error ? <p className="error">Couldn't load the policy: {error}</p> : md ? <Markdown source={md} /> : <p className="muted">Loading…</p>}
    </div>
  );
}
