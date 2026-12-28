import type { HTMLAttributes } from 'react';
import { cn } from '@/utils/cn';

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-card border border-borderSubtle bg-surface p-4 shadow-sm',
        className
      )}
      {...props}
    />
  );
}
