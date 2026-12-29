import type { ReactNode } from 'react';
import { parseAndValidateCoachMoves } from '../services/moveValidator';

interface CoachMarkdownProps {
  text: string;
  validationFen?: string;
  alternateFen?: string;
  onMoveClick?: (san: string, fen: string) => void;
}

function renderTextWithBoldAndCode(chunk: string, keyPrefix: string, forceBold: boolean): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = chunk.split(tokenRegex);
  const out: ReactNode[] = [];

  parts.forEach((part, idx) => {
    if (!part) return;
    const isBoldSpan = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    const isCodeSpan = part.startsWith('`') && part.endsWith('`') && part.length > 2;
    const inner = isBoldSpan ? part.slice(2, -2) : isCodeSpan ? part.slice(1, -1) : part;
    // Strip stray formatting markers that crossed move boundaries
    const cleanInner = inner.replace(/\*\*/g, '').replace(/`/g, '');
    if (!cleanInner) return;

    if (forceBold || isBoldSpan || isCodeSpan) {
      out.push(
        <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-white">
          {cleanInner}
        </strong>
      );
    } else {
      out.push(<span key={`${keyPrefix}-${idx}`}>{cleanInner}</span>);
    }
  });

  return out;
}

function renderInlineSegments(
  raw: string,
  validationFen: string | undefined,
  alternateFen: string | undefined,
  onMoveClick: ((san: string, fen: string) => void) | undefined,
  keyPrefix: string
): ReactNode[] {
  if ((!validationFen && !alternateFen) || !onMoveClick) {
    return renderTextWithBoldAndCode(raw, keyPrefix, false);
  }

  // Validate moves across the entire line so multi-move variations track FEN statefully even across **bold** markers
  const segments = parseAndValidateCoachMoves(raw, validationFen ?? null, { alternateFen });
  const nodes: ReactNode[] = [];
  let insideBold = false;
  let insideCode = false;

  segments.forEach((seg, idx) => {
    if (seg.type === 'move' && seg.fen) {
      const clickFen = seg.fen;
      nodes.push(
        <button
          key={`${keyPrefix}-m-${idx}`}
          type="button"
          onClick={() => onMoveClick(seg.content, clickFen)}
          className="mx-0.5 inline-block rounded bg-accentPrimary/20 px-1.5 py-0.5 font-mono text-xs font-semibold text-accentPrimary hover:bg-accentPrimary/30"
        >
          {seg.content}
        </button>
      );
      return;
    }

    // Track whether unmatched ** or ` markers span across move pills
    const boldCount = (seg.content.match(/\*\*/g) ?? []).length;
    const codeCount = (seg.content.match(/`/g) ?? []).length;
    const wasStyled = insideBold || insideCode;
    nodes.push(...renderTextWithBoldAndCode(seg.content, `${keyPrefix}-t-${idx}`, wasStyled));
    if (boldCount % 2 === 1) insideBold = !insideBold;
    if (codeCount % 2 === 1) insideCode = !insideCode;
  });

  return nodes;
}

/**
 * Formats Qwen3 Markdown output into clean paragraphs, headings, lists, bold text,
 * and clickable validated chess move pills (including sequential moves inside variation lines).
 */
export function CoachMarkdown({
  text,
  validationFen,
  alternateFen,
  onMoveClick,
}: CoachMarkdownProps) {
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
          {renderInlineSegments(
            headingMatch[1]!,
            validationFen,
            alternateFen,
            onMoveClick,
            `h-${idx}`
          )}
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
            {renderInlineSegments(
              bulletMatch[1]!,
              validationFen,
              alternateFen,
              onMoveClick,
              `ul-${idx}`
            )}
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
            {renderInlineSegments(
              numMatch[2]!,
              validationFen,
              alternateFen,
              onMoveClick,
              `ol-${idx}`
            )}
          </div>
        </div>
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`}>
        {renderInlineSegments(line, validationFen, alternateFen, onMoveClick, `p-${idx}`)}
      </p>
    );
  });

  return <div className="space-y-2 text-[13.5px] leading-relaxed text-textPrimary">{blocks}</div>;
}
