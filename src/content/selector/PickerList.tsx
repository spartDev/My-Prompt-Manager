import { type FC, type Ref, useEffect, useRef } from 'react';

import type { Prompt } from '../types/index';

import { variableCount } from './selectorData';

interface PickerListProps {
  id: string;
  prompts: readonly Prompt[];
  /** Index of the selected row. */
  index: number;
  /** Changes with the tab or the search, so the rows of a new list animate in. */
  listKey: string;
  /** The text searched for, empty outside a search. */
  query: string;
  /** Color of each Category by name; a Category without one takes the default dot. */
  categoryColors: ReadonlyMap<string, string>;
  /** Shown in place of the rows when there is none. */
  emptyMessage: string;
  listRef: Ref<HTMLDivElement>;
  onSelect: (index: number) => void;
  onChoose: (index: number) => void;
}

/** The DOM id of a Prompt's row, which aria-activedescendant names. */
export const rowId = (listId: string, promptId: string): string => `${listId}-${promptId}`;

/** "1 variable", "2 variables": how many distinct Variables a Prompt has. */
const variablesLabel = (count: number): string => `${String(count)} variable${count > 1 ? 's' : ''}`;

/**
 * The list of Prompts: a listbox whose selected row is named by aria-activedescendant, here and on
 * the search field, which holds the focus. Each row shows the Prompt's title, its Category and how many
 * Variables it has. Text is rendered as text, never as markup (Verbatim).
 */
export const PickerList: FC<PickerListProps> = ({ id, prompts, index, listKey, query, categoryColors, emptyMessage, listRef, onSelect, onChoose }) => {
  const selectedRef = useRef<HTMLDivElement | null>(null);
  const selected = prompts.at(index);
  // Names the selected row of this list: it changes when the selection moves and when the list or the search does
  const selectedKey = selected ? `${listKey}:${query}:${selected.id}` : null;

  // The selected row stays visible when the keyboard moves it, and a new list or search starts at its top. The first
  // row is reached by the list's own scroll: while it rises (mpm-up), scrollIntoView would bring it into view
  // where it is drawn, 12px under its place, and leave it 12px above the list once risen (My-Prompt-Manager-z77h)
  useEffect(() => {
    const row = selectedRef.current;
    if (selectedKey === null || !row) {
      return;
    }
    if (index === 0) {
      row.parentElement?.scrollTo({ top: 0 });
    } else {
      row.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedKey, index]);

  return (
    <div
      ref={listRef}
      id={id}
      className="mpm-list"
      role="listbox"
      aria-label="Prompts"
      aria-activedescendant={selected ? rowId(id, selected.id) : undefined}
      tabIndex={-1}
    >
      {prompts.map((prompt, i) => {
        const variables = variableCount(prompt);
        const color = categoryColors.get(prompt.category);
        return (
          // The listbox holds the focus and the keyboard; a row only answers the pointer
          // biome-ignore lint/a11y/useKeyWithClickEvents: keys are handled on the dialog (selectorKeys)
          <div
            key={`${listKey}:${prompt.id}`}
            ref={i === index ? selectedRef : undefined}
            id={rowId(id, prompt.id)}
            className="mpm-row"
            role="option"
            aria-selected={i === index}
            tabIndex={-1}
            data-prompt-id={prompt.id}
            // mousemove, not mouseenter: a row that scrolls under a still pointer must not take the selection
            onMouseMove={() => { if (i !== index) { onSelect(i); } }}
            onClick={() => { onChoose(i); }}
          >
            <span className="mpm-row-title">{prompt.title}</span>
            <span className="mpm-row-meta">
              <span
                className="mpm-dot"
                data-category-color={color !== undefined}
                style={color === undefined ? undefined : { background: color }}
                aria-hidden="true"
              />
              <span className="mpm-row-category">{prompt.category}</span>
              {variables > 0 && <span className="mpm-row-variables">{variablesLabel(variables)}</span>}
            </span>
          </div>
        );
      })}
      {prompts.length === 0 && <div className="mpm-empty">{emptyMessage}</div>}
    </div>
  );
};
