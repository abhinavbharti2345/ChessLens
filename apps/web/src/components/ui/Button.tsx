import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/utils/cn';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
}

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-control font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accentPrimary disabled:pointer-events-none disabled:opacity-50',
        variant === 'primary' &&
          'bg-accentPrimary text-white hover:bg-accentSecondary shadow-sm',
        variant === 'secondary' &&
          'border border-borderSubtle bg-elevated text-textPrimary hover:bg-[#484542]',
        variant === 'ghost' && 'text-textSecondary hover:bg-elevated hover:text-textPrimary',
        size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-4 text-sm',
        className
      )}
      {...props}
    />
  );
}
