import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        recessed: 'var(--bg-recessed)',
        borderSubtle: 'var(--border-subtle)',
        textPrimary: 'var(--text-primary)',
        textSecondary: 'var(--text-secondary)',
        accentPrimary: 'var(--accent-primary)',
        accentSecondary: 'var(--accent-secondary)',
        classification: {
          brilliant: 'var(--cls-brilliant)',
          great: 'var(--cls-great)',
          best: 'var(--cls-best)',
          excellent: 'var(--cls-excellent)',
          good: 'var(--cls-good)',
          book: 'var(--cls-book)',
          inaccuracy: 'var(--cls-inaccuracy)',
          mistake: 'var(--cls-mistake)',
          blunder: 'var(--cls-blunder)',
          forced: 'var(--cls-forced)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      borderRadius: {
        card: 'var(--radius-card)',
        control: 'var(--radius-control)',
      },
    },
  },
  plugins: [],
};

export default config;
