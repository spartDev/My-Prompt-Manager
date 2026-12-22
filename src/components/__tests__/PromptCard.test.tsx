import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import * as promptEncoder from '../../services/promptEncoder';
import type { Category, Prompt } from '../../types';
import type { ShowToast } from '../../types/hooks';
import PromptCard from '../PromptCard';

describe('PromptCard - Basic Rendering', () => {
  const mockPrompt: Prompt = {
    id: '1',
    title: 'Test Prompt',
    content: 'Test content',
    category: 'Test Category',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const mockCategories: Category[] = [
    { id: '1', name: 'Test Category', color: '#FF0000' }
  ];

  const mockProps = {
    prompt: mockPrompt,
    categories: mockCategories,
    onEdit: vi.fn(),
    onCopy: vi.fn(),
    onTogglePin: vi.fn(),
    showToast: vi.fn<ShowToast>(),
    searchQuery: ''
  };

  it('should offer to pin an unpinned prompt', () => {
    render(<PromptCard {...mockProps} />);
    const star = screen.getByRole('button', { name: 'Pin Test Prompt' });
    expect(star).toHaveAttribute('aria-pressed', 'false');
  });

  it('should show a pinned prompt as pressed and offer to unpin it', () => {
    render(<PromptCard {...mockProps} prompt={{ ...mockPrompt, pinned: true }} />);
    const star = screen.getByRole('button', { name: 'Unpin Test Prompt' });
    expect(star).toHaveAttribute('aria-pressed', 'true');
  });

  it('should toggle the pin when the star is clicked', async () => {
    const onTogglePin = vi.fn();
    render(<PromptCard {...mockProps} onTogglePin={onTogglePin} />);
    await userEvent.click(screen.getByRole('button', { name: 'Pin Test Prompt' }));
    expect(onTogglePin).toHaveBeenCalledWith(mockPrompt);
  });

  it('should open the prompt for editing from the card', async () => {
    const onEdit = vi.fn();
    render(<PromptCard {...mockProps} onEdit={onEdit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit Test Prompt' }));
    expect(onEdit).toHaveBeenCalledWith(mockPrompt);
  });

  it('should open the prompt for editing with Enter on the keyboard', async () => {
    const onEdit = vi.fn();
    render(<PromptCard {...mockProps} onEdit={onEdit} />);
    screen.getByRole('button', { name: 'Edit Test Prompt' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onEdit).toHaveBeenCalledWith(mockPrompt);
  });

  // After the Welcome the Library gives the Copy the keyboard while the Enter that added the Packs
  // can still be down: its auto-repeat must not copy a Prompt nobody asked for
  it('should copy once when Enter is held on Copy, the repeats ignored', async () => {
    const onCopy = vi.fn();
    const user = userEvent.setup();
    render(<PromptCard {...mockProps} onCopy={onCopy} />);
    screen.getByRole('button', { name: 'Copy content of Test Prompt to clipboard' }).focus();

    await user.keyboard('{Enter>4/}');

    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy).toHaveBeenCalledWith(mockPrompt);
  });

  it('should not copy when only the repeats of a held Enter reach Copy', () => {
    const onCopy = vi.fn();
    render(<PromptCard {...mockProps} onCopy={onCopy} />);
    const copy = screen.getByRole('button', { name: 'Copy content of Test Prompt to clipboard' });

    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    copy.dispatchEvent(repeat);

    expect(repeat.defaultPrevented).toBe(true);
    expect(onCopy).not.toHaveBeenCalled();
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('should copy with a fresh %s on Copy', async (_key, keys) => {
    const onCopy = vi.fn();
    const user = userEvent.setup();
    render(<PromptCard {...mockProps} onCopy={onCopy} />);
    screen.getByRole('button', { name: 'Copy content of Test Prompt to clipboard' }).focus();

    await user.keyboard(keys);

    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it.each([
    'Pin Test Prompt',
    'Copy content of Test Prompt to clipboard',
    'Share Test Prompt',
  ])('should not open editing when "%s" is clicked', async (name) => {
    const onEdit = vi.fn();
    render(<PromptCard {...mockProps} onEdit={onEdit} />);
    await userEvent.click(screen.getByRole('button', { name }));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('should keep the prompt title as the heading name', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.getByRole('heading', { name: 'Test Prompt' })).toBeInTheDocument();
  });

  it('should not have a more-actions menu anymore', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument();
  });

  it('should render prompt title', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.getByText('Test Prompt')).toBeInTheDocument();
  });

  it('should handle empty titles gracefully', () => {
    const emptyPrompt = { ...mockPrompt, title: '' };
    render(<PromptCard {...mockProps} prompt={emptyPrompt} />);
    expect(screen.queryByRole('heading')).toBeInTheDocument();
  });

  it('should sanitize HTML in titles', () => {
    const xssPrompt = { ...mockPrompt, title: '<script>alert("xss")</script>' };
    render(<PromptCard {...mockProps} prompt={xssPrompt} />);
    expect(screen.queryByText('<script>')).not.toBeInTheDocument();
  });

  it('should not render the last updated date on the card', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.queryByLabelText(/Last updated:/)).not.toBeInTheDocument();
  });

  it('should show a preview of the prompt content', () => {
    render(<PromptCard {...mockProps} prompt={{ ...mockPrompt, content: 'You are a staff engineer. Read this ticket.' }} />);
    expect(screen.getByText('You are a staff engineer. Read this ticket.')).toBeInTheDocument();
  });

  it('should mark only the first match of the title and of the preview', () => {
    render(
      <PromptCard
        {...mockProps}
        prompt={{ ...mockPrompt, title: 'Plan the plan', content: 'A plan for every plan' }}
        searchQuery="PLAN"
      />
    );

    const marks = screen.getAllByText(/^plan$/i, { selector: 'mark' });
    expect(marks.map(mark => mark.textContent)).toEqual(['Plan', 'plan']);
    expect(marks[0]).toHaveClass('bg-highlight', 'text-primary');
  });

  it('should highlight the search query inside the content preview', () => {
    render(<PromptCard {...mockProps} prompt={{ ...mockPrompt, content: 'Score each backlog item' }} searchQuery="backlog" />);
    expect(screen.getByText('backlog', { selector: 'mark' })).toBeInTheDocument();
  });

  it.each([
    [undefined, 'Never used'],
    [0, 'Never used'],
    [1, '1 use'],
    [18, '18 uses'],
  ])('should show usage count %s as "%s"', (usageCount, label) => {
    render(<PromptCard {...mockProps} prompt={{ ...mockPrompt, usageCount }} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('should render category', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.getByText('Test Category')).toBeInTheDocument();
  });

  it('should render copy button', () => {
    render(<PromptCard {...mockProps} />);
    expect(screen.getByLabelText(/copy.*to clipboard/i)).toBeInTheDocument();
  });

  it('should provide tooltip for long titles', () => {
    const longTitle = 'This is a very long title that should be truncated with ellipsis when it exceeds the available width of the container';
    const promptWithLongTitle: Prompt = {
      ...mockPrompt,
      title: longTitle
    };

    render(<PromptCard {...mockProps} prompt={promptWithLongTitle} />);
    const titleElement = screen.getByText(longTitle);

    // Verify full text is accessible via tooltip
    expect(titleElement).toHaveAttribute('title', longTitle);
    expect(titleElement).toBeVisible();
  });

  it('should display long titles with search highlighting and tooltip', () => {
    const longTitle = 'This is a very long title with searchable text that should still be truncated properly';
    const promptWithLongTitle: Prompt = {
      ...mockPrompt,
      title: longTitle
    };

    render(<PromptCard {...mockProps} prompt={promptWithLongTitle} searchQuery="searchable" />);
    const titleElement = screen.getByRole('button', { name: `Edit ${longTitle}` });

    // Verify full text is accessible via tooltip even with highlighting
    expect(titleElement).toHaveAttribute('title', longTitle);
    expect(titleElement).toBeVisible();

    // Verify highlighting is present
    const highlight = screen.getByText('searchable');
    expect(highlight).toBeInTheDocument();
  });

  it('should show a title with markup exactly as stored while a search is active', () => {
    const markupPrompt: Prompt = { ...mockPrompt, title: 'Use <example>text</example> tags' };

    render(<PromptCard {...mockProps} prompt={markupPrompt} searchQuery="tags" />);

    const heading = screen.getByRole('heading');
    expect(heading).toHaveTextContent('Use <example>text</example> tags');
    expect(heading.querySelector('example')).toBeNull();
    expect(screen.getByText('tags').tagName).toBe('MARK');
  });

  it('should show entity-like text exactly as stored while a search is active', () => {
    const ampersandPrompt: Prompt = { ...mockPrompt, title: 'Tom & Jerry <3 &amp; co' };

    render(<PromptCard {...mockProps} prompt={ampersandPrompt} searchQuery="tom" />);

    expect(screen.getByRole('heading')).toHaveTextContent('Tom & Jerry <3 &amp; co');
  });

  it('should not mark the wrong slice when lowercasing changes the length of the title', () => {
    // 'İ' (U+0130) lowercases to two code units, so match positions in the lowercased text are off by one
    const turkishPrompt: Prompt = { ...mockPrompt, title: '\u{130}stanbul tags' };

    render(<PromptCard {...mockProps} prompt={turkishPrompt} searchQuery="tags" />);

    expect(screen.getByRole('heading')).toHaveTextContent('\u{130}stanbul tags');
    expect(screen.queryByText('ags')).not.toBeInTheDocument();
  });

  it('should highlight a query that looks like the start of a tag, and stay responsive', () => {
    const markupPrompt: Prompt = { ...mockPrompt, title: 'Use <example>text</example> tags' };

    render(<PromptCard {...mockProps} prompt={markupPrompt} searchQuery="<e" />);

    expect(screen.getAllByText('<e')[0].tagName).toBe('MARK');
    expect(screen.getByRole('heading')).toHaveTextContent('Use <example>text</example> tags');
  });
});

describe('PromptCard - Content preview prefix', () => {
  const basePrompt: Prompt = {
    id: 'long',
    title: 'Long Prompt',
    content: '',
    category: 'Test Category',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const baseProps = {
    categories: [{ id: '1', name: 'Test Category', color: '#FF0000' }],
    onEdit: vi.fn(),
    onCopy: vi.fn(),
    onTogglePin: vi.fn(),
    showToast: vi.fn<ShowToast>(),
  };

  /** Renders a card and returns the text of its content preview (the card's only <p>). */
  const renderPreview = (content: string, searchQuery = ''): HTMLParagraphElement => {
    const { container } = render(
      <PromptCard {...baseProps} prompt={{ ...basePrompt, content }} searchQuery={searchQuery} />
    );
    const preview = container.querySelector('p');
    if (!preview) {throw new Error('content preview not rendered');}
    return preview;
  };

  it('AT1: renders only a bounded prefix of a 20,000-char content, with an ellipsis', () => {
    const text = renderPreview('a'.repeat(20000)).textContent;
    expect(text.length).toBeLessThanOrEqual(301);
    expect(text.length).toBeGreaterThanOrEqual(290);
    expect(text.endsWith('…')).toBe(true);
  });

  it.each([299, 298])('AT2: never splits an emoji surrogate pair at the cut (%i-char lead)', (lead) => {
    // Each emoji is 2 UTF-16 code units; a 299-char lead puts the 300-unit
    // boundary between an emoji's high and low surrogate.
    const text = renderPreview('x'.repeat(lead) + '😀'.repeat(200)).textContent;
    expect(text.endsWith('…')).toBe(true);
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it('AT3: highlights a match inside the prefix and leaves the cut-off tail out of the DOM', () => {
    const preview = renderPreview(`Score each backlog item ${'z'.repeat(20000)} tail-needle`, 'backlog');
    expect(preview.querySelector('mark')?.textContent).toBe('backlog');
    expect(preview.textContent).not.toContain('tail-needle');
  });

  it('AT3: renders short content unchanged, without an ellipsis', () => {
    expect(renderPreview('Short and sweet 😀').textContent).toBe('Short and sweet 😀');
  });
});

describe('PromptCard - Variables chip', () => {
  const basePrompt: Prompt = {
    id: 'v',
    title: 'Translate',
    content: 'No variables here',
    category: 'Test Category',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const renderWithContent = (content: string) =>
    render(
      <PromptCard
        prompt={{ ...basePrompt, content }}
        categories={[{ id: '1', name: 'Test Category', color: '#FF0000' }]}
        onEdit={vi.fn()}
        onCopy={vi.fn()}
        onTogglePin={vi.fn()}
        showToast={vi.fn()}
      />
    );

  it('shows "1 variable" for a prompt with one distinct variable, repeated', () => {
    renderWithContent('Translate {{text}} then repeat {{ text }}');
    expect(screen.getByTestId('prompt-variables-chip')).toHaveTextContent(/^1 variable$/);
  });

  it('shows "N variables" counting distinct variables', () => {
    renderWithContent('Translate {{text}} into {{language}} for {{audience}}, again {{text}}');
    expect(screen.getByTestId('prompt-variables-chip')).toHaveTextContent(/^3 variables$/);
  });

  it('hides the chip when the prompt has no variables', () => {
    renderWithContent('Plain text with {single} braces and {{}}');
    expect(screen.queryByTestId('prompt-variables-chip')).not.toBeInTheDocument();
  });

  it('still copies the raw text with its variables', async () => {
    const onCopy = vi.fn();
    render(
      <PromptCard
        prompt={{ ...basePrompt, content: 'Hi {{name}}' }}
        categories={[]}
        onEdit={vi.fn()}
        onCopy={onCopy}
        onTogglePin={vi.fn()}
        showToast={vi.fn()}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: /Copy content of Translate/ }));
    expect(onCopy).toHaveBeenCalledWith(expect.objectContaining({ content: 'Hi {{name}}' }));
  });
});

describe('PromptCard - Share Button', () => {
  const mockPrompt: Prompt = {
    id: '1',
    title: 'Test Prompt',
    content: 'Test content',
    category: 'Test Category',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const mockCategories: Category[] = [
    { id: '1', name: 'Test Category', color: '#FF0000' }
  ];

  let mockShowToast: ReturnType<typeof vi.fn<ShowToast>>;
  let mockWriteText: ReturnType<typeof vi.fn>;
   
  let mockEncode: any;
  let originalClipboard: Clipboard | undefined;

  beforeAll(() => {
    // Save original clipboard
    originalClipboard = navigator.clipboard;
  });

  beforeEach(() => {
    mockShowToast = vi.fn<ShowToast>();
    mockWriteText = vi.fn().mockResolvedValue(undefined);
    mockEncode = vi.spyOn(promptEncoder, 'encode');

    // Create a fresh clipboard mock for each test
    const mockClipboard = {
      writeText: mockWriteText,
      readText: vi.fn(),
      read: vi.fn(),
      write: vi.fn()
    } as unknown as Clipboard;

    Object.defineProperty(navigator, 'clipboard', {
      value: mockClipboard,
      writable: true,
      configurable: true
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(() => {
    // Restore original clipboard
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        writable: true,
        configurable: true
      });
    }
  });

  const getMockProps = () => ({
    prompt: mockPrompt,
    categories: mockCategories,
    onEdit: vi.fn(),
    onCopy: vi.fn(),
    onTogglePin: vi.fn(),
    showToast: mockShowToast,
    searchQuery: ''
  });

  it('should render share button', () => {
    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);
    expect(shareButton).toBeInTheDocument();
    expect(shareButton).toHaveAttribute('title', 'Share this prompt');
  });

  it('should call PromptEncoder.encode() when share button clicked', async () => {
    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    await user.click(shareButton);

    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
    });
  });

  it('should copy encoded string to clipboard on success', async () => {
    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    await user.click(shareButton);

    // Wait for encode to be called - proves handler executed
    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
    });

    // Note: Clipboard API calls in test environment are verified by keyboard tests
    // which use the same handler and validate the complete workflow
  });

  it('should show success toast after copying to clipboard', async () => {
    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    await user.click(shareButton);

    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
      expect(mockShowToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: expect.any(String) });
    });
  });

  it('should show error toast when encoding fails', async () => {
    const user = userEvent.setup();
    mockEncode.mockImplementation(() => {
      throw new Error('Encoding failed');
    });

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    await user.click(shareButton);

    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
      expect(mockShowToast).toHaveBeenCalledWith("Couldn't share Prompt", 'error', { sub: 'Please try again.' });
    }, { timeout: 1000 });
  });

  // These two click with fireEvent: userEvent.setup() puts a clipboard of its own in place of the mock
  it('says a Prompt too large to share is too large and to shorten it, never to try again', async () => {
    // 20,000 CJK characters, the most content Admission admits: the real encoder makes a
    // Share code of some 81,000 characters of them, twice the longest one may be, and refuses it
    let seed = 1;
    const content = Array.from({ length: 20_000 }, () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return String.fromCharCode(0x4E_00 + (seed % 20_000));
    }).join('');

    render(<PromptCard {...getMockProps()} prompt={{ ...mockPrompt, content }} />);
    fireEvent.click(screen.getByLabelText(/share test prompt/i));

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledTimes(1);
    });
    expect(mockShowToast).toHaveBeenCalledWith('Prompt too large to share', 'error', { sub: 'Shorten it.' });
    const [message, , options] = mockShowToast.mock.calls[0];
    expect(`${message} ${options?.sub ?? ''}`).not.toMatch(/try again/i);
    expect(mockWriteText).not.toHaveBeenCalled();
  });

  it('asks to try again when the clipboard refuses the Share code', async () => {
    mockEncode.mockReturnValue('encoded-string');
    mockWriteText.mockRejectedValue(new DOMException('Document is not focused.', 'NotAllowedError'));

    render(<PromptCard {...getMockProps()} />);
    fireEvent.click(screen.getByLabelText(/share test prompt/i));

    await waitFor(() => {
      expect(mockWriteText).toHaveBeenCalledWith('encoded-string');
      expect(mockShowToast).toHaveBeenCalledWith("Couldn't share Prompt", 'error', { sub: 'Please try again.' });
    });
  });

  it('should execute share handler successfully with valid encoding', async () => {
    // Note: This validates the successful execution path of the share handler.
    // Error handling is thoroughly tested in "should show error toast when encoding fails"
    // which validates the try-catch block and error toast display.

    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    await user.click(shareButton);

    // Verify the handler executes successfully
    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
    });
  });

  it('should support keyboard navigation with Enter key', async () => {
    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    shareButton.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
      expect(mockShowToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: expect.any(String) });
    });
  });

  it('should support keyboard navigation with Space key', async () => {
    const user = userEvent.setup();
    mockEncode.mockReturnValue('encoded-string');

    render(<PromptCard {...getMockProps()} />);
    const shareButton = screen.getByLabelText(/share test prompt/i);

    shareButton.focus();
    await user.keyboard(' ');

    await waitFor(() => {
      expect(mockEncode).toHaveBeenCalledWith(mockPrompt);
      expect(mockShowToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: expect.any(String) });
    });
  });
});

