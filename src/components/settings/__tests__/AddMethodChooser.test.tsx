import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import AddMethodChooser from '../AddMethodChooser';

describe('AddMethodChooser', () => {
  // A ring of the focus classes, not Chrome's default one (My-Prompt-Manager-4i65). Each lies on the chooser's
  // bg-raised: the two tiles open a flow, as a What's new Feature tile does, and Cancel is a text button
  it('draws the focus ring of the project: focus-primary on the two tiles, focus-interactive on Cancel', () => {
    render(<AddMethodChooser onManualClick={vi.fn()} onImportClick={vi.fn()} onCancel={vi.fn()} />);

    expect(screen.getByRole('button', { name: /Manual Configuration/ })).toHaveClass('focus-primary');
    expect(screen.getByRole('button', { name: /Import Configuration/ })).toHaveClass('focus-primary');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('focus-interactive');
  });
});
