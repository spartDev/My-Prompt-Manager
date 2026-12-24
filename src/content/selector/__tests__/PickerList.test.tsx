/**
 * When the list of the Prompt selector scrolls back to its top (My-Prompt-Manager-z77h). happy-dom lays
 * nothing out: where the rows are drawn is read in tests/e2e/content/prompt-selector.spec.ts.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { Prompt } from '../../types/index';
import { PickerList } from '../PickerList';

import { prompt } from './selector.fixtures';

/** The list of a search for `query`, its first row selected */
const search = (query: string, prompts: Prompt[]) => (
  <PickerList id="list" prompts={prompts} rowIds={prompts.map(({ id }) => id)} index={0} listKey="search" query={query} categoryColors={new Map()} emptyMessage="" listRef={null} onSelect={vi.fn()} onChoose={vi.fn()} />
);

/** The list of a search for `query`, then scrolled by the user */
const scrolled = (query: string, prompts: Prompt[]) => {
  const { rerender } = render(search(query, prompts));
  const list = screen.getByRole('listbox');
  list.scrollTop = 200;
  return { list, rerender };
};

describe('PickerList: a list the user scrolled', () => {
  it.each([
    ['the same first Prompt', 'ta', 'x'],
    // "t" and "a:x" read as "t:a" and "x" once joined by a colon
    ['another first Prompt, their ids and searches alike once joined', 't:a', 'a:x']
  ])('starts at its top when the search changes, with %s', (_, query, firstId) => {
    const { list, rerender } = scrolled('t', [prompt(firstId), prompt('y')]);

    rerender(search(query, [prompt('x'), prompt('y')]));

    expect(list.scrollTop).toBe(0);
  });

  it('stays where it is when it is drawn again for the same search', () => {
    const { list, rerender } = scrolled('t', [prompt('x'), prompt('y')]);

    rerender(search('t', [prompt('x'), prompt('y')]));

    expect(list.scrollTop).toBe(200);
  });
});
