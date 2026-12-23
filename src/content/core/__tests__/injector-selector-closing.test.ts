/**
 * A `//` typed in the input field while the Prompt selector closes, during its 180 ms closing animation
 * (My-Prompt-Manager-kedx). Closed with nothing to insert, the selector is over for the user: the `//`
 * opens it again. While it closes to insert the chosen Prompt, the field keeps the `//` as typed.
 *
 * The real injector and Prompt selector controller on Claude's page, on the storage fake of
 * src/test/setup.ts. The timers are fake, so the animation ends when a test says so.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DURATION } from '../../selector/motion';
import { PromptLibraryInjector } from '../injector';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  refreshDebugMode: vi.fn(),
  showDebugNotification: vi.fn()
}));

vi.mock('../../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

const prompt = { id: 'p1', title: 'Summarize', content: 'Summarize this thread.', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };

let injector: PromptLibraryInjector;
let field: HTMLElement;

const dialog = (): HTMLElement | null =>
  document.getElementById('mpm-prompt-selector')?.shadowRoot?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
/** The selector as the user sees it: open, leaving, or not there */
const shows = (): string => {
  const closing = dialog()?.getAttribute('data-closing');
  return closing === undefined ? 'gone' : closing === 'true' ? 'closing' : 'open';
};
const pressInSelector = (key: string): void => {
  dialog()?.querySelector('input')?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));
};
/** Types the second slash of a `//` at the end of what the field holds: the character is written, then heard */
const typeSlashes = (): void => {
  const text = `${field.textContent ?? ''}//`;
  field.textContent = text;
  document.getSelection()?.collapse(field.firstChild, text.length);
  field.dispatchEvent(new InputEvent('input', { data: '/', inputType: 'insertText', bubbles: true, composed: true }));
};
const waitForSelector = (state: string): Promise<void> => vi.waitFor(() => { expect(shows()).toBe(state); });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://claude.ai/new');
  document.body.innerHTML = '<div class="ProseMirror" contenteditable="true" role="textbox">Draft </div>';
  field = document.querySelector('.ProseMirror') as HTMLElement;
  field.getBoundingClientRect = () => ({ x: 0, y: 0, top: 100, left: 100, right: 500, bottom: 150, width: 400, height: 50, toJSON: () => ({}) });
  await chrome.storage.local.set({ prompts: [prompt] });
  injector = new PromptLibraryInjector();
  await injector.initialize();
  await vi.advanceTimersByTimeAsync(1000);
  typeSlashes();
  await waitForSelector('open');
});

afterEach(() => {
  injector.cleanup();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('A // typed while the Prompt selector closes', () => {
  it.each([0, DURATION.close / 2, DURATION.close - 10])('%i ms after Escape opens it again, and it stays', async (after) => {
    pressInSelector('Escape');
    await vi.advanceTimersByTimeAsync(after);
    expect(shows()).not.toBe('open');

    typeSlashes();
    await waitForSelector('open');
    await vi.advanceTimersByTimeAsync(DURATION.close * 2);

    expect(shows()).toBe('open');
    expect(field.textContent).toBe('Draft ');
  });

  it('stays in the field when the selector closes to insert a Prompt, which arrives as well', async () => {
    pressInSelector('Enter');
    await vi.advanceTimersByTimeAsync(20);

    typeSlashes();
    await vi.advanceTimersByTimeAsync(1000);

    expect(shows()).toBe('gone');
    expect(field.textContent).toContain('//');
    expect(field.textContent).toContain(prompt.content);
  });
});
