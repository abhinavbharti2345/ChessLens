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
    ring: '#1b967d',
    textClass: 'text-[#26c2a3]',
  },
  great: {
    symbol: '!',
    label: 'Great',
    bg: '#5c8bb0',
    ring: '#456a87',
    textClass: 'text-[#74a3c7]',
  },
  best: {
    symbol: '★',
    label: 'Best',
    bg: '#81b64c',
    ring: '#5d8a32',
    textClass: 'text-[#96bc4b]',
  },
  excellent: {
    symbol: '▲',
    label: 'Excellent',
    bg: '#81b64c',
    ring: '#5d8a32',
    textClass: 'text-[#96bc4b]',
  },
  good: {
    symbol: '✓',
    label: 'Good',
    bg: '#96bc4b',
    ring: '#719134',
    textClass: 'text-[#a3c95b]',
  },
  book: {
    symbol: 'B',
    label: 'Book',
    bg: '#a88865',
    ring: '#7d6449',
    textClass: 'text-[#c2a07a]',
  },
  inaccuracy: {
    symbol: '?!',
    label: 'Inaccuracy',
    bg: '#f0c15c',
    ring: '#c4983b',
    textClass: 'text-[#f0c15c]',
  },
  mistake: {
    symbol: '?',
    label: 'Mistake',
    bg: '#e6912c',
    ring: '#b86f1b',
    textClass: 'text-[#e6912c]',
  },
  blunder: {
    symbol: '??',
    label: 'Blunder',
    bg: '#ca3431',
    ring: '#962220',
    textClass: 'text-[#e04f4c]',
  },
  forced: {
    symbol: '→',
    label: 'Forced',
    bg: '#7c6bc4',
    ring: '#5b4c99',
    textClass: 'text-[#9d8ee0]',
  },
};

interface ClassificationBadgeProps {
  classification: MoveClassification;
  showLabel?: boolean;
  size?: number;
  className?: string;
}

export function ClassificationBadge({
  classification,
  showLabel = false,
  size = 18,
  className,
}: ClassificationBadgeProps) {
  const meta = CLASSIFICATION_META[classification];
  const fontSize = meta.symbol.length > 1 ? 10.5 : 12.5;

  return (
    <span
      title={meta.label}
      className={cn('inline-flex items-center gap-2', className)}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        className="shrink-0 select-none"
        aria-hidden="true"
      >
        {/* Scalloped outer seal */}
        <path
          d="M12 1.2l2.2 1.4 2.6-.3 1.3 2.2 2.5.8.2 2.6 1.8 1.9-.9 2.4.9 2.4-1.8 1.9-.2 2.6-2.5.8-1.3 2.2-2.6-.3L12 22.8l-2.2-1.4-2.6.3-1.3-2.2-2.5-.8-.2-2.6-1.8-1.9.9-2.4-.9-2.4 1.8-1.9.2-2.6 2.5-.8 1.3-2.2 2.6.3z"
          fill={meta.ring}
        />
        {/* Inner circle */}
        <circle cx="12" cy="12" r="8.6" fill={meta.bg} />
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
          {meta.symbol}
        </text>
      </svg>
      {showLabel && (
        <span className="text-xs font-medium text-textPrimary">{meta.label}</span>
      )}
    </span>
  );
}
