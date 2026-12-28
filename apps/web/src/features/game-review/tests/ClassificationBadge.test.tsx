import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ClassificationBadge } from '../components/ClassificationBadge';

describe('ClassificationBadge', () => {
  it('renders symbol and optional label', () => {
    render(<ClassificationBadge classification="brilliant" showLabel />);
    expect(screen.getByText('!!')).toBeInTheDocument();
    expect(screen.getByText('Brilliant')).toBeInTheDocument();
  });
});
