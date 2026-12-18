import type { Placement } from '@floating-ui/dom';
import {
  cloneElement,
  createContext,
  type FC,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';

import { useDropdownClose } from '../hooks/useDropdownClose';
import { useEnhancedFloatingPosition } from '../hooks/useEnhancedFloatingPosition';
import { cn } from '../utils';
import { ignoreHeldEnter, ignoreHeldSpace, keyboardOnAnElement } from '../utils/keyboard';

// Context for custom content to access dropdown controls
interface DropdownContextValue {
  close: () => void;
  isOpen: boolean;
}

const DropdownContext = createContext<DropdownContextValue>({
  close: () => {
    // Outside a Dropdown there is no menu to close
  },
  isOpen: false
});

/**
 * A menu item's focus in forced colors (My-Prompt-Manager-rkko). Outside them it is a fill (focus:bg-muted),
 * which forced colors force to Canvas as the menu's: the item shows nothing there. It draws a 2px outline
 * in Highlight wherever that fill shows, on any focus, 2px inside its box: the menu clips what lies past
 * its edges (overflow-hidden), and 2px in keeps the ring off the menu's border and clear of its rounded
 * corners. The style comes first, as it undoes the item's focus:outline-none
 */
const ITEM_FORCED_COLORS_FOCUS =
  'forced-colors:focus:outline-solid forced-colors:focus:outline-2 forced-colors:focus:-outline-offset-4 forced-colors:focus:outline-[Highlight]';

// Export hook for custom content to use
export const useDropdown = () => useContext(DropdownContext);

// Dropdown items type for simple list mode
export interface DropdownItem {
  id: string;
  label: ReactNode;
  onSelect: () => void;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** Type of item - 'separator' items render as dividers */
  type?: 'item' | 'separator';
}

/** How the trigger opened the menu, which says where the keyboard goes as it opens */
type OpenedWith = 'keyboard' | 'pointer';

// Interface for trigger element props we need to extract
interface TriggerHandlers {
  onClick?: (e: React.MouseEvent) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  id?: string;
}

// Type guards for proper function signature validation
const isMouseEventHandler = (fn: unknown): fn is (e: React.MouseEvent) => void => {
  return typeof fn === 'function';
};

const isKeyboardEventHandler = (fn: unknown): fn is (e: React.KeyboardEvent) => void => {
  return typeof fn === 'function';
};

// Helper to safely extract trigger handlers with runtime validation
const extractTriggerHandlers = (props: unknown): TriggerHandlers => {
  if (!props || typeof props !== 'object') {
    return { onClick: undefined, onKeyDown: undefined, id: undefined };
  }

  const obj = props as Record<string, unknown>;
  return {
    onClick: isMouseEventHandler(obj.onClick) ? obj.onClick : undefined,
    onKeyDown: isKeyboardEventHandler(obj.onKeyDown) ? obj.onKeyDown : undefined,
    id: typeof obj.id === 'string' ? obj.id : undefined
  };
};

// Main dropdown props
export interface DropdownProps {
  /** The trigger element (button, etc.) */
  trigger: ReactElement;
  /** Items for simple list mode (mutually exclusive with children) */
  items?: DropdownItem[];
  /** Custom content (mutually exclusive with items) */
  children?: ReactNode;
  /** Placement of dropdown relative to trigger */
  placement?: Placement;
  /** Whether to close on item selection (default: true) */
  closeOnSelect?: boolean;
  /** Controlled open state */
  open?: boolean;
  /** Callback when open state changes */
  onOpenChange?: (open: boolean) => void;
  /** Additional CSS classes for dropdown content */
  className?: string;
  /** Additional CSS classes for items */
  itemClassName?: string;
  /** Whether to render in a portal (default: true) */
  portal?: boolean;
  /** Container for portal (default: document.body). If invalid or not in document, falls back to document.body */
  portalContainer?: HTMLElement;
  /** Offset from trigger in pixels */
  offset?: number;
  /** Whether to close on escape key (default: true) */
  closeOnEscape?: boolean;
  /** Whether to focus trigger on close (default: true) */
  focusTriggerOnClose?: boolean;
  /** Optional aria-label for the dropdown menu */
  ariaLabel?: string;
  /** Match the width of the trigger element */
  matchWidth?: boolean;
}

/**
 * Flexible dropdown component that supports both simple item lists and custom content
 *
 * @example
 * // Simple list mode
 * <Dropdown
 *   trigger={<button>Open Menu</button>}
 *   items={[
 *     { id: '1', label: 'Option 1', onSelect: handleOption1 },
 *     { id: '2', label: 'Option 2', onSelect: handleOption2 }
 *   ]}
 * />
 *
 * @example
 * // Custom content mode
 * <Dropdown trigger={<button>Open</button>}>
 *   <div className="p-4">
 *     <CustomContent />
 *   </div>
 * </Dropdown>
 */
export const Dropdown: FC<DropdownProps> = ({
  trigger,
  items,
  children,
  placement = 'bottom-start',
  closeOnSelect = true,
  open: controlledOpen,
  onOpenChange,
  className,
  itemClassName,
  portal = true,
  portalContainer = document.body,
  offset = 4,
  closeOnEscape = true,
  focusTriggerOnClose = true,
  ariaLabel,
  matchWidth = false
}) => {
  // State management - support both controlled and uncontrolled modes
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  // Generate unique IDs for ARIA relationships
  const dropdownId = useId();

  // Refs for positioning and close detection
  const triggerRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // How the trigger asked to open the menu: state, so that it renders with the open it asks for, in the
  // same batch, and the effect that gives the menu the keyboard reads it once
  const [openedWith, setOpenedWith] = useState<OpenedWith | null>(null);

  // Handle open state changes
  const handleOpenChange = (open: boolean) => {
    if (!isControlled) {
      setUncontrolledOpen(open);
    }
    onOpenChange?.(open);
  };

  // The trigger's toggle, noting how it opens the menu; a close notes nothing
  const handleToggle = (how: OpenedWith) => {
    setOpenedWith(isOpen ? null : how);
    handleOpenChange(!isOpen);
  };

  // Close function for context
  const handleClose = () => {
    handleOpenChange(false);
  };

  // Use positioning hook
  useEnhancedFloatingPosition(isOpen, triggerRef, contentRef, {
    placement,
    offset,
    enableShift: true,
    enableFlip: true,
    maxHeight: 400,
    matchWidth
  });

  // Use close detection hook
  useDropdownClose({
    isOpen,
    onClose: handleClose,
    triggerRef,
    menuRef: contentRef,
    closeOnEscape,
    focusOnEscape: focusTriggerOnClose ? triggerRef : undefined
  });

  // Handle keyboard navigation for items mode
  // Use a primitive dependency to avoid re-runs when items array reference changes
  const hasItems = !!items;

  // Tab and Shift+Tab close a menu, as a native one: the button takes the keyboard back, and the
  // browser's own Tab, not prevented, moves it on from there to the control after it or before it
  // (My-Prompt-Manager-vx3b). The button is only where that Tab starts, so even with focusTriggerOnClose
  // off. An effect event, so the menu's key listener closes it with this render's onOpenChange
  const leaveWithTab = useEffectEvent(() => {
    triggerRef.current?.focus();
    handleClose();
  });

  useEffect(() => {
    if (!isOpen || !hasItems || !contentRef.current) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        leaveWithTab();
        return;
      }

      const itemElements = contentRef.current?.querySelectorAll<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled])'
      );

      if (!itemElements || itemElements.length === 0) {
        return;
      }

      const currentIndex = Array.from(itemElements).findIndex(
        el => el === document.activeElement
      );

      switch (event.key) {
        case 'ArrowDown': {
          event.preventDefault();
          const nextIndex = currentIndex < itemElements.length - 1 ? currentIndex + 1 : 0;
          itemElements[nextIndex].focus();
          break;
        }

        case 'ArrowUp': {
          event.preventDefault();
          const prevIndex = currentIndex > 0 ? currentIndex - 1 : itemElements.length - 1;
          itemElements[prevIndex].focus();
          break;
        }

        case 'Home':
          event.preventDefault();
          itemElements[0].focus();
          break;

        case 'End':
          event.preventDefault();
          itemElements[itemElements.length - 1].focus();
          break;

        case 'Enter':
        case ' ':
          // A key held down presses nothing with its repeats: an Enter held on the button that opened the
          // menu with it reaches the first item, which has the keyboard by then, and pressed it
          // (Export configuration copied, My-Prompt-Manager-vx3b)
          if (event.repeat) {
            event.preventDefault();
            break;
          }
          if (document.activeElement instanceof HTMLButtonElement) {
            event.preventDefault();
            // The item chosen hands the keyboard on, to the button or where its action puts it, and on
            // from there when the action takes the button away (a custom site's Remove): the repeats of
            // the key held from now press nothing there until it is let go. A Space's would arm the
            // control that has the keyboard then, and the key let go would press it
            if (event.key === 'Enter') {
              ignoreHeldEnter();
            } else {
              ignoreHeldSpace();
            }
            document.activeElement.click();
          }
          break;
      }
    };

    // Store ref to avoid stale closure
    const contentElement = contentRef.current;

    // Attach keyboard listener
    contentElement.addEventListener('keydown', handleKeyDown);

    return () => {
      contentElement.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, hasItems]);

  // The keyboard as the trigger opens the menu (My-Prompt-Manager-l5eq), placed once, in the render
  // that brings the trigger's request. Opened with the keyboard, the first enabled item takes it. Opened
  // with a pointer, or with the keyboard while every item is disabled, the menu itself takes it, so no
  // item shows focus (focus:bg-muted) and the arrows reach the items, once enabled for the latter. A
  // request the owner does not follow in that render (controlled open) is dropped there, so a later open
  // by the owner moves nothing; nor does any open the trigger did not ask
  useEffect(() => {
    if (openedWith === null) {
      return;
    }
    setOpenedWith(null);
    const menu = contentRef.current;
    if (!isOpen || !hasItems || menu === null) {
      return;
    }
    const firstItem = openedWith === 'keyboard'
      ? menu.querySelector<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')
      : null;
    if (firstItem) {
      firstItem.focus();
    } else {
      menu.focus({ preventScroll: true });
    }
  }, [openedWith, isOpen, hasItems]);

  // Extract trigger props with runtime validation
  const triggerHandlers = extractTriggerHandlers(trigger.props);

  // Define the props type for cloneElement to avoid unsafe type assertions
  type EnhancedTriggerProps = React.HTMLAttributes<HTMLElement> & {
    ref: React.Ref<HTMLElement>;
    'aria-expanded': boolean;
    'aria-haspopup': 'menu' | 'dialog';
    'aria-controls': string;
  };

  // Build enhanced trigger props with proper typing
  const enhancedTriggerProps: EnhancedTriggerProps = {
    ref: triggerRef,
    onClick: (e: React.MouseEvent) => {
      triggerHandlers.onClick?.(e);
      // A click no pointer made (detail 0: a screen reader's activation, element.click()) opens as the keyboard does
      handleToggle(e.detail === 0 ? 'keyboard' : 'pointer');
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      // Handle Space and Enter keys to toggle dropdown and prevent scrolling
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        // A key held down toggles the menu once: an item pressed with Space gives the keyboard back to
        // the button, where the key's repeats would open the menu again (My-Prompt-Manager-vx3b)
        if (!e.repeat) {
          handleToggle('keyboard');
        }
      }
      triggerHandlers.onKeyDown?.(e);
    },
    'aria-expanded': isOpen,
    'aria-haspopup': items ? 'menu' : 'dialog',
    'aria-controls': dropdownId
  };

  // SAFETY: Using ref callback pattern which is safe with cloneElement.
  // The ref is assigned synchronously during render, and triggerRef is stable
  // across renders because it's created with useRef outside this function.
  // This pattern is documented in React docs: https://react.dev/reference/react/cloneElement#caveats
  // This ref pattern is documented in React and safe despite lint warnings.
  const enhancedTrigger = cloneElement(trigger, enhancedTriggerProps);

  // Validate portal container - ensure it's a valid HTMLElement in the document
  // Falls back to document.body if invalid to prevent runtime errors
  const getValidPortalContainer = (): HTMLElement => {
    // Check if portalContainer is a valid HTMLElement and is connected to the document
    // Note: portalContainer has a default value of document.body, but could be overridden with an invalid element
    if (
      portalContainer instanceof HTMLElement &&
      portalContainer.isConnected // Ensure element is in the document
    ) {
      return portalContainer;
    }

    // Fallback to document.body if validation fails
    return document.body;
  };

  const validPortalContainer = getValidPortalContainer();

  // Render dropdown content
  const dropdownContent = isOpen ? (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is menu or dialog, which both take aria-label; the rule reads a role set by an expression as none
    <div
      ref={contentRef}
      id={dropdownId}
      role={items ? 'menu' : 'dialog'}
      // A menu opened with a pointer holds the keyboard itself, its items reached with the arrows
      tabIndex={items ? -1 : undefined}
      aria-label={ariaLabel}
      aria-labelledby={!ariaLabel ? triggerHandlers.id : undefined}
      className={cn(
        'absolute z-50 min-w-32 overflow-hidden',
        'rounded-xl border border-default bg-card shadow-lg',
        // Holding the keyboard, the menu draws no ring, Chrome's own included: its items show the keyboard
        'focus:outline-none',
        'animate-in fade-in-0 zoom-in-95',
        className
      )}
      style={{ position: 'absolute', top: 0, left: 0 }}
    >
      {items ? (
        // Simple list mode
        <div className="py-1">
          {items.map(item => {
            // Check if this is a separator (special case)
            // Use explicit type field or fallback to id check for backward compatibility
            if (item.type === 'separator' || item.id === 'separator') {
              return (
                <div key={item.id} role="separator" className="my-1 h-px bg-(--border-color-divider)" />
              );
            }

            // Regular menu item
            return (
              <button
                key={item.id}
                role="menuitem"
                // Out of the Tab order, as a menu's items are: the arrows reach them, and Tab leaves the menu
                tabIndex={-1}
                disabled={item.disabled}
                onClick={() => {
                  if (!item.disabled) {
                    item.onSelect();
                    if (closeOnSelect) {
                      // The menu leaves with the item that has the keyboard: the button takes it back
                      // first, as Escape gives it back, so it is never on the document; not when the
                      // item's action has put it elsewhere (My-Prompt-Manager-2pfa)
                      if (focusTriggerOnClose && (!keyboardOnAnElement() || contentRef.current?.contains(document.activeElement))) {
                        triggerRef.current?.focus();
                      }
                      handleClose();
                    }
                  }
                }}
                className={cn(
                  'flex w-full items-center px-3 py-2 text-sm',
                  'text-secondary',
                  'hover:bg-muted',
                  'focus:bg-muted',
                  'focus:outline-none transition-colors',
                  ITEM_FORCED_COLORS_FOCUS,
                  'disabled:opacity-50 disabled:cursor-not-allowed',
                  item.disabled && 'hover:bg-transparent',
                  item.className,
                  itemClassName
                )}
              >
                {item.icon && (
                  <span className="mr-2 shrink-0">{item.icon}</span>
                )}
                <span className="text-left flex-1">{item.label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        // Custom content mode - provide context
        <DropdownContext.Provider value={{ close: handleClose, isOpen }}>
          {children}
        </DropdownContext.Provider>
      )}
    </div>
  ) : null;

  return (
    <>
      {enhancedTrigger}
      {portal && dropdownContent
        ? createPortal(dropdownContent, validPortalContainer)
        : dropdownContent}
    </>
  );
};

// Export a separator component for visual separation in item lists
export const DropdownSeparator: FC<{ className?: string }> = ({ className }) => (
  <div
    role="separator"
    className={cn('my-1 h-px bg-(--border-color-divider)', className)}
  />
);