import type { MoveClassification } from '@chesslens/shared-types';
import { cn } from '@/utils/cn';

export const CLASSIFICATION_META: Record<
  MoveClassification,
  {
    symbol: string;
    label: string;
    bg: string;
    ring: string;
    textClass: string;
  }
> = {
  brilliant: {
    symbol: '!!',
    label: 'Brilliant',
    bg: '#26c2a3',
    ring: '#188f77',
    textClass: 'text-[#26c2a3]',
  },
  great: {
    symbol: '!',
    label: 'Great',
    bg: '#5c8bb0',
    ring: '#3f6482',
    textClass: 'text-[#74a3c7]',
  },
  best: {
    symbol: '★',
    label: 'Best',
    bg: '#81b64c',
    ring: '#56802d',
    textClass: 'text-[#96bc4b]',
  },
  excellent: {
    symbol: '^^',
    label: 'Excellent',
    bg: '#81b64c',
    ring: '#56802d',
    textClass: 'text-[#96bc4b]',
  },
  good: {
    symbol: '✓',
    label: 'Good',
    bg: '#96bc4b',
    ring: '#68872d',
    textClass: 'text-[#a3c95b]',
  },
  book: {
    symbol: 'B',
    label: 'Book',
    bg: '#a88865',
    ring: '#785e43',
    textClass: 'text-[#c2a07a]',
  },
  inaccuracy: {
    symbol: '?!',
    label: 'Inaccuracy',
    bg: '#f0c15c',
    ring: '#ba8e2d',
    textClass: 'text-[#f0c15c]',
  },
  mistake: {
    symbol: '?',
    label: 'Mistake',
    bg: '#e6912c',
    ring: '#b06916',
    textClass: 'text-[#e6912c]',
  },
  blunder: {
    symbol: '??',
    label: 'Blunder',
    bg: '#ca3431',
    ring: '#8f1f1c',
    textClass: 'text-[#e04f4c]',
  },
  forced: {
    symbol: '→',
    label: 'Forced',
    bg: '#7c6bc4',
    ring: '#544594',
    textClass: 'text-[#9d8ee0]',
  },
};

interface ClassificationBadgeProps {
  classification: MoveClassification;
  showLabel?: boolean;
  size?: number;
  className?: string;
}

function renderGlyph(classification: MoveClassification, symbol: string) {
  switch (classification) {
    case 'best':
      return (
        <path
          d="M12 5.4l1.95 4.05 4.45.62-3.24 3.12.78 4.42L12 15.5l-3.94 2.11.78-4.42-3.24-3.12 4.45-.62z"
          fill="#ffffff"
        />
      );
    case 'excellent':
      return (
        <g fill="none" stroke="#ffffff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7.5 11.8L12 7.4l4.5 4.4" />
          <path d="M7.5 16.4L12 12l4.5 4.4" />
        </g>
      );
    case 'good':
      return (
        <path
          d="M7.2 12.4l3.1 3.2 6.5-6.8"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'book':
      return (
        <g fill="none" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6.5 7.5h4.2a1.8 1.8 0 0 1 1.3.6v8.4a1.5 1.5 0 0 0-1.3-.5H6.5z" />
          <path d="M17.5 7.5h-4.2a1.8 1.8 0 0 0-1.3.6v8.4a1.5 1.5 0 0 1 1.3-.5h4.2z" />
        </g>
      );
    case 'forced':
      return (
        <path
          d="M7 12h9.5m0 0l-3.5-3.5M16.5 12L13 15.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    default: {
      const fontSize = symbol.length > 1 ? 10.5 : 13;
      return (
        <text
          x="12"
          y="12.5"
          textAnchor="middle"
          dominantBaseline="central"
          fill="#ffffff"
          fontSize={fontSize}
          fontWeight="800"
          fontFamily="Inter, system-ui, sans-serif"
        >
          {symbol}
        </text>
      );
    }
  }
}

export function ClassificationBadge({
  classification,
  showLabel = false,
  size = 18,
  className,
}: ClassificationBadgeProps) {
  const meta = CLASSIFICATION_META[classification];

  return (
    <span title={meta.label} className={cn('inline-flex items-center gap-2', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className="shrink-0 select-none"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="11" fill={meta.ring} />
        <circle cx="12" cy="12" r="9.3" fill={meta.bg} />
        {renderGlyph(classification, meta.symbol)}
      </svg>
      {showLabel && <span className="text-xs font-medium text-textPrimary">{meta.label}</span>}
    </span>
  );
}
