import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Renders the help articles (apps/web/src/content/help/<locale>/<slug>.mdx: Markdown, no JSX) as React
 * elements, never as HTML strings, so nothing in a file can inject markup. Supported: paragraphs, ## and ###
 * headings, "-" / "*" and "1." lists, **bold**, `code`, and links to site paths ("/…") or https URLs.
 */
export function Markdown({ source }: { source: string }) {
  const blocks = source
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n\s*\n/);
  return (
    <div className="flex flex-col gap-4">
      {blocks.map((block, i) => (
        <Block key={i} text={block.trim()} />
      ))}
    </div>
  );
}

function Block({ text }: { text: string }) {
  const lines = text.split("\n").map((l) => l.trim());
  if (lines[0]!.startsWith("### "))
    return <h3 className="type-h3 pt-2">{inline(lines[0]!.slice(4))}</h3>;
  if (lines[0]!.startsWith("## "))
    return <h2 className="type-h3 pt-2">{inline(lines[0]!.slice(3))}</h2>;
  if (lines.every((l) => /^[-*] /.test(l)))
    return (
      <ul className="flex list-disc flex-col gap-1.5 pl-6">
        {lines.map((l, i) => (
          <li key={i}>{inline(l.slice(2))}</li>
        ))}
      </ul>
    );
  if (lines.every((l) => /^\d+\. /.test(l)))
    return (
      <ol className="flex list-decimal flex-col gap-1.5 pl-6">
        {lines.map((l, i) => (
          <li key={i}>{inline(l.replace(/^\d+\. /, ""))}</li>
        ))}
      </ol>
    );
  return <p>{inline(lines.join(" "))}</p>;
}

const TOKEN = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Bold, code and links inside a line; everything else is plain text (React escapes it). */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    const key = out.length;
    if (m[1]) out.push(<b key={key}>{m[1]}</b>);
    else if (m[2])
      out.push(
        <code key={key} className="rounded bg-surface-subtle px-1">
          {m[2]}
        </code>,
      );
    else if (m[4]!.startsWith("/") && !m[4]!.startsWith("//"))
      out.push(
        <Link key={key} href={m[4]!} className="font-medium text-ink underline underline-offset-4">
          {m[3]}
        </Link>,
      );
    else if (m[4]!.startsWith("https://"))
      out.push(
        <a key={key} href={m[4]} rel="noopener noreferrer" className="font-medium underline">
          {m[3]}
        </a>,
      );
    else out.push(m[3]); // any other scheme (javascript:, data:, …) is shown as text only
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
