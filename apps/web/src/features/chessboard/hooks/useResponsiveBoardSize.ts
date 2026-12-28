import { useEffect, useState } from 'react';

interface UseResponsiveBoardSizeOptions {
  /** Extra horizontal pixels reserved alongside the board (e.g., evaluation bar + gap). */
  reservedWidth?: number;
  /** Extra vertical pixels reserved for player banners and outer padding. */
  reservedHeight?: number;
}

/**
 * Computes the largest square board size that fits within both the container width
 * and the viewport height. Uses a callback ref so conditionally mounted containers
 * (e.g., after async game loading) always trigger an immediate measurement.
 */
export function useResponsiveBoardSize({
  reservedWidth = 40,
  reservedHeight = 88,
}: UseResponsiveBoardSizeOptions = {}) {
  const [containerEl, setContainerEl] = useState<HTMLElement | null>(null);
  const [boardSize, setBoardSize] = useState<number>(560);

  useEffect(() => {
    if (!containerEl) return;

    const update = () => {
      const rect = containerEl.getBoundingClientRect();
      const availW = Math.max(0, rect.width - reservedWidth);
      const availH =
        typeof window !== 'undefined' ? Math.max(280, window.innerHeight - reservedHeight) : 760;
      if (availW > 0) {
        setBoardSize(Math.max(280, Math.min(1200, Math.floor(Math.min(availW, availH)))));
      }
    };

    update();
    window.addEventListener('resize', update);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(containerEl);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', update);
      };
    }
    return () => window.removeEventListener('resize', update);
  }, [containerEl, reservedWidth, reservedHeight]);

  return { boardAreaRef: setContainerEl, boardSize };
}
