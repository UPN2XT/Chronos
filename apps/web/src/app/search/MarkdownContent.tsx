import { Fragment, type ReactNode } from "react";

type Block =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "code"; text: string };

const INLINE_TOKEN_SOURCE = "(`[^`\\n]+`|\\*\\*[^*\\n]+?\\*\\*|\\*[^*\\n]+?\\*)";

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  const tokenRe = new RegExp(INLINE_TOKEN_SOURCE, "gi");
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    const token = match[0];
    if (match.index > lastIndex) {
      nodes.push(<Fragment key={key++}>{text.slice(lastIndex, match.index)}</Fragment>);
    }

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="rounded border border-line/80 bg-surface px-1.5 py-0.5 font-mono text-[12px] text-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-ink">
          {renderInline(token.slice(2, -2))}
        </strong>,
      );
    } else {
      nodes.push(
        <em key={key++} className="italic">
          {renderInline(token.slice(1, -1))}
        </em>,
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(<Fragment key={key++}>{text.slice(lastIndex)}</Fragment>);
  }

  return nodes;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && splitTableRow(trimmed).length >= 2;
}

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1]!.length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: headingMatch[2]!.trim() });
      index += 1;
      continue;
    }

    // Markdown table
    if (index + 1 < lines.length && isTableRow(line) && isTableSeparator(lines[index + 1] ?? "")) {
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length) {
        const rowLine = lines[index] ?? "";
        if (!rowLine.trim() || !isTableRow(rowLine)) break;
        rows.push(splitTableRow(rowLine));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length) {
        const current = (lines[index] ?? "").trim();
        const match = /^[-*]\s+(.+)$/.exec(current);
        if (!match) break;
        items.push(match[1]!);
        index += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length) {
        const current = (lines[index] ?? "").trim();
        const match = /^\d+\.\s+(.+)$/.exec(current);
        if (!match) break;
        items.push(match[1]!);
        index += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Paragraph: collect contiguous plain text lines
    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? "";
      const currentTrimmed = current.trim();
      if (
        !currentTrimmed ||
        currentTrimmed.startsWith("```") ||
        /^#{1,3}\s+/.test(currentTrimmed) ||
        /^[-*]\s+/.test(currentTrimmed) ||
        /^\d+\.\s+/.test(currentTrimmed) ||
        (index + 1 < lines.length &&
          isTableRow(current) &&
          isTableSeparator(lines[index + 1] ?? ""))
      ) {
        break;
      }
      paragraphLines.push(currentTrimmed);
      index += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push({ type: "paragraph", text: paragraphLines.join(" ") });
    }
  }

  return blocks;
}

function StreamCaret() {
  return (
    <span
      aria-hidden="true"
      className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-[2px] rounded-[1px] bg-accent motion-safe:animate-pulse"
    />
  );
}

/**
 * Lightweight, XSS-safe Markdown renderer for Chronos AI replies.
 * Never uses dangerouslySetInnerHTML.
 */
export function MarkdownContent({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const blocks = parseBlocks(content);
  if (blocks.length === 0) {
    return streaming ? <StreamCaret /> : null;
  }

  const lastIndex = blocks.length - 1;

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-ink wrap-anywhere">
      {blocks.map((block, index) => {
        const isLast = index === lastIndex;

        if (block.type === "heading") {
          const headingClass =
            block.level === 1
              ? "text-base font-semibold text-ink pt-1"
              : block.level === 2
                ? "text-sm font-semibold text-ink pt-1"
                : "text-[13px] font-semibold tracking-tight text-secondary pt-0.5";
          return (
            <p key={index} className={headingClass}>
              {renderInline(block.text)}
              {streaming && isLast && <StreamCaret />}
            </p>
          );
        }

        if (block.type === "paragraph") {
          return (
            <p key={index} className="leading-relaxed">
              {renderInline(block.text)}
              {streaming && isLast && <StreamCaret />}
            </p>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5 marker:text-secondary/70">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="leading-relaxed">
                  {renderInline(item)}
                  {streaming && isLast && itemIndex === block.items.length - 1 && <StreamCaret />}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol
              key={index}
              className="list-decimal space-y-1 pl-5 tabular-nums marker:font-medium marker:text-secondary/80"
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} className="leading-relaxed">
                  {renderInline(item)}
                  {streaming && isLast && itemIndex === block.items.length - 1 && <StreamCaret />}
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === "code") {
          return (
            <pre
              key={index}
              className="max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-line bg-surface px-3 py-2 font-mono text-xs leading-relaxed text-ink"
            >
              <code>{block.text}</code>
            </pre>
          );
        }

        return (
          <div
            key={index}
            className="max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-line bg-white"
          >
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-line bg-surface/80 text-muted">
                <tr>
                  {block.headers.map((header, cellIndex) => (
                    <th
                      key={cellIndex}
                      className="px-3 py-2 font-semibold whitespace-nowrap text-ink"
                    >
                      {renderInline(header)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="hover:bg-surface/40">
                    {block.headers.map((_, cellIndex) => (
                      <td key={cellIndex} className="px-3 py-2 align-top text-ink">
                        {renderInline(row[cellIndex] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
