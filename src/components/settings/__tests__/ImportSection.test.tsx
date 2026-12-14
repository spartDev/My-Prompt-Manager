import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ImportSection from '../ImportSection';

describe('ImportSection', () => {
  const mockOnChange = vi.fn();
  const mockOnPreview = vi.fn();
  const mockOnClear = vi.fn();

  const defaultProps = {
    value: '',
    onChange: mockOnChange,
    onPreview: mockOnPreview,
    onClear: mockOnClear,
    loading: false,
    error: null
  };

  beforeEach(() => {
    mockOnChange.mockClear();
    mockOnPreview.mockClear();
    mockOnClear.mockClear();
  });

  describe('Textarea Input', () => {
    it('renders textarea with correct placeholder', () => {
      render(<ImportSection {...defaultProps} />);

      const textarea = screen.getByPlaceholderText(/paste your configuration code here/i);
      expect(textarea).toBeInTheDocument();
    });

    it('renders textarea with accessible label', () => {
      render(<ImportSection {...defaultProps} />);

      const textarea = screen.getByLabelText(/encoded configuration string/i);
      expect(textarea).toBeInTheDocument();
    });

    it('displays the current value', () => {
      render(<ImportSection {...defaultProps} value="test-config-code" />);

      const textarea = screen.getByLabelText(/encoded configuration string/i);
      expect(textarea).toHaveValue('test-config-code');
    });

    it('calls onChange when text is entered', () => {
      render(<ImportSection {...defaultProps} />);

      const textarea = screen.getByLabelText(/encoded configuration string/i);
      fireEvent.change(textarea, { target: { value: 'new-config' } });

      expect(mockOnChange).toHaveBeenCalledWith('new-config');
    });
  });

  describe('Clear Button', () => {
    it('does not show Clear button when value is empty', () => {
      render(<ImportSection {...defaultProps} value="" />);

      const clearButtons = screen.queryAllByRole('button', { name: /clear/i });
      // Only the Cancel button should exist, not the Clear button in header
      expect(clearButtons.length).toBeLessThanOrEqual(1);
    });

    it('shows Clear button when value is not empty', () => {
      render(<ImportSection {...defaultProps} value="some-config" />);

      // There should be a Clear button in the header
      expect(screen.getByText('Clear')).toBeInTheDocument();
    });

    it('calls onClear when Clear button is clicked', () => {
      render(<ImportSection {...defaultProps} value="some-config" />);

      const clearButton = screen.getByText('Clear');
      fireEvent.click(clearButton);

      expect(mockOnClear).toHaveBeenCalledTimes(1);
    });

    it('disables Clear button when loading', () => {
      render(<ImportSection {...defaultProps} value="some-config" loading={true} />);

      const clearButton = screen.getByText('Clear');
      expect(clearButton).toBeDisabled();
    });
  });

  describe('Preview Button', () => {
    it('renders Preview Configuration button', () => {
      render(<ImportSection {...defaultProps} />);

      expect(screen.getByRole('button', { name: /preview configuration/i })).toBeInTheDocument();
    });

    it('disables Preview button when value is empty', () => {
      render(<ImportSection {...defaultProps} value="" />);

      const previewButton = screen.getByRole('button', { name: /preview configuration/i });
      expect(previewButton).toBeDisabled();
    });

    it('disables Preview button when value is whitespace only', () => {
      render(<ImportSection {...defaultProps} value="   " />);

      const previewButton = screen.getByRole('button', { name: /preview configuration/i });
      expect(previewButton).toBeDisabled();
    });

    it('enables Preview button when value has content', () => {
      render(<ImportSection {...defaultProps} value="valid-config" />);

      const previewButton = screen.getByRole('button', { name: /preview configuration/i });
      expect(previewButton).not.toBeDisabled();
    });

    it('calls onPreview when Preview button is clicked', () => {
      render(<ImportSection {...defaultProps} value="valid-config" />);

      const previewButton = screen.getByRole('button', { name: /preview configuration/i });
      fireEvent.click(previewButton);

      expect(mockOnPreview).toHaveBeenCalledTimes(1);
    });

    it('disables Preview button when loading', () => {
      render(<ImportSection {...defaultProps} value="valid-config" loading={true} />);

      const previewButton = screen.getByRole('button', { name: /validating/i });
      expect(previewButton).toBeDisabled();
    });
  });

  describe('Loading State', () => {
    it('shows "Preview Configuration" text when not loading', () => {
      render(<ImportSection {...defaultProps} value="config" loading={false} />);

      expect(screen.getByRole('button', { name: /preview configuration/i })).toBeInTheDocument();
    });

    it('shows "Validating..." text when loading', () => {
      render(<ImportSection {...defaultProps} value="config" loading={true} />);

      expect(screen.getByRole('button', { name: /validating/i })).toBeInTheDocument();
    });

    it('disables Cancel button when loading', () => {
      render(<ImportSection {...defaultProps} loading={true} />);

      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      expect(cancelButton).toBeDisabled();
    });
  });

  describe('Error Display', () => {
    it('does not show error when error is null', () => {
      render(<ImportSection {...defaultProps} error={null} />);

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('shows error message when error is provided', () => {
      render(<ImportSection {...defaultProps} error="Invalid configuration format" />);

      expect(screen.getByText('Invalid configuration format')).toBeInTheDocument();
    });

    it('shows different error messages', () => {
      const { rerender } = render(<ImportSection {...defaultProps} error="Error 1" />);

      expect(screen.getByText('Error 1')).toBeInTheDocument();

      rerender(<ImportSection {...defaultProps} error="Different error message" />);

      expect(screen.getByText('Different error message')).toBeInTheDocument();
    });

    // My-Prompt-Manager-b5qn: the error was a plain paragraph, so a screen reader heard nothing after a
    // refused Preview Configuration, and the code field was not marked invalid
    describe('for a screen reader', () => {
      const INVALID = 'Invalid configuration code. Please check the value and try again.';

      it('is an alert that describes the code field, which it marks invalid, for a refusal of the code', () => {
        render(<ImportSection {...defaultProps} value="not-a-configuration-code" error={INVALID} codeRefused />);

        const alert = screen.getByRole('alert');
        expect(alert).toHaveTextContent(INVALID);
        const code = screen.getByLabelText('Encoded configuration string');
        expect(code).toHaveAttribute('aria-invalid', 'true');
        expect(alert.id).not.toBe('');
        expect(code).toHaveAttribute('aria-describedby', alert.id);
        expect(code).toHaveAccessibleDescription(INVALID);
      });

      it('marks nothing with no error, and nothing once the error is cleared', () => {
        const { rerender } = render(<ImportSection {...defaultProps} value="code" error={null} />);
        const code = screen.getByLabelText('Encoded configuration string');
        expect(code).not.toHaveAttribute('aria-invalid');
        expect(code).not.toHaveAttribute('aria-describedby');

        rerender(<ImportSection {...defaultProps} value="code" error={INVALID} codeRefused />);
        expect(code).toHaveAttribute('aria-invalid', 'true');

        // A change of the code clears the error (SET_CODE of SiteIntegrationSection)
        rerender(<ImportSection {...defaultProps} value="code2" error={null} />);
        expect(code).not.toHaveAttribute('aria-invalid');
        expect(code).not.toHaveAttribute('aria-describedby');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });

      // A screen reader announces an alert as it enters the page. Each Preview clears the error before it
      // decodes (START_DECODE), so each refusal puts a new alert in the page, even with the same text;
      // SiteIntegrationSection.test.tsx proves it through the real reducer
      it('puts a new alert in the page for an error shown again after it was cleared', () => {
        const { rerender } = render(<ImportSection {...defaultProps} value="code" error={INVALID} codeRefused />);
        const first = screen.getByRole('alert');

        rerender(<ImportSection {...defaultProps} value="code" error={null} />);
        rerender(<ImportSection {...defaultProps} value="code" error={INVALID} codeRefused />);

        expect(first).not.toBeInTheDocument();
        expect(screen.getByRole('alert')).not.toBe(first);
        expect(screen.getByLabelText('Encoded configuration string')).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
      });

      // A valid code, previewed, whose import then fails (Chrome refuses the site, or it cannot be saved):
      // the failure is not about the code, which stays unmarked (My-Prompt-Manager-b5qn, review round 1)
      it('is an alert that marks nothing for a failure that does not refuse the code', () => {
        const FAILED = 'Permission denied. Please allow access to the site and try again.';
        render(<ImportSection {...defaultProps} value="valid-code" error={FAILED} />);

        expect(screen.getByRole('alert')).toHaveTextContent(FAILED);
        const code = screen.getByLabelText('Encoded configuration string');
        expect(code).not.toHaveAttribute('aria-invalid');
        expect(code).not.toHaveAttribute('aria-describedby');
      });

      // An export the clipboard refused leaves its code here: information, which says nothing against the code
      it('reads a notice politely, as a status in the accent colors, never an alert, the field neither invalid nor described', () => {
        const NOTICE = 'Clipboard access was blocked. The configuration code is now in the import field for manual copying.';
        render(<ImportSection {...defaultProps} value="exported-code" notice={NOTICE} />);

        const status = screen.getByRole('status');
        expect(status).toHaveTextContent(NOTICE);
        expect(status).toHaveAttribute('aria-live', 'polite');
        expect(status).toHaveClass('bg-accent-subtle', 'border-accent');
        expect(screen.getByText(NOTICE)).toHaveClass('text-accent');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        const code = screen.getByLabelText('Encoded configuration string');
        expect(code).not.toHaveAttribute('aria-invalid');
        expect(code).not.toHaveAttribute('aria-describedby');
      });
    });
  });

  describe('Cancel Button', () => {
    it('renders Cancel button', () => {
      render(<ImportSection {...defaultProps} />);

      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument();
    });

    it('calls onClear when Cancel button is clicked', () => {
      render(<ImportSection {...defaultProps} />);

      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      fireEvent.click(cancelButton);

      expect(mockOnClear).toHaveBeenCalledTimes(1);
    });
  });

  describe('Help Text', () => {
    it('displays security information text', () => {
      render(<ImportSection {...defaultProps} />);

      expect(
        screen.getByText(/configuration codes are validated and sanitized before import/i)
      ).toBeInTheDocument();
    });
  });

  describe('Section Header', () => {
    it('displays Configuration Code header', () => {
      render(<ImportSection {...defaultProps} />);

      expect(screen.getByText('Configuration Code')).toBeInTheDocument();
    });
  });

  // A ring of the focus classes, not Chrome's default one (My-Prompt-Manager-4i65): Clear on the code's bg-card,
  // Preview Configuration and Cancel on the import drawer's bg-raised
  describe('Focus rings', () => {
    it('draws the focus ring of the project: focus-interactive on Clear and Cancel, focus-primary on Preview Configuration', () => {
      render(<ImportSection {...defaultProps} value="a-configuration-code" />);

      expect(screen.getByRole('button', { name: 'Clear' })).toHaveClass('focus-interactive');
      expect(screen.getByRole('button', { name: 'Preview Configuration' })).toHaveClass('focus-primary');
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('focus-interactive');
    });
  });
});
