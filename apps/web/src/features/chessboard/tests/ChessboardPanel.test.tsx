import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChessboardPanel } from '../components/ChessboardPanel';

describe('ChessboardPanel', () => {
  it('renders 64 chessboard squares without hitting ErrorBoundary', () => {
    const { container } = render(<ChessboardPanel boardWidth={480} />);
    const squares = container.querySelectorAll('[data-square]');
    expect(squares.length).toBe(64);
    expect(container.textContent).not.toContain('Something went wrong');
  });

  it('renders an on-board squareBadge overlay when provided', () => {
    const { getByTestId } = render(
      <ChessboardPanel
        boardWidth={480}
        squareBadge={{ square: 'e4', badge: <span data-testid="move-badge">??</span> }}
      />
    );
    expect(getByTestId('move-badge').textContent).toBe('??');
  });
});
