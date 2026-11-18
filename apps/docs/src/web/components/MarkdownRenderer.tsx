import { Fragment } from 'react';
import type { ReactNode } from 'react';
import {
  BookOpen,
  CheckSquare,
  Compass,
  FileText,
  Info,
  Lightbulb,
  RocketLaunch,
  ShieldWarning,
  Sparkle,
  Square,
  Terminal,
  UsersThree,
  Warning,
  WarningOctagon,
} from '@phosphor-icons/react';

export interface HeadingAnchor {
  id: string;
  level: number;
  text: string;
}

export function DocIcon({ name, size = 18 }: { name: string; size?: number }) {
  switch (name) {
    case 'BookOpen':
      return <BookOpen size={size} />;
    case 'Compass':
      return <Compass size={size} />;
    case 'Terminal':
      return <Terminal size={size} />;
    case 'UsersThree':
      return <UsersThree size={size} />;
    case 'Sparkle':
      return <Sparkle size={size} />;
    case 'RocketLaunch':
      return <RocketLaunch size={size} />;
    default:
      return <FileText size={size} />;
  }
}

function slugifyHeading(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'secao'
  );
}

export function extractHeadings(markdown: string): HeadingAnchor[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const headings: HeadingAnchor[] = [];
  const counts = new Map<string, number>();
  let inCodeFence = false;

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const hashes = match[1] ?? '#';
    const rawText = (match[2] ?? '').trim();
    if (!rawText) continue;
    const baseId = slugifyHeading(rawText);
    const seen = counts.get(baseId) ?? 0;
    counts.set(baseId, seen + 1);
    const id = seen === 0 ? baseId : `${baseId}-${seen + 1}`;
    headings.push({
      id,
      level: hashes.length,
      text: rawText,
    });
  }

  return headings;
}

