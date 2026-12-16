import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { keyboardAtCommits } from '../../../test/utils/keyboardAtCommits';
import SiteRow from '../SiteRow';

/** A custom site's row, with a control before it, as the AI sites group lays it out after a Platform's */
const renderNotion = () => {
  const keyboard = keyboardAtCommits();
  const onExport = vi.fn();
  const onRemove = vi.fn();
  const onToggle = vi.fn();
  render(keyboard.wrap(
    <>
      <button type="button">Before</button>
      <SiteRow
        hostname="notion.so"
        name="Notion"
        detail="notion.so"
        icon={<span>N</span>}
        isEnabled
        onToggle={onToggle}
        onExport={onExport}
        onRemove={onRemove}
      />
    </>
  ));
  return {
    keyboard,
    onExport,
    onRemove,
    onToggle,
    trigger: screen.getByRole('button', { name: 'More actions for Notion' })
  };
};

// My-Prompt-Manager-2pfa: the item chosen closed the menu, and the keyboard it had fell to the document;
// a keyboard user then tabbed from the top of the page
describe('SiteRow - where the keyboard goes once an action of its menu is chosen', () => {
  it('menu opened with Enter, Enter on Export configuration: the keyboard lands on the ⋯ button, never on the document', async () => {
    const user = userEvent.setup();
    const { keyboard, onExport, trigger } = renderNotion();

    trigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    keyboard.start();
    await user.keyboard('{Enter}');

    expect(onExport).toHaveBeenCalledWith('notion.so');
    expect(screen.queryByRole('menu', { name: 'Notion actions' })).not.toBeInTheDocument();
    expect(keyboard.commits()).toBeGreaterThan(0);
    expect(keyboard.onDocument()).toEqual([]);
    expect(trigger).toHaveFocus();
  });

  it('menu opened with Enter, Enter on Remove: the ⋯ button has the keyboard while the row stays, never the document', async () => {
    const user = userEvent.setup();
    const { keyboard, onRemove, trigger } = renderNotion();

    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'Notion actions' });
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    keyboard.start();
    await user.keyboard('{Enter}');

    expect(onRemove).toHaveBeenCalledWith('notion.so');
    expect(keyboard.onDocument()).toEqual([]);
    expect(trigger).toHaveFocus();
  });
});

// My-Prompt-Manager-vx3b: an Enter held on the ⋯ button opened the menu, and its first repeat pressed
// Export configuration, which overwrote the clipboard; Tab walked the items and left the menu open
describe('SiteRow - a key held on its ⋯ button, and Tab in its menu', () => {
  it('Enter held on the ⋯ button opens the menu and presses nothing', async () => {
    const user = userEvent.setup();
    const { onExport, onRemove, onToggle, trigger } = renderNotion();

    trigger.focus();
    await user.keyboard('{Enter>3/}');

    expect(onExport).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
    expect(onToggle).not.toHaveBeenCalled();
    expect(screen.getByRole('menu', { name: 'Notion actions' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
  });

  it('Tab in the open menu closes it, and the keyboard goes on to the site\'s switch', async () => {
    const user = userEvent.setup();
    const { trigger } = renderNotion();

    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'Notion actions' });
    await user.tab();

    expect(screen.queryByRole('menu', { name: 'Notion actions' })).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('switch', { name: 'Notion' })).toHaveFocus();
  });

  it('Shift+Tab in the open menu closes it, and the keyboard goes back to the control before the ⋯ button', async () => {
    const user = userEvent.setup();
    const { trigger } = renderNotion();

    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu', { name: 'Notion actions' });
    await user.tab({ shift: true });

    expect(screen.queryByRole('menu', { name: 'Notion actions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
  });
});
