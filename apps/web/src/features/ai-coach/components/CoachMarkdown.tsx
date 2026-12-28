import type { ReactNode } from 'react';
import { parseAndValidateCoachMoves } from '../services/moveValidator';

interface CoachMarkdownProps {
  text: string;
  validationFen?: string;
  onMoveClick?: (san: string, fen: string) => void;
}

function renderInlineSegments(
  raw: string,
  validationFen: string | undefined,
  onMoveClick: ((san: string, fen: string) => void) | undefined,
  keyPrefix: string
): ReactNode[] {
  const renderMoves = (chunk: string, kPrefix: string, isBold = false): ReactNode[] => {
    if (!validationFen || !onMoveClick) {
      return [
        isBold ? (
          <strong key={kPrefix} className="font-semibold text-white">
            {chunk}
          </strong>
        ) : (
          <span key={kPrefix}>{chunk}</span>
        ),
      ];
    }

    const segments = parseAndValidateCoachMoves(chunk, validationFen);
    return segments.map((seg, idx) =>
      seg.type === 'move' ? (
        <button
          key={`${kPrefix}-m-${idx}`}
          type="button"
          onClick={() => onMoveClick(seg.content, validationFen)}
          className="mx-0.5 inline-block rounded bg-accentPrimary/20 px-1.5 py-0.5 font-mono text-xs font-semibold text-accentPrimary hover:bg-accentPrimary/30"
        >
          {seg.content}
        </button>
      ) : isBold ? (
        <strong key={`${kPrefix}-b-${idx}`} className="font-semibold text-white">
          {seg.content}
        </strong>
      ) : (
        <span key={`${kPrefix}-t-${idx}`}>{seg.content}</span>
      )
    );
  };

  // Parse **bold** and `code` spans cleanly without leaving raw asterisks
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = raw.split(tokenRegex);
  const nodes: ReactNode[] = [];

  parts.forEach((part, idx) => {
    if (!part) return;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2).trim();
      nodes.push(...renderMoves(inner, `${keyPrefix}-p${idx}`, true));
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const inner = part.slice(1, -1).trim();
      nodes.push(...renderMoves(inner, `${keyPrefix}-c${idx}`, true));
    } else {
      nodes.push(...renderMoves(part, `${keyPrefix}-r${idx}`, false));
    }
  });

  return nodes;
}

/**
 * Formats Qwen3 Markdown output into clean paragraphs, headings, lists, bold text,
 * and clickable validated chess move pills.
 */
export function CoachMarkdown({ text, validationFen, onMoveClick }: CoachMarkdownProps) {
  // Break inline bold section headers and numbered items onto their own lines for readability
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/([^\n])\s+(\*\*[A-Z][^*]{2,45}\*\*:?)\s+/g, '$1\n\n$2\n')
    .replace(/([^\n])\s+(\d+\.\s+\*\*)/g, '$1\n$2');

  const lines = normalized.split('\n');
  const blocks: ReactNode[] = [];

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;

    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push(
        <div key={`h-${idx}`} className="pt-1 text-sm font-bold text-white">
          {renderInlineSegments(headingMatch[1]!, validationFen, onMoveClick, `h-${idx}`)}
        </div>
      );
      return;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      blocks.push(
        <div key={`ul-${idx}`} className="flex items-start gap-2 pl-1">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accentPrimary" />
          <div className="min-w-0 flex-1">
            {renderInlineSegments(bulletMatch[1]!, validationFen, onMoveClick, `ul-${idx}`)}
          </div>
        </div>
      );
      return;
    }

    const numMatch = line.match(/^(\d+\.)\s+(.+)$/);
    if (numMatch) {
      blocks.push(
        <div key={`ol-${idx}`} className="flex items-start gap-2 pl-1">
          <span className="shrink-0 font-mono text-xs font-bold text-accentPrimary">
            {numMatch[1]}
          </span>
          <div className="min-w-0 flex-1">
            {renderInlineSegments(numMatch[2]!, validationFen, onMoveClick, `ol-${idx}`)}
          </div>
        </div>
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`}>
        {renderInlineSegments(line, validationFen, onMoveClick, `p-${idx}`)}
      </p>
    );
  });

  return <div className="space-y-2 text-[13.5px] leading-relaxed text-textPrimary">{blocks}</div>;
}
