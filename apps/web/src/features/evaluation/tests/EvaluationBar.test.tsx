import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EvaluationBar } from '../components/EvaluationBar';

describe('EvaluationBar', () => {
  it('renders centipawn and mate labels', () => {
    const { rerender } = render(<EvaluationBar score={{ type: 'cp', value: 150 }} />);
    expect(screen.getByText('+1.5')).toBeInTheDocument();

    rerender(<EvaluationBar score={{ type: 'mate', value: -2 }} />);
    expect(screen.getByText('-M2')).toBeInTheDocument();
  });
});
