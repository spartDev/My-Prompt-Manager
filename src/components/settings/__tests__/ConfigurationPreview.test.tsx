import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, type FC, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { enterRepeatOn } from '../../../test/helpers/held-keys';
import type { CustomSiteConfiguration, SecurityWarning } from '../../../types';
import ConfigurationPreview from '../ConfigurationPreview';

interface ImportFlowProps {
  preview: ComponentProps<typeof ConfigurationPreview>;
  onClose: () => void;
}

/** The Settings import flow around the preview: a button opens it, and closing it gives the button the keyboard back */
const ImportFlow: FC<ImportFlowProps> = ({ preview, onClose }) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); }}>Preview Configuration</button>
      <ConfigurationPreview {...preview} isOpen={open} onClose={() => { setOpen(false); onClose(); }} />
    </>
  );
};

describe('ConfigurationPreview', () => {
  const mockOnClose = vi.fn();
  const mockOnConfirm = vi.fn();

  const mockConfig: CustomSiteConfiguration = {
    hostname: 'example.com',
    displayName: 'Example Site'
  };

  const defaultProps = {
    isOpen: true,
    config: mockConfig,
    warnings: [] as SecurityWarning[],
    duplicate: false,
    onClose: mockOnClose,
    onConfirm: mockOnConfirm,
    isProcessing: false
  };

  beforeEach(() => {
    mockOnClose.mockClear();
    mockOnConfirm.mockClear();
  });

  describe('Modal Open/Close', () => {
    it('renders nothing when isOpen is false', () => {
      render(<ConfigurationPreview {...defaultProps} isOpen={false} />);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders nothing when config is null', () => {
      render(<ConfigurationPreview {...defaultProps} config={null} />);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('renders modal when isOpen is true and config exists', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('calls onClose when close button is clicked', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const closeButton = screen.getByTestId('close-modal');
      fireEvent.click(closeButton);

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('calls onClose when backdrop is clicked', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const backdrop = document.querySelector('[aria-hidden="true"]');
      if (backdrop) {
        fireEvent.click(backdrop);
      }

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('calls onClose when Cancel button is clicked', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      fireEvent.click(cancelButton);

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('Keyboard Navigation', () => {
    it('calls onClose when Escape key is pressed', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    it('does not call onClose when other keys are pressed', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      fireEvent.keyDown(document, { key: 'Enter' });

      expect(mockOnClose).not.toHaveBeenCalled();
    });

    // A modal: Tab and Shift+Tab stay on Close, the content and its two buttons, and the page behind it
    // is out of reach
    it('keeps Tab and Shift+Tab on Close, the content, Cancel and Import', async () => {
      const user = userEvent.setup();
      render(
        <>
          <button type="button">Preview Configuration</button>
          <ConfigurationPreview {...defaultProps} />
        </>
      );
      const close = screen.getByRole('button', { name: /close preview/i });
      const content = screen.getByRole('region', { name: 'Configuration details' });
      const cancel = screen.getByRole('button', { name: /cancel/i });
      const importButton = screen.getByRole('button', { name: /import configuration/i });
      await waitFor(() => { expect(close).toHaveFocus(); });

      await user.tab();
      expect(content).toHaveFocus();
      await user.tab();
      expect(cancel).toHaveFocus();
      await user.tab();
      expect(importButton).toHaveFocus();
      await user.tab();
      expect(close).toHaveFocus();
      await user.tab({ shift: true });
      expect(importButton).toHaveFocus();
    });

    // My-Prompt-Manager-wy8f: in the popup, with the reason of a failed import shown, the content was
    // about 196 px tall and the Existing Configuration warning out of view; Tab reached only the buttons,
    // and no key scrolled it. The content takes the keyboard itself, as What's new's body does
    it('the content that scrolls takes the keyboard: a region of its own name, in the Tab order', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={true} />);

      const content = screen.getByRole('region', { name: 'Configuration details' });
      expect(content).toHaveAttribute('tabindex', '0');
      expect(content).toHaveClass('overflow-y-auto');
      expect(content).toContainElement(screen.getByText('Existing Configuration'));
      expect(content).toContainElement(screen.getByText('Site Information'));
      // Its own name, not the dialog's, so the dialog's is not read twice
      expect(content).not.toHaveAccessibleName('Review Configuration');
    });

    // The ring of What's new's body: drawn inside the region, on bg-raised, on a keyboard focus alone. No
    // focus:outline-none, which would turn the outline off for focus-visible too
    it('draws an inset ring in the accent on a keyboard focus of the content', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const content = screen.getByRole('region', { name: 'Configuration details' });
      expect(content).toHaveClass('focus-visible:outline-2', 'focus-visible:-outline-offset-2', 'focus-visible:outline-accent');
      expect(content.className).not.toMatch(/(^|\s)focus:outline-none/);
    });

    // My-Prompt-Manager-wy8f: the panel clipped what overflowed it. In a side panel 320 px wide and 300 px
    // high, with a reason shown, the footer passed the bottom of the view and Cancel could not be
    // scrolled to: the panel scrolls, as a fallback, where the content can shrink no further
    it('scrolls the panel itself when the header and the footer are taller than the view', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const panel = screen.getByRole('dialog').lastElementChild;
      expect(panel).toHaveClass('max-h-full', 'overflow-y-auto', 'overflow-x-hidden');
      expect(panel).not.toHaveClass('overflow-hidden');
    });

    it('gives the keyboard back to Preview Configuration when it closes', async () => {
      const user = userEvent.setup();
      render(<ImportFlow preview={defaultProps} onClose={mockOnClose} />);
      await user.click(screen.getByRole('button', { name: 'Preview Configuration' }));
      await waitFor(() => { expect(screen.getByTestId('close-modal')).toHaveFocus(); });

      await user.keyboard('{Escape}');

      expect(mockOnClose).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Preview Configuration' })).toHaveFocus();
    });
  });

  describe('Confirm Action', () => {
    it('calls onConfirm when Import button is clicked', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const importButton = screen.getByRole('button', { name: /import configuration/i });
      fireEvent.click(importButton);

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    it('shows "Replace & Import" when duplicate is true', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={true} />);

      expect(screen.getByRole('button', { name: /replace & import/i })).toBeInTheDocument();
    });

    it('shows "Import Configuration" when duplicate is false', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={false} />);

      expect(screen.getByRole('button', { name: /import configuration/i })).toBeInTheDocument();
    });
  });

  describe('Site Information Display', () => {
    it('displays hostname', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.getByText('example.com')).toBeInTheDocument();
    });

    it('displays display name', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.getByText('Example Site')).toBeInTheDocument();
    });
  });

  describe('Custom Positioning Display', () => {
    it('does not show positioning section when config has no positioning', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.queryByText('Custom Positioning')).not.toBeInTheDocument();
    });

    it('shows positioning section when config has positioning', () => {
      const configWithPositioning: CustomSiteConfiguration = {
        ...mockConfig,
        positioning: {
          mode: 'custom',
          placement: 'before',
          offset: { x: 10, y: 20 },
          zIndex: 1000,
          description: 'Custom positioning for example site'
        }
      };

      render(<ConfigurationPreview {...defaultProps} config={configWithPositioning} />);

      expect(screen.getByText('Custom Positioning')).toBeInTheDocument();
      expect(screen.getByText('before')).toBeInTheDocument();
      expect(screen.getByText('1000')).toBeInTheDocument();
      expect(screen.getByText(/X: 10px, Y: 20px/)).toBeInTheDocument();
      expect(screen.getByText('Custom positioning for example site')).toBeInTheDocument();
    });

    it('shows positioning without optional fields', () => {
      const configWithMinimalPositioning: CustomSiteConfiguration = {
        ...mockConfig,
        positioning: {
          mode: 'custom',
          placement: 'after'
        }
      };

      render(<ConfigurationPreview {...defaultProps} config={configWithMinimalPositioning} />);

      expect(screen.getByText('Custom Positioning')).toBeInTheDocument();
      expect(screen.getByText('after')).toBeInTheDocument();
    });
  });

  describe('Security Warnings Display', () => {
    it('does not show warnings section when warnings array is empty', () => {
      render(<ConfigurationPreview {...defaultProps} warnings={[]} />);

      expect(screen.queryByText('Security Notes')).not.toBeInTheDocument();
    });

    it('shows warnings section with warnings', () => {
      const warnings: SecurityWarning[] = [
        { field: 'hostname', message: 'Non-standard port detected', severity: 'warning' },
        { field: 'selectors', message: 'Complex selector pattern', severity: 'warning' }
      ];

      render(<ConfigurationPreview {...defaultProps} warnings={warnings} />);

      expect(screen.getByText('Security Notes')).toBeInTheDocument();
      expect(screen.getByText(/hostname:/i)).toBeInTheDocument();
      expect(screen.getByText(/non-standard port detected/i)).toBeInTheDocument();
      expect(screen.getByText(/selectors:/i)).toBeInTheDocument();
      expect(screen.getByText(/complex selector pattern/i)).toBeInTheDocument();
    });

    it('displays multiple warnings as list items', () => {
      const warnings: SecurityWarning[] = [
        { field: 'field1', message: 'Warning 1', severity: 'warning' },
        { field: 'field2', message: 'Warning 2', severity: 'warning' },
        { field: 'field3', message: 'Warning 3', severity: 'error' }
      ];

      render(<ConfigurationPreview {...defaultProps} warnings={warnings} />);

      const listItems = screen.getAllByRole('listitem');
      expect(listItems).toHaveLength(3);
    });
  });

  describe('Duplicate Warning Display', () => {
    it('does not show duplicate warning when duplicate is false', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={false} />);

      expect(screen.queryByText('Existing Configuration')).not.toBeInTheDocument();
    });

    it('shows duplicate warning when duplicate is true', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={true} />);

      expect(screen.getByText('Existing Configuration')).toBeInTheDocument();
      expect(screen.getByText(/already exists for this hostname/i)).toBeInTheDocument();
    });

    it('shows existing display name in duplicate warning', () => {
      render(
        <ConfigurationPreview
          {...defaultProps}
          duplicate={true}
          existingDisplayName="Old Example Site"
        />
      );

      expect(screen.getByText('Old Example Site')).toBeInTheDocument();
    });

    it('falls back to config display name when existingDisplayName is not provided', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={true} />);

      // The warning text should contain the display name
      expect(screen.getByText(/already exists for this hostname/i)).toBeInTheDocument();
    });
  });

  // My-Prompt-Manager-uml4: the site can be added while the preview is open, by the other surface or by Add
  // Site's grant. The warning then comes late, in the content that scrolls: read out as it enters, and
  // scrolled into view; and a press begun on Import Configuration does not replace that site
  describe('A site added while the preview is open', () => {
    const added = { ...defaultProps, duplicate: true, existingDisplayName: 'Added meanwhile' };
    const warning = () => screen.getByText('Existing Configuration').closest('.border-danger');

    beforeEach(() => { vi.spyOn(Element.prototype, 'scrollIntoView'); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('the warning is an alert, scrolled into view, and the button, now Replace & Import, keeps the keyboard', () => {
      const { rerender } = render(<ConfigurationPreview {...defaultProps} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });
      act(() => { button.focus(); });

      rerender(<ConfigurationPreview {...added} />);

      expect(screen.getByRole('alert')).toBe(warning());
      expect(screen.getByRole('alert')).toHaveTextContent('A custom site named Added meanwhile already exists for this hostname. Importing will replace the current configuration.');
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([warning()]);
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(button).toHaveAccessibleName('Replace & Import');
      expect(button).toHaveFocus();
    });

    it('a site there as the preview opens: the warning is no alert, and nothing scrolls', () => {
      render(<ConfigurationPreview {...added} />);

      expect(warning()).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    });

    it('a site removed, then added again: the warning is news again, an alert', () => {
      const { rerender } = render(<ConfigurationPreview {...added} />);
      rerender(<ConfigurationPreview {...defaultProps} />);
      expect(screen.queryByText('Existing Configuration')).not.toBeInTheDocument();

      rerender(<ConfigurationPreview {...added} />);

      expect(screen.getByRole('alert')).toBe(warning());
    });

    it('a press of the pointer begun on Import Configuration and let go on Replace & Import confirms nothing; a fresh one does', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });
      await user.pointer({ keys: '[MouseLeft>]', target: button });

      rerender(<ConfigurationPreview {...added} />);
      await user.pointer({ keys: '[/MouseLeft]', target: button });
      expect(mockOnConfirm).not.toHaveBeenCalled();

      await user.click(button);
      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    it('a Space begun on Import Configuration, held, and let go on Replace & Import confirms nothing; a fresh one does', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });
      act(() => { button.focus(); });
      await user.keyboard('[Space>]');

      rerender(<ConfigurationPreview {...added} />);
      // Its repeats too, then the key let go
      act(() => { fireEvent.keyDown(button, { key: ' ', repeat: true }); });
      await user.keyboard('[/Space]');
      expect(mockOnConfirm).not.toHaveBeenCalled();

      await user.keyboard('[Space]');
      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    // Refused while the button waits, a Space makes no click: noted as a press begun on Import Configuration,
    // it cost the user the next Enter (review round 2)
    it.each([
      ['Chrome asks for the import', { isProcessing: true }],
      ['another request waits', { waiting: true }]
    ])('a Space pressed while %s, then a site added: the first Enter confirms', async (_case, waits) => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} {...waits} />);
      const button = screen.getByRole('button', { name: /^Import/ });
      act(() => { button.focus(); });
      await user.keyboard('[Space]');
      expect(mockOnConfirm).not.toHaveBeenCalled();

      rerender(<ConfigurationPreview {...added} />);
      await user.keyboard('{Enter}');

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    // A click with no key and no pointer before it, as assistive technology presses a button: whatever the
    // button heard earlier, a press that made no click has ended, and this one is made on Replace & Import
    it.each([
      ['Tab went past the button', async (user: ReturnType<typeof userEvent.setup>) => { await user.keyboard('{Tab}{Shift>}{Tab}{/Shift}'); }],
      ['the pointer went down on it and was let go outside', async (user: ReturnType<typeof userEvent.setup>, button: HTMLElement) => {
        await user.pointer([{ keys: '[MouseLeft>]', target: button }, { keys: '[/MouseLeft]', target: document.body }]);
      }],
      ['Space went down on it and Tab left it', async (user: ReturnType<typeof userEvent.setup>) => { await user.keyboard('[Space>]{Tab}[/Space]'); }]
    ])('%s, then a site was added: the first click with no press heard confirms', async (_case, before) => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });
      act(() => { button.focus(); });
      await before(user, button);
      expect(mockOnConfirm).not.toHaveBeenCalled();

      rerender(<ConfigurationPreview {...added} />);
      fireEvent.click(button);

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the pointer', async (user: ReturnType<typeof userEvent.setup>, button: HTMLElement) => { await user.pointer({ keys: '[MouseLeft>]', target: button }); }],
      ['Space', async (user: ReturnType<typeof userEvent.setup>) => { await user.keyboard('[Space>]'); }]
    ])('%s down on Import Configuration as its preview closes: in the next preview, the first click with no press heard confirms', async (_case, press) => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });
      act(() => { button.focus(); });
      await press(user, button);
      rerender(<ConfigurationPreview {...defaultProps} isOpen={false} />);

      rerender(<ConfigurationPreview {...defaultProps} />);
      rerender(<ConfigurationPreview {...added} />);
      fireEvent.click(screen.getByRole('button', { name: 'Replace & Import' }));

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    it('a press begun on Replace & Import and let go once that site is removed imports: the user was warned of more', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...added} />);
      const button = screen.getByRole('button', { name: 'Replace & Import' });
      await user.pointer({ keys: '[MouseLeft>]', target: button });

      rerender(<ConfigurationPreview {...defaultProps} />);
      await user.pointer({ keys: '[/MouseLeft]', target: button });

      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });
  });

  // My-Prompt-Manager-d24h: Replace & Import and Cancel were disabled while Chrome asked, and Chrome
  // takes the keyboard from a disabled button: it fell to the page. The Loading State of
  // docs/DESIGN_GUIDELINES.md instead: aria-disabled, at full strength, the keyboard kept
  describe('Processing State', () => {
    it('shows "Importing..." with the spinner of the Loading State, not read out', () => {
      render(<ConfigurationPreview {...defaultProps} isProcessing={true} />);

      const importing = screen.getByRole('button', { name: 'Importing...' });
      const spinner = importing.querySelector('.animate-spin');
      expect(spinner).not.toBeNull();
      expect(spinner).toHaveAttribute('aria-hidden', 'true');
    });

    it('busy: Import, Cancel and Close wait, aria-disabled and never disabled, the busy cursor and no hover change, in the keyboard\'s path', async () => {
      const user = userEvent.setup();
      render(<ConfigurationPreview {...defaultProps} isProcessing={true} />);
      const importing = screen.getByRole('button', { name: 'Importing...' });
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      const close = screen.getByRole('button', { name: 'Close preview' });

      for (const waiting of [importing, cancel, close]) {
        expect(waiting).toHaveAttribute('aria-disabled', 'true');
        expect(waiting).toBeEnabled();
        expect(waiting).toHaveClass('cursor-wait');
        expect(waiting.className).not.toMatch(/hover:|opacity|disabled:/);
      }
      // Tab and Shift+Tab still wrap over the three, and the content between Close and Cancel
      await waitFor(() => { expect(close).toHaveFocus(); });
      await user.tab();
      expect(screen.getByRole('region', { name: 'Configuration details' })).toHaveFocus();
      await user.tab();
      expect(cancel).toHaveFocus();
      await user.tab();
      expect(importing).toHaveFocus();
      await user.tab({ shift: true });
      expect(cancel).toHaveFocus();
    });

    it('busy: a press on Import, Cancel, Close or the backdrop, Enter on Import, or Escape, does nothing', async () => {
      const user = userEvent.setup();
      render(<ConfigurationPreview {...defaultProps} isProcessing={true} />);
      const importing = screen.getByRole('button', { name: 'Importing...' });

      await user.click(importing);
      act(() => { importing.focus(); });
      await user.keyboard('{Enter}');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.click(screen.getByRole('button', { name: 'Close preview' }));
      const backdrop = screen.getByRole('dialog').querySelector('[aria-hidden="true"]');
      expect(backdrop).toHaveClass('cursor-wait');
      if (backdrop) {
        fireEvent.click(backdrop);
      }
      act(() => { importing.focus(); });
      await user.keyboard('{Escape}');

      expect(mockOnConfirm).not.toHaveBeenCalled();
      expect(mockOnClose).not.toHaveBeenCalled();
      expect(importing).toHaveFocus();
    });

    it('idle: none waits, each has its hover', () => {
      render(<ConfigurationPreview {...defaultProps} isProcessing={false} />);

      const importButton = screen.getByRole('button', { name: /import configuration/i });
      const cancelButton = screen.getByRole('button', { name: /cancel/i });
      const close = screen.getByRole('button', { name: 'Close preview' });

      for (const button of [importButton, cancelButton, close]) {
        expect(button).toBeEnabled();
        expect(button).not.toHaveAttribute('aria-disabled');
        expect(button).not.toHaveClass('cursor-wait');
      }
      expect(importButton).toHaveClass('hover:bg-accent-hover');
      expect(cancelButton).toHaveClass('hover:bg-muted');
      expect(close).toHaveClass('hover:text-primary');
    });

    // A ring of the focus classes, not Chrome's default one (the lines of My-Prompt-Manager-4i65 this change touches)
    it('draws the focus ring of the project: focus-interactive on Close, focus-secondary on Cancel, focus-primary on Import', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.getByRole('button', { name: 'Close preview' })).toHaveClass('focus-interactive');
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('focus-secondary');
      expect(screen.getByRole('button', { name: 'Import Configuration' })).toHaveClass('focus-primary');
    });

    // Add Site's request to Chrome is open (d24h): the import would ask Chrome a second time
    it('waiting for another request to Chrome: Import is aria-disabled with no spinner and a press does nothing; Cancel and Close still close', async () => {
      const user = userEvent.setup();
      render(<ConfigurationPreview {...defaultProps} duplicate={true} waiting={true} />);
      const replace = screen.getByRole('button', { name: 'Replace & Import' });

      expect(replace).toHaveAttribute('aria-disabled', 'true');
      expect(replace).toBeEnabled();
      expect(replace).toHaveClass('cursor-wait');
      expect(replace).not.toHaveClass('hover:bg-accent-hover');
      expect(replace.querySelector('.animate-spin')).toBeNull();
      await user.click(replace);
      act(() => { replace.focus(); });
      await user.keyboard('{Enter}');
      expect(mockOnConfirm).not.toHaveBeenCalled();
      expect(replace).toHaveFocus();

      expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveAttribute('aria-disabled');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(mockOnClose).toHaveBeenCalledTimes(1);
    });

    // My-Prompt-Manager-2vqm: at full strength, with no spinner, and the busy Add Site hidden under the
    // preview, the button looked as if it ignored the press
    it('waiting for another request to Chrome: a status beside Import says why, and describes it; gone once the wait ends', () => {
      const why = 'Chrome is asking for another permission. Answer it first.';
      const { rerender } = render(<ConfigurationPreview {...defaultProps} waiting={true} />);
      const button = screen.getByRole('button', { name: 'Import Configuration' });

      expect(screen.getByRole('status')).toHaveTextContent(why);
      expect(button).toHaveAccessibleDescription(why);
      // In the footer, with the buttons, outside the content that scrolls
      expect(screen.getByRole('status').parentElement).toContainElement(button);

      rerender(<ConfigurationPreview {...defaultProps} waiting={true} error="Permission denied." errorKey={1} />);
      expect(button).toHaveAccessibleDescription(`Permission denied. ${why}`);

      rerender(<ConfigurationPreview {...defaultProps} waiting={false} />);
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(button).not.toHaveAttribute('aria-describedby');
    });

    it('busy with its own request: no status, "Importing..." says it', () => {
      render(<ConfigurationPreview {...defaultProps} isProcessing={true} waiting={true} />);

      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Importing...' })).not.toHaveAttribute('aria-describedby');
    });

    // Copilot on PR #892: the repeats of an Enter held through the wait would import once it ends
    it('an Enter held on Replace & Import while it waits presses nothing once the wait ends; a fresh Enter does', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} duplicate={true} waiting={true} />);
      const replace = screen.getByRole('button', { name: 'Replace & Import' });
      act(() => { replace.focus(); });
      await user.keyboard('{Enter>}');

      rerender(<ConfigurationPreview {...defaultProps} duplicate={true} waiting={false} />);
      expect(replace).not.toHaveAttribute('aria-disabled');
      let repeat: KeyboardEvent | undefined;
      act(() => { repeat = enterRepeatOn(replace); });
      await user.keyboard('{/Enter}');

      expect(mockOnConfirm).not.toHaveBeenCalled();
      expect(repeat?.defaultPrevented).toBe(true);

      await user.keyboard('{Enter}');
      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });

    // Copilot on PR #892: so would a Space, which presses the button as it is let go
    it('a Space held on Replace & Import while it waits and let go once the wait ends presses nothing; a fresh Space does', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<ConfigurationPreview {...defaultProps} duplicate={true} waiting={true} />);
      const replace = screen.getByRole('button', { name: 'Replace & Import' });
      act(() => { replace.focus(); });
      await user.keyboard('[Space>]');

      rerender(<ConfigurationPreview {...defaultProps} duplicate={true} waiting={false} />);
      expect(replace).not.toHaveAttribute('aria-disabled');
      await user.keyboard('[/Space]');
      expect(mockOnConfirm).not.toHaveBeenCalled();

      await user.keyboard('[Space]');
      expect(mockOnConfirm).toHaveBeenCalledTimes(1);
    });
  });

  // My-Prompt-Manager-xcyv: a failed import's Notification and the drawer's alert paint under this modal,
  // and with Notifications off nothing shows at all. The reason shows here, beside the button
  describe('A failed import', () => {
    const refused = 'Permission denied. Please allow access to the site and try again.';

    it('shows the reason as an alert in the danger box, beside Replace & Import, which it describes', () => {
      render(<ConfigurationPreview {...defaultProps} duplicate={true} error={refused} errorKey={1} />);

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(refused);
      expect(alert).toHaveClass('bg-danger-subtle', 'border-danger');
      expect(within(alert).getByText(refused)).toHaveClass('text-danger');
      const replace = screen.getByRole('button', { name: 'Replace & Import' });
      expect(replace).toHaveAccessibleDescription(refused);
      expect(replace).not.toHaveAttribute('aria-disabled');
      // In the footer, with the buttons, outside the content that scrolls
      expect(alert.parentElement).toContainElement(replace);
    });

    it('shows nothing, and describes nothing, with no failure', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Import Configuration' })).not.toHaveAttribute('aria-describedby');
    });

    it('a second failure is a new alert, so a screen reader announces it again', () => {
      const { rerender } = render(<ConfigurationPreview {...defaultProps} error={refused} errorKey={1} />);
      const first = screen.getByRole('alert');

      rerender(<ConfigurationPreview {...defaultProps} isProcessing={true} error={refused} errorKey={1} />);
      // Busy over the reason it tries past
      expect(screen.getByRole('alert')).toBe(first);
      expect(screen.getByRole('button', { name: 'Importing...' })).toHaveAccessibleDescription(refused);

      rerender(<ConfigurationPreview {...defaultProps} error={refused} errorKey={2} />);
      expect(first).not.toBeInTheDocument();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Import Configuration' })).toHaveAccessibleDescription(refused);
    });
  });

  describe('Accessibility', () => {
    it('has role="dialog" and aria-modal="true"', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');
    });

    it('has aria-labelledby pointing to title', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveAttribute('aria-labelledby', 'configuration-preview-title');

      const title = screen.getByText('Review Configuration');
      expect(title).toHaveAttribute('id', 'configuration-preview-title');
    });

    it('close button has accessible label', () => {
      render(<ConfigurationPreview {...defaultProps} />);

      expect(screen.getByLabelText(/close preview/i)).toBeInTheDocument();
    });

    it('focuses Close, the safe choice, when it opens', async () => {
      render(<ConfigurationPreview {...defaultProps} />);

      await waitFor(() => {
        const closeButton = screen.getByTestId('close-modal');
        expect(document.activeElement).toBe(closeButton);
      });
    });
  });
});
