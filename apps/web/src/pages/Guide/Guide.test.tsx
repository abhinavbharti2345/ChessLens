import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { GuidePage } from './index';

describe('GuidePage', () => {
  it('renders all ten move classifications and strategy deep-link sections', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/guide#strategy-adaptive']}>
        <GuidePage />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: 'ChessLens Guide' })).toBeInTheDocument();
    for (const label of [
      'Brilliant',
      'Great',
      'Best',
      'Excellent',
      'Good',
      'Book',
      'Inaccuracy',
      'Mistake',
      'Blunder',
      'Forced',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }

    expect(container.querySelector('#strategy-fixed')).toBeInTheDocument();
    expect(container.querySelector('#strategy-adaptive')).toBeInTheDocument();
    expect(container.querySelector('#coach-hints')).toBeInTheDocument();
    expect(container.querySelector('#play-practice')).toBeInTheDocument();
    expect(container.querySelector('#privacy-limits')).toBeInTheDocument();
  });
});