function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed, 'https://atlas.inovacode.dev');
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function renderInlineNodes(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // REGEX: tokenizes inline markdown spans (code, bold, italic, links) safely without HTML injection
  const tokenPattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match = tokenPattern.exec(text);
  let partIdx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${partIdx}`;
    partIdx += 1;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded-[6px] bg-bg-sunken px-1.5 py-0.5 text-mono-sm text-primary-subtle-text"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-text-primary">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const label = linkMatch[1] ?? '';
        const href = linkMatch[2] ?? '';
        if (isSafeUrl(href)) {
          nodes.push(
            <a
              key={key}
              href={href}
              target={href.startsWith('#') ? undefined : '_blank'}
              rel={href.startsWith('#') ? undefined : 'noreferrer noopener'}
              className="text-text-link underline decoration-primary-fill/40 underline-offset-2 hover:decoration-primary-fill"
            >
              {label}
            </a>,
          );
        } else {
          nodes.push(label);
        }
      } else {
        nodes.push(token);
      }
    }

    lastIndex = match.index + token.length;
    match = tokenPattern.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableCells(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function renderCallout(kind: string, bodyLines: string[], blockKey: string) {
  const normalized = kind.toUpperCase();
  const styles =
    normalized === 'WARNING'
      ? {
          wrap: 'border-warning-fg/30 bg-warning-bg text-warning-fg',
          label: 'Atenção',
          icon: <Warning size={18} weight="fill" />,
        }
      : normalized === 'CAUTION'
        ? {
            wrap: 'border-danger-fg/30 bg-danger-bg text-danger-fg',
            label: 'Cuidado',
            icon: <WarningOctagon size={18} weight="fill" />,
          }
        : normalized === 'IMPORTANT'
          ? {
              wrap: 'border-primary-fill/30 bg-primary-subtle text-primary-subtle-text',
              label: 'Importante',
              icon: <ShieldWarning size={18} weight="fill" />,
            }
          : normalized === 'TIP'
            ? {
                wrap: 'border-success-fg/30 bg-success-bg text-success-fg',
                label: 'Dica',
                icon: <Lightbulb size={18} weight="fill" />,
              }
            : {
                wrap: 'border-secondary-fill/30 bg-secondary-subtle text-secondary-subtle-text',
                label: 'Nota',
                icon: <Info size={18} weight="fill" />,
              };

  return (
    <div key={blockKey} className={`rounded-[12px] border px-4 py-3 space-y-1.5 ${styles.wrap}`}>
      <div className="flex items-center gap-2 text-label-sm font-semibold">
        {styles.icon}
        <span>{styles.label}</span>
      </div>
      <div className="space-y-1 text-body-md text-text-primary">
        {bodyLines.map((line, idx) => (
          <p key={`${blockKey}-p-${idx}`}>{renderInlineNodes(line, `${blockKey}-in-${idx}`)}</p>
        ))}
      </div>
    </div>
  );
}

interface MarkdownRendererProps {
  markdown: string;
}

export function MarkdownRenderer({ markdown }: MarkdownRendererProps) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  const headingCounts = new Map<string, number>();

  let index = 0;
  let blockSeq = 0;

  while (index < lines.length) {
    const rawLine = lines[index] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const blockKey = `blk-${blockSeq}`;
    blockSeq += 1;

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'texto';
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push(
        <div
          key={blockKey}
          className="overflow-hidden rounded-[12px] border border-border-default bg-bg-sunken"
        >
          <div className="flex items-center justify-between border-b border-border-subtle px-3 py-1.5">
            <span className="text-mono-sm text-text-tertiary">{language}</span>
          </div>
          <pre className="overflow-x-auto p-3.5 text-mono-sm text-text-primary">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>,
      );
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      blocks.push(<hr key={blockKey} className="my-4 border-border-subtle" />);
      index += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = (headingMatch[1] ?? '#').length;
      const text = (headingMatch[2] ?? '').trim();
      const baseId = slugifyHeading(text);
      const seen = headingCounts.get(baseId) ?? 0;
      headingCounts.set(baseId, seen + 1);
      const anchorId = seen === 0 ? baseId : `${baseId}-${seen + 1}`;
      const content = renderInlineNodes(text, blockKey);

      if (level === 1) {
        blocks.push(
          <h1
            key={blockKey}
            id={anchorId}
            className="scroll-mt-20 pt-2 text-heading-xl text-text-primary"
          >
            {content}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2
            key={blockKey}
            id={anchorId}
            className="scroll-mt-20 pt-3 text-heading-lg text-text-primary"
          >
            {content}
          </h2>,
        );
      } else if (level === 3) {
        blocks.push(
          <h3
            key={blockKey}
            id={anchorId}
            className="scroll-mt-20 pt-2 text-heading-md text-text-primary"
          >
            {content}
          </h3>,
        );
      } else {
        blocks.push(
          <h4
            key={blockKey}
            id={anchorId}
            className="scroll-mt-20 pt-1 text-heading-sm text-text-primary"
          >
            {content}
          </h4>,
        );
      }
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[index] ?? '').trim().replace(/^>\s?/, ''));
        index += 1;
      }
      const firstLine = quoteLines[0] ?? '';
      const calloutMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(firstLine);
      if (calloutMatch) {
        const kind = calloutMatch[1] ?? 'NOTE';
        const firstRest = (calloutMatch[2] ?? '').trim();
        const bodyLines = firstRest ? [firstRest, ...quoteLines.slice(1)] : quoteLines.slice(1);
        blocks.push(renderCallout(kind, bodyLines.filter(Boolean), blockKey));
      } else {
        blocks.push(
          <blockquote
            key={blockKey}
            className="border-l-3 border-primary-fill/50 bg-bg-sunken/60 px-4 py-2.5 text-body-md text-text-secondary"
          >
            {quoteLines.map((qLine, qIdx) => (
              <p key={`${blockKey}-q-${qIdx}`}>
                {renderInlineNodes(qLine, `${blockKey}-qi-${qIdx}`)}
              </p>
            ))}
          </blockquote>,
        );
      }
      continue;
    }

    const nextLine = lines[index + 1] ?? '';
    if (trimmed.includes('|') && isTableSeparatorLine(nextLine)) {
      const headers = splitTableCells(trimmed);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? '').trim().includes('|')) {
        rows.push(splitTableCells(lines[index] ?? ''));
        index += 1;
      }
      blocks.push(
        <div key={blockKey} className="overflow-x-auto rounded-[12px] border border-border-default">
          <table className="w-full border-collapse text-left">
            <thead className="bg-bg-sunken">
              <tr className="border-b border-border-default">
                {headers.map((header, hIdx) => (
                  <th
                    key={`${blockKey}-th-${hIdx}`}
                    className="px-3.5 py-2.5 text-label-sm text-text-primary"
                  >
                    {renderInlineNodes(header, `${blockKey}-th-in-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle text-body-sm">
              {rows.map((row, rIdx) => (
                <tr key={`${blockKey}-tr-${rIdx}`}>
                  {headers.map((_, cIdx) => (
                    <td
                      key={`${blockKey}-td-${rIdx}-${cIdx}`}
                      className="px-3.5 py-2.5 text-text-secondary"
                    >
                      {renderInlineNodes(row[cIdx] ?? '', `${blockKey}-td-in-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: Array<{ text: string; taskChecked: boolean | null }> = [];
      while (index < lines.length && /^[-*]\s+/.test((lines[index] ?? '').trim())) {
        const lineContent = (lines[index] ?? '').trim().replace(/^[-*]\s+/, '');
        const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(lineContent);
        if (taskMatch) {
          items.push({
            taskChecked: (taskMatch[1] ?? '').toLowerCase() === 'x',
            text: taskMatch[2] ?? '',
          });
        } else {
          items.push({ taskChecked: null, text: lineContent });
        }
        index += 1;
      }
      const isChecklist = items.some((item) => item.taskChecked !== null);
      blocks.push(
        <ul
          key={blockKey}
          className={
            isChecklist
              ? 'space-y-1.5 pl-1'
              : 'list-disc space-y-1.5 pl-5 text-body-md text-text-secondary'
          }
        >
          {items.map((item, iIdx) => (
            <li
              key={`${blockKey}-li-${iIdx}`}
              className={
                item.taskChecked !== null
                  ? 'flex items-start gap-2 text-body-md text-text-secondary'
                  : ''
              }
            >
              {item.taskChecked !== null && (
                <span className="mt-0.5 shrink-0 text-primary-fill">
                  {item.taskChecked ? (
                    <CheckSquare size={18} weight="fill" />
                  ) : (
                    <Square size={18} />
                  )}
                </span>
              )}
              <span
                className={
                  item.taskChecked ? 'line-through text-text-tertiary' : 'text-text-primary'
                }
              >
                {renderInlineNodes(item.text, `${blockKey}-li-in-${iIdx}`)}
              </span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test((lines[index] ?? '').trim())) {
        items.push((lines[index] ?? '').trim().replace(/^\d+\.\s+/, ''));
        index += 1;
      }
      blocks.push(
        <ol key={blockKey} className="list-decimal space-y-1.5 pl-5 text-body-md text-text-primary">
          {items.map((item, iIdx) => (
            <li key={`${blockKey}-ol-${iIdx}`}>
              {renderInlineNodes(item, `${blockKey}-ol-in-${iIdx}`)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length) {
      const current = (lines[index] ?? '').trim();
      if (
        !current ||
        current.startsWith('```') ||
        current.startsWith('#') ||
        current.startsWith('>') ||
        /^[-*]\s+/.test(current) ||
        /^\d+\.\s+/.test(current) ||
        /^-{3,}$/.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      index += 1;
    }

    blocks.push(
      <p key={blockKey} className="text-body-lg text-text-primary">
        {paragraphLines.map((pLine, pIdx) => (
          <Fragment key={`${blockKey}-pf-${pIdx}`}>
            {pIdx > 0 && ' '}
            {renderInlineNodes(pLine, `${blockKey}-pin-${pIdx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  if (blocks.length === 0) {
    return (
      <p className="text-body-md italic text-text-tertiary">
        Esta página ainda não possui conteúdo publicado.
      </p>
    );
  }

  return <div className="space-y-4">{blocks}</div>;
}