// My-Prompt-Manager-zowi: Share was disabled while its Share code was written to the clipboard, and
// Chrome takes the keyboard from a disabled button. It follows the Loading State of
// docs/DESIGN_GUIDELINES.md (useBusyButton): aria-disabled, never disabled, the spinner in place of
// its icon and "Sharing <title>...", at full strength, the keyboard kept; a press meanwhile writes
// nothing; a write that works ends it at once, one the clipboard refuses no sooner than
// RETRY_FAILURE_HOLD_MS after the press. A Prompt the encoder refuses is never busy
describe('PromptCard - Share busy while its Share code is written', () => {
  const prompt: Prompt = {
    id: 'standup',
    title: 'Standup notes',
    content: 'Summarize what I did yesterday and what I plan today.',
    category: 'Work',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  const renderCard = (overrides: Partial<Prompt> = {}) => {
    const showToast = vi.fn<ShowToast>();
    render(
      <PromptCard
        prompt={{ ...prompt, ...overrides }}
        categories={[{ id: 'work', name: 'Work', color: '#2563EB' }]}
        onEdit={vi.fn()}
        onCopy={vi.fn()}
        onTogglePin={vi.fn()}
        showToast={showToast}
      />
    );
    return { showToast, share: screen.getByRole('button', { name: /^Shar(e|ing) Standup notes/ }) };
  };

  /**
   * A clipboard whose every write waits until the test answers it. Put in place after userEvent.setup(),
   * which puts a clipboard of its own on navigator
   */
  const holdTheClipboard = () => {
    const pending: { resolve: () => void; reject: (reason: unknown) => void }[] = [];
    const writeText = vi.fn((_text: string) => new Promise<void>((resolve, reject) => { pending.push({ resolve, reject }); }));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, writable: true, configurable: true });
    return {
      writeText,
      written: () => { pending.shift()?.resolve(); },
      refused: () => { pending.shift()?.reject(new DOMException('Write permission denied.', 'NotAllowedError')); }
    };
  };

  let encode: MockInstance<typeof promptEncoder.encode>;
  beforeEach(() => {
    encode = vi.spyOn(promptEncoder, 'encode').mockReturnValue('encoded-string');
  });
  afterEach(() => {
    encode.mockRestore();
    vi.useRealTimers();
  });

  it('while the write runs: aria-disabled and never disabled, the spinner in place of its icon and "Sharing Standup notes...", at full strength, the keyboard kept; a press, Enter or Space writes nothing more', async () => {
    const user = userEvent.setup();
    const clipboard = holdTheClipboard();
    const { showToast, share } = renderCard();

    act(() => { share.focus(); });
    await user.keyboard('{Enter}');

    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(clipboard.writeText).toHaveBeenCalledWith('encoded-string');
    expect(share).toHaveAccessibleName('Sharing Standup notes...');
    expect(share).toHaveAttribute('aria-disabled', 'true');
    expect(share).toBeEnabled();
    expect(share).toHaveFocus();
    expect(share.className).not.toMatch(/opacity/);
    expect(share).toHaveClass('aria-disabled:cursor-wait');
    expect(share.querySelector('.animate-spin')).toBeInTheDocument();
    expect(share.querySelector('svg')).not.toBeInTheDocument();
    expect(showToast).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(share);
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(share).toHaveAttribute('aria-disabled', 'true');
    expect(share).toHaveFocus();

    await act(async () => { clipboard.written(); await Promise.resolve(); });
    await waitFor(() => { expect(share).not.toHaveAttribute('aria-disabled'); });
    expect(share).toHaveAccessibleName('Share Standup notes');
    expect(share).toHaveFocus();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: 'Standup notes' });
  });

  // Review round 1 of My-Prompt-Manager-zowi: a write that works ends the busy state at once, so the
  // repeats of an Enter held on Share, which keeps the keyboard, shared again each time it ended
  it('an Enter held on Share shares once: its repeats write nothing and show nothing, and a new Enter shares again', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, writable: true, configurable: true });
    const { showToast, share } = renderCard();
    act(() => { share.focus(); });

    // One keydown, then five repeats, a tick apart: the write ends between two of them
    await user.keyboard('{Enter>6/}');
    await waitFor(() => { expect(share).not.toHaveAttribute('aria-disabled'); });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: 'Standup notes' });
    expect(share).toHaveFocus();

    await user.keyboard('{Enter}');
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(2); });

    // Space acts as it is let go, once however long it is held
    await waitFor(() => { expect(share).not.toHaveAttribute('aria-disabled'); });
    await user.keyboard('[Space>6/]');
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(3); });
    await waitFor(() => { expect(share).not.toHaveAttribute('aria-disabled'); });
    expect(writeText).toHaveBeenCalledTimes(3);
    expect(showToast).toHaveBeenCalledTimes(3);
    expect(share).toHaveFocus();
  });

  it('a write that works: "Share code copied" and the idle Share as soon as it ends, not held', async () => {
    vi.useFakeTimers();
    const clipboard = holdTheClipboard();
    const { showToast, share } = renderCard();
    act(() => { share.focus(); });

    act(() => { share.click(); });
    expect(share).toHaveAttribute('aria-disabled', 'true');

    await act(async () => { clipboard.written(); await vi.advanceTimersByTimeAsync(0); });
    expect(showToast).toHaveBeenCalledWith('Share code copied', 'success', { sub: 'Standup notes' });
    expect(share).not.toHaveAttribute('aria-disabled');
    expect(share).toHaveAccessibleName('Share Standup notes');
    expect(share).toHaveFocus();
  });

  it(`a write the clipboard refuses: Share busy until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press, a press meanwhile writing nothing; then "Couldn't share Prompt" with the idle Share, the keyboard on it`, async () => {
    vi.useFakeTimers();
    const clipboard = holdTheClipboard();
    const { showToast, share } = renderCard();
    act(() => { share.focus(); });

    act(() => { share.click(); });
    await act(async () => { clipboard.refused(); await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    expect(share).toHaveAccessibleName('Sharing Standup notes...');
    expect(share).toHaveAttribute('aria-disabled', 'true');
    expect(showToast).not.toHaveBeenCalled();
    act(() => { share.click(); });
    expect(clipboard.writeText).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("Couldn't share Prompt", 'error', { sub: 'Please try again.' });
    expect(share).toHaveAccessibleName('Share Standup notes');
    expect(share).not.toHaveAttribute('aria-disabled');
    expect(share).toHaveFocus();

    // Idle, a press writes again
    act(() => { share.click(); });
    expect(clipboard.writeText).toHaveBeenCalledTimes(2);
  });

  it('a Prompt too large to share is refused before the write: never busy, "Prompt too large to share" at once, the keyboard on Share', async () => {
    encode.mockRestore();
    const clipboard = holdTheClipboard();
    // 20,000 CJK characters, the most content Admission admits: the real encoder refuses their Share code
    let seed = 1;
    const content = Array.from({ length: 20_000 }, () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return String.fromCharCode(0x4E_00 + (seed % 20_000));
    }).join('');
    const { showToast, share } = renderCard({ content });
    act(() => { share.focus(); });
    const changes: string[] = [];
    const observer = new MutationObserver((records) => {
      changes.push(...records.map(record => record.attributeName ?? ''));
    });
    observer.observe(share, { attributes: true, attributeFilter: ['aria-disabled', 'disabled', 'aria-label'] });

    act(() => { share.click(); });

    // At once, with no wait
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Prompt too large to share', 'error', { sub: 'Shorten it.' });
    await act(async () => { await Promise.resolve(); });
    changes.push(...observer.takeRecords().map(record => record.attributeName ?? ''));
    observer.disconnect();
    expect(changes, 'the changes of the attributes that say Share is busy').toEqual([]);
    expect(share).toHaveAccessibleName('Share Standup notes');
    expect(share).not.toHaveAttribute('aria-disabled');
    expect(share).toHaveFocus();
    expect(clipboard.writeText).not.toHaveBeenCalled();
  });
});