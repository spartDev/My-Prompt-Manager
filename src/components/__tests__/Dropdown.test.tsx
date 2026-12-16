import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Dropdown, type DropdownItem, DropdownSeparator, useDropdown } from '../Dropdown';

// Custom content that reads the Dropdown through useDropdown
const CloseMenuButton = () => {
  const { close } = useDropdown();
  return <button onClick={close}>Close Menu</button>;
};

const OpenStateLabel = () => {
  const { isOpen } = useDropdown();
  return <div>{isOpen ? 'Open' : 'Closed'}</div>;
};

describe('Dropdown', () => {
  const mockItems: DropdownItem[] = [
    {
      id: '1',
      label: 'Option 1',
      onSelect: vi.fn()
    },
    {
      id: '2',
      label: 'Option 2',
      onSelect: vi.fn(),
      icon: <span>🎨</span>
    },
    {
      id: '3',
      label: 'Option 3',
      onSelect: vi.fn(),
      disabled: true
    }
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Basic Rendering', () => {
    it('renders trigger button', () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      expect(screen.getByRole('button', { name: /open menu/i })).toBeInTheDocument();
    });

    it('does not render dropdown content when closed', () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('applies aria-expanded false when closed', () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
    });

    it('applies aria-haspopup menu for items mode', () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    });

    it('applies aria-haspopup dialog for custom content mode', () => {
      render(
        <Dropdown trigger={<button>Open Menu</button>}>
          <div>Custom Content</div>
        </Dropdown>
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    });
  });

  describe('Opening and Closing', () => {
    it('opens dropdown on trigger click', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      await user.click(trigger);

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });
    });

    it('applies aria-expanded true when open', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      await user.click(trigger);

      await waitFor(() => {
        expect(trigger).toHaveAttribute('aria-expanded', 'true');
      });
    });

    it('closes dropdown on second trigger click', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });

      // Open
      await user.click(trigger);
      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      // Close
      await user.click(trigger);
      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
    });

    it('opens dropdown with Space key', async () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      trigger.focus();
      fireEvent.keyDown(trigger, { key: ' ' });

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });
    });

    it('closes dropdown on Escape key', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      await user.click(trigger);

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      fireEvent.keyDown(document, { key: 'Escape' });

      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
    });

    it('respects closeOnEscape=false', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          closeOnEscape={false}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      await user.click(trigger);

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      fireEvent.keyDown(document, { key: 'Escape' });

      // Should still be open
      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });
    });
  });

  describe('Items Mode', () => {
    it('renders all menu items', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /option 1/i })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: /option 2/i })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: /option 3/i })).toBeInTheDocument();
      });
    });

    it('renders item icons', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByText('🎨')).toBeInTheDocument();
      });
    });

    it('calls onSelect when item is clicked', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const items: DropdownItem[] = [
        { id: '1', label: 'Test Item', onSelect }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /test item/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('menuitem', { name: /test item/i }));

      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('closes dropdown after item selection by default', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Test Item', onSelect: vi.fn() }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('menuitem', { name: /test item/i }));

      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
    });

    it('respects closeOnSelect=false', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Test Item', onSelect: vi.fn() }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
          closeOnSelect={false}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('menuitem', { name: /test item/i }));

      // Should still be open
      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });
    });

    it('does not call onSelect for disabled items', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const items: DropdownItem[] = [
        { id: '1', label: 'Disabled Item', onSelect, disabled: true }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /disabled item/i })).toBeInTheDocument();
      });

      const disabledItem = screen.getByRole('menuitem', { name: /disabled item/i });
      expect(disabledItem).toBeDisabled();

      // Try to click disabled item
      await user.click(disabledItem);

      expect(onSelect).not.toHaveBeenCalled();
    });

    it('renders separators with type="separator"', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Item 1', onSelect: vi.fn() },
        { id: 'sep', label: '', onSelect: vi.fn(), type: 'separator' },
        { id: '2', label: 'Item 2', onSelect: vi.fn() }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const separator = screen.getByRole('separator');
        expect(separator).toBeInTheDocument();
      });
    });

    it('renders separators with legacy id="separator"', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Item 1', onSelect: vi.fn() },
        { id: 'separator', label: '', onSelect: vi.fn() },
        { id: '2', label: 'Item 2', onSelect: vi.fn() }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const separator = screen.getByRole('separator');
        expect(separator).toBeInTheDocument();
      });
    });

    it('applies custom className to items', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Custom Item', onSelect: vi.fn(), className: 'custom-class' }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const item = screen.getByRole('menuitem', { name: /custom item/i });
        expect(item).toHaveClass('custom-class');
      });
    });

    it('applies itemClassName to all items', async () => {
      const user = userEvent.setup();
      const items: DropdownItem[] = [
        { id: '1', label: 'Item 1', onSelect: vi.fn() },
        { id: '2', label: 'Item 2', onSelect: vi.fn() }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
          itemClassName="global-item-class"
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const item1 = screen.getByRole('menuitem', { name: /item 1/i });
        const item2 = screen.getByRole('menuitem', { name: /item 2/i });
        expect(item1).toHaveClass('global-item-class');
        expect(item2).toHaveClass('global-item-class');
      });
    });
  });

  describe('Keyboard Navigation', () => {
    it('navigates down with ArrowDown key', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems.slice(0, 2)} // Only non-disabled items
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const menu = screen.getByRole('menu');
      const item1 = screen.getByRole('menuitem', { name: /option 1/i });
      const item2 = screen.getByRole('menuitem', { name: /option 2/i });

      // Focus first item manually
      item1.focus();

      // Arrow down moves to second item
      fireEvent.keyDown(menu, { key: 'ArrowDown' });

      await waitFor(() => {
        expect(item2).toHaveFocus();
      });

      // Arrow down wraps to first item
      fireEvent.keyDown(menu, { key: 'ArrowDown' });

      await waitFor(() => {
        expect(item1).toHaveFocus();
      });
    });

    it('navigates up with ArrowUp key', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems.slice(0, 2)}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const menu = screen.getByRole('menu');

      // ArrowUp from no focus should wrap to last item
      fireEvent.keyDown(menu, { key: 'ArrowUp' });

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /option 2/i })).toHaveFocus();
      });
    });

    it('focuses first item with Home key', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems.slice(0, 2)}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const menu = screen.getByRole('menu');
      fireEvent.keyDown(menu, { key: 'Home' });

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /option 1/i })).toHaveFocus();
      });
    });

    it('focuses last item with End key', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems.slice(0, 2)}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const menu = screen.getByRole('menu');
      fireEvent.keyDown(menu, { key: 'End' });

      await waitFor(() => {
        expect(screen.getByRole('menuitem', { name: /option 2/i })).toHaveFocus();
      });
    });

    it('activates focused item with Enter key', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const items: DropdownItem[] = [
        { id: '1', label: 'Test Item', onSelect }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const item = screen.getByRole('menuitem', { name: /test item/i });
      item.focus();
      fireEvent.keyDown(item, { key: 'Enter' });

      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('activates focused item with Space key', async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const items: DropdownItem[] = [
        { id: '1', label: 'Test Item', onSelect }
      ];

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('menu')).toBeInTheDocument();
      });

      const item = screen.getByRole('menuitem', { name: /test item/i });
      item.focus();
      fireEvent.keyDown(item, { key: ' ' });

      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  // My-Prompt-Manager-l5eq: the first item takes the keyboard only when the menu is opened with it. A
  // mouse click gives the keyboard to the menu itself, so no item shows focus (focus:bg-muted, and the
  // Highlight ring in forced colors) while the arrows still reach the items
  describe('Where the keyboard goes as the menu opens', () => {
    const twoItems = (): DropdownItem[] => [
      { id: 'export', label: 'Export configuration', onSelect: vi.fn() },
      { id: 'remove', label: 'Remove', onSelect: vi.fn() }
    ];

    const renderMenu = (items: DropdownItem[] = twoItems()) => {
      const view = render(<Dropdown trigger={<button>Open Menu</button>} items={items} ariaLabel="Site actions" />);
      return { ...view, trigger: screen.getByRole('button', { name: 'Open Menu' }) };
    };

    it('opened with a mouse click, gives the keyboard to the menu, not to its first item', async () => {
      const user = userEvent.setup();
      const { trigger } = renderMenu();

      await user.click(trigger);

      const menu = await screen.findByRole('menu', { name: 'Site actions' });
      expect(menu).toHaveFocus();
      for (const item of screen.getAllByRole('menuitem')) {
        expect(item).not.toHaveFocus();
      }
    });

    it('opened with a mouse click, puts the keyboard on the first item with ArrowDown, and on the last with ArrowUp', async () => {
      const user = userEvent.setup();
      const { trigger } = renderMenu();

      await user.click(trigger);
      await screen.findByRole('menu');
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();

      await user.click(trigger);
      await waitFor(() => { expect(screen.queryByRole('menu')).not.toBeInTheDocument(); });
      await user.click(trigger);
      await screen.findByRole('menu');
      await user.keyboard('{ArrowUp}');
      expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    });

    it('opened with Enter, puts the keyboard on its first item', async () => {
      const user = userEvent.setup();
      const { trigger } = renderMenu();

      trigger.focus();
      await user.keyboard('{Enter}');

      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    });

    it('opened with Space, puts the keyboard on its first item', async () => {
      const user = userEvent.setup();
      const { trigger } = renderMenu();

      trigger.focus();
      await user.keyboard(' ');

      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    });

    it('opened with Enter, skips a disabled first item', async () => {
      const user = userEvent.setup();
      const [exportItem, removeItem] = twoItems();
      const { trigger } = renderMenu([{ ...exportItem, disabled: true }, removeItem]);

      trigger.focus();
      await user.keyboard('{Enter}');

      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    });

    it('opened with Enter while every item is disabled, gives the keyboard to the menu, whose arrows reach the items once enabled', async () => {
      const user = userEvent.setup();
      const items = twoItems();
      const withItems = (disabled: boolean) => (
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={items.map(item => ({ ...item, disabled }))}
          ariaLabel="Site actions"
        />
      );
      const { rerender } = render(withItems(true));

      screen.getByRole('button', { name: 'Open Menu' }).focus();
      await user.keyboard('{Enter}');

      const menu = await screen.findByRole('menu', { name: 'Site actions' });
      expect(menu).toHaveFocus();

      // As a site's switch finishes saving, SiteRow enables its items again
      rerender(withItems(false));
      await user.keyboard('{ArrowDown}');

      expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    });

    it('opened by a click no pointer made (detail 0, as a screen reader activates a button), puts the keyboard on its first item', async () => {
      const { trigger } = renderMenu();

      // The button does not have the keyboard first: the click alone says how the menu opened
      fireEvent.click(trigger, { detail: 0 });

      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: 'Export configuration' })).toHaveFocus();
    });

    it('leaves the keyboard where it is when the items change while the menu is open', async () => {
      const user = userEvent.setup();
      const items = twoItems();
      const { trigger, rerender } = renderMenu(items);

      trigger.focus();
      await user.keyboard('{Enter}');
      await screen.findByRole('menu');
      await user.keyboard('{ArrowDown}');
      const remove = screen.getByRole('menuitem', { name: 'Remove' });
      expect(remove).toHaveFocus();

      rerender(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={[...items, { id: 'rename', label: 'Rename', onSelect: vi.fn() }]}
          ariaLabel="Site actions"
        />
      );

      expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument();
      expect(remove).toHaveFocus();
    });

    it('opened by its owner (controlled open), takes the keyboard from no one', () => {
      const items = twoItems();
      const withMenu = (open: boolean) => (
        <>
          <input aria-label="Elsewhere" />
          <Dropdown trigger={<button>Open Menu</button>} items={items} open={open} />
        </>
      );
      const { rerender } = render(withMenu(false));
      const elsewhere = screen.getByRole('textbox', { name: 'Elsewhere' });
      elsewhere.focus();

      rerender(withMenu(true));

      expect(screen.getByRole('menu')).toBeInTheDocument();
      expect(elsewhere).toHaveFocus();
    });

    it('opened by its owner after a click it did not follow, takes the keyboard from no one', async () => {
      const user = userEvent.setup();
      const items = twoItems();
      // The owner ignores the request to open
      const ignore = vi.fn();
      const withMenu = (open: boolean) => (
        <>
          <input aria-label="Elsewhere" />
          <Dropdown trigger={<button>Open Menu</button>} items={items} open={open} onOpenChange={ignore} />
        </>
      );
      const { rerender } = render(withMenu(false));

      await user.click(screen.getByRole('button', { name: 'Open Menu' }));
      expect(ignore).toHaveBeenCalledWith(true);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      const elsewhere = screen.getByRole('textbox', { name: 'Elsewhere' });
      await user.click(elsewhere);
      expect(elsewhere).toHaveFocus();

      rerender(withMenu(true));

      expect(screen.getByRole('menu')).toBeInTheDocument();
      expect(elsewhere).toHaveFocus();
    });

    it('closed, opens nothing with ArrowDown on its button, which keeps the keyboard', async () => {
      const user = userEvent.setup();
      const { trigger } = renderMenu();

      trigger.focus();
      await user.keyboard('{ArrowDown}');

      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).toHaveFocus();
    });
  });

  describe('Custom Content Mode', () => {
    it('renders custom content', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown trigger={<button>Open Menu</button>}>
          <div>Custom Content Here</div>
        </Dropdown>
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByText('Custom Content Here')).toBeInTheDocument();
      });
    });

    it('provides close function via useDropdown hook', async () => {
      const user = userEvent.setup();

      render(
        <Dropdown trigger={<button>Open Menu</button>}>
          <CloseMenuButton />
        </Dropdown>
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByRole('dialog')).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /close menu/i }));

      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
    });

    it('provides isOpen state via useDropdown hook', async () => {
      const user = userEvent.setup();

      render(
        <Dropdown trigger={<button>Open Menu</button>}>
          <OpenStateLabel />
        </Dropdown>
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        expect(screen.getByText('Open')).toBeInTheDocument();
      });
    });
  });

  describe('Controlled Mode', () => {
    it('respects controlled open state', () => {
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          open={true}
        />
      );

      expect(screen.getByRole('menu')).toBeInTheDocument();
    });

    it('calls onOpenChange when opening', async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          onOpenChange={onOpenChange}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      expect(onOpenChange).toHaveBeenCalledWith(true);
    });

    it('calls onOpenChange when closing', async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          open={true}
          onOpenChange={onOpenChange}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  describe('Styling and Customization', () => {
    it('applies custom className to dropdown content', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          className="custom-dropdown-class"
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const menu = screen.getByRole('menu');
        expect(menu).toHaveClass('custom-dropdown-class');
      });
    });

    it('preserves original trigger onClick handler', async () => {
      const user = userEvent.setup();
      const originalOnClick = vi.fn();

      render(
        <Dropdown
          trigger={<button onClick={originalOnClick}>Open Menu</button>}
          items={mockItems}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      expect(originalOnClick).toHaveBeenCalled();
    });

    it('preserves original trigger onKeyDown handler', () => {
      const originalOnKeyDown = vi.fn();

      render(
        <Dropdown
          trigger={<button onKeyDown={originalOnKeyDown}>Open Menu</button>}
          items={mockItems}
        />
      );

      const trigger = screen.getByRole('button', { name: /open menu/i });
      fireEvent.keyDown(trigger, { key: 'a' });

      expect(originalOnKeyDown).toHaveBeenCalled();
    });
  });

  describe('Portal Rendering', () => {
    it('renders in portal by default', async () => {
      const user = userEvent.setup();
      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const menu = screen.getByRole('menu');
        // Portal renders in document.body
        expect(menu.parentElement).toBe(document.body);
      });
    });

    it('respects portal=false', async () => {
      const user = userEvent.setup();
      const { container } = render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          portal={false}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const menu = screen.getByRole('menu');
        // Not in portal, should be in container
        expect(container.contains(menu)).toBe(true);
      });
    });

    it('uses custom portal container when provided', async () => {
      const user = userEvent.setup();
      const customContainer = document.createElement('div');
      document.body.appendChild(customContainer);

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          portalContainer={customContainer}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const menu = screen.getByRole('menu');
        // Should render in custom container
        expect(menu.parentElement).toBe(customContainer);
      });

      // Cleanup
      document.body.removeChild(customContainer);
    });

    it('falls back to document.body when portal container is not in document', async () => {
      const user = userEvent.setup();
      const disconnectedContainer = document.createElement('div');
      // Note: disconnectedContainer is NOT appended to document

      render(
        <Dropdown
          trigger={<button>Open Menu</button>}
          items={mockItems}
          portalContainer={disconnectedContainer}
        />
      );

      await user.click(screen.getByRole('button', { name: /open menu/i }));

      await waitFor(() => {
        const menu = screen.getByRole('menu');
        // Should fallback to document.body
        expect(menu.parentElement).toBe(document.body);
        // Should NOT be in disconnected container
        expect(disconnectedContainer.contains(menu)).toBe(false);
      });
    });
  });

  describe('DropdownSeparator Component', () => {
    it('renders separator with correct role', () => {
      render(<DropdownSeparator />);

      const separator = screen.getByRole('separator');
      expect(separator).toBeInTheDocument();
    });

    it('applies custom className', () => {
      render(<DropdownSeparator className="custom-separator" />);

      const separator = screen.getByRole('separator');
      expect(separator).toHaveClass('custom-separator');
    });
  });
});
