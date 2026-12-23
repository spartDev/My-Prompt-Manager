/**
 * A site turned off while a strategy waits for the Platform's editor (My-Prompt-Manager-ggif): the
 * Insertion, or the Undo, writes nothing in the field after it, and fails. The strategies that wait
 * before they write are Claude's, Gemini's and those of the Lexical editors (Perplexity, Microsoft
 * 365 Copilot); the others write at once.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { editorCommand } from '../../../test/helpers/editor-command';
import { actAsLexicalEditor } from '../../../test/helpers/lexical-editor';
import type { PlatformStrategy } from '../base-strategy';
import { ClaudeStrategy } from '../claude-strategy';
import { GeminiStrategy } from '../gemini-strategy';
import { M365CopilotStrategy } from '../m365copilot-strategy';
import { PerplexityStrategy } from '../perplexity-strategy';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn()
}));

const STRATEGIES: [string, () => PlatformStrategy, (editor: HTMLElement) => typeof document.execCommand][] = [
  ['Claude', () => new ClaudeStrategy('claude.ai'), editorCommand],
  ['Gemini', () => new GeminiStrategy('gemini.google.com'), editorCommand],
  ['Perplexity', () => new PerplexityStrategy('www.perplexity.ai'), (editor) => vi.fn(actAsLexicalEditor(editor))],
  ['Microsoft 365 Copilot', () => new M365CopilotStrategy('m365.cloud.microsoft'), (editor) => vi.fn(actAsLexicalEditor(editor))]
];

describe.each(STRATEGIES)('%s, the site turned off while its editor is waited for', (_name, make, command) => {
  let editor: HTMLElement;
  let strategy: PlatformStrategy;
  const execCommand = document.execCommand;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.setAttribute('role', 'textbox');
    editor.classList.add('ql-editor');
    document.body.append(editor);
    document.execCommand = command(editor);
    strategy = make();
  });

  afterEach(() => {
    document.execCommand = execCommand;
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('writes nothing, and the Insertion fails', async () => {
    const before = editor.innerHTML;
    const inserting = strategy.insert(editor, 'PROMPT');

    strategy.stopWriting();
    await vi.advanceTimersByTimeAsync(1000);

    expect(await inserting).toEqual({ success: false, error: 'The site was turned off or the page was left' });
    expect(editor.innerHTML).toBe(before);
  });

  it('writes the Prompt on a site that stays on', async () => {
    const inserting = strategy.insert(editor, 'PROMPT');
    await vi.advanceTimersByTimeAsync(1000);

    expect(await inserting).toMatchObject({ success: true });
    expect(editor.textContent).toBe('PROMPT');
  });
});

describe('Undo in a Lexical editor, the site turned off while the editor is waited for', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it.each(['draft', ''])('leaves the field as it is, whatever it held before (%j)', async (draft) => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    document.body.append(editor);
    document.execCommand = vi.fn(actAsLexicalEditor(editor));
    const strategy = new PerplexityStrategy('www.perplexity.ai');
    await strategy.insert(editor, 'PROMPT');
    expect(editor.textContent).toBe('PROMPT');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const restoring = strategy.restore(editor, draft);
    strategy.stopWriting();
    await vi.advanceTimersByTimeAsync(1000);

    expect(await restoring).toEqual({ success: false, error: 'The site was turned off or the page was left' });
    expect(editor.textContent).toBe('PROMPT');
  });

  it('sends no Backspace over what the user typed, when the editor had taken the paste that empties the field', async () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    editor.textContent = 'PROMPT';
    document.body.append(editor);
    // An editor that takes the paste, and is slow to lay it out
    let pasted = false;
    editor.addEventListener('paste', (event) => { event.preventDefault(); pasted = true; });
    editor.addEventListener('keydown', (event) => {
      if (event.key === 'Backspace') {
        editor.textContent = (editor.textContent ?? '').slice(0, -1);
      }
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const strategy = new PerplexityStrategy('www.perplexity.ai');

    const restoring = strategy.restore(editor, '');
    await vi.waitFor(() => { expect(pasted).toBe(true); });
    strategy.stopWriting();
    editor.textContent = 'Newer text';
    await vi.advanceTimersByTimeAsync(1000);

    expect(editor.textContent).toBe('Newer text');
    expect(await restoring).toMatchObject({ success: false });
  });
});
