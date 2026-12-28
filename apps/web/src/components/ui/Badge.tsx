import type { HTMLAttributes } from 'react';
import { cn } from '@/utils/cn';

export function Badge({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-borderSubtle bg-elevated px-2.5 py-0.5 text-xs font-medium text-textSecondary',
        className
      )}
      {...props}
    />
  );
}
