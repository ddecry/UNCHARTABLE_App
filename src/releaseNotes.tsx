import type { ReactNode } from "react";

/**
 * Renders the GitHub release body (a small Markdown subset: headings, bullet
 * lists, tables, paragraphs, **bold**, `code` and [links](url)) as React
 * elements. No HTML from the release is ever injected into the page.
 */

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; header: string[]; rows: string[][] }
  | { kind: "paragraph"; text: string };

export function parseReleaseNotes(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  const splitRow = (line: string) =>
    line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("<!--")) {
      index += 1;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] });
      index += 1;
      continue;
    }
    if (trimmed.startsWith("|") && /^\s*\|?\s*:?-{2,}/.test(lines[index + 1] ?? "")) {
      const header = splitRow(trimmed);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index].trim())) {
        items.push(lines[index].trim().replace(/^[-*]\s+/, ""));
        index += 1;
      }
      blocks.push({ kind: "list", items });
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,4}\s|[-*]\s|\|)/.test(lines[index].trim())
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
  }
  return blocks;
}

function renderInline(text: string, onLink: (url: string) => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${match.index}-${match[0].length}`;
    if (match[2]) nodes.push(<strong key={key}>{match[2]}</strong>);
    else if (match[3]) nodes.push(<code key={key}>{match[3]}</code>);
    else if (match[4] && match[5]) {
      const url = match[5];
      nodes.push(
        /^https:\/\//.test(url) ? (
          <button className="release-link" key={key} onClick={() => onLink(url)} type="button">
            {match[4]}
          </button>
        ) : (
          match[4]
        )
      );
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function ReleaseNotes({ markdown, onLink }: { markdown: string; onLink: (url: string) => void }) {
  const blocks = parseReleaseNotes(markdown);
  if (!blocks.length) return <p className="release-empty">No release notes were published for this version.</p>;
  return (
    <div className="release-notes">
      {blocks.map((block, index) => {
        if (block.kind === "heading") {
          return block.level <= 2 ? (
            <h3 className="release-section" key={index}>{renderInline(block.text, onLink)}</h3>
          ) : (
            <h4 key={index}>{renderInline(block.text, onLink)}</h4>
          );
        }
        if (block.kind === "list") {
          return (
            <ul key={index}>
              {block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item, onLink)}</li>)}
            </ul>
          );
        }
        if (block.kind === "table") {
          return (
            <div className="release-table" key={index}>
              <table>
                <thead>
                  <tr>{block.header.map((cell, cellIndex) => <th key={cellIndex}>{renderInline(cell, onLink)}</th>)}</tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.map((cell, cellIndex) => <td key={cellIndex}>{renderInline(cell, onLink)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <p key={index}>{renderInline(block.text, onLink)}</p>;
      })}
    </div>
  );
}
