import { afterEach, beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest';

import { isDebugMode } from '../../utils/logger';
import { ElementPicker } from '../element-picker';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn(() => false)
}));

describe('ElementPicker: its audit in the console follows Debug mode, not the page (My-Prompt-Manager-j3i6)', () => {
  let picker: ElementPicker | undefined;
  let field: HTMLInputElement;
  let consoleLog: MockInstance<typeof console.log>;
  let elementFromPoint: MockInstance<typeof document.elementFromPoint>;

  beforeEach(() => {
    field = document.createElement('input');
    field.type = 'password';
    document.body.appendChild(field);
    elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(field);
    consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    picker?.deactivate();
    field.remove();
    document.getElementById('mpm-security-warning')?.remove();
    elementFromPoint.mockRestore();
    consoleLog.mockRestore();
    vi.mocked(isDebugMode).mockReturnValue(false);
    localStorage.removeItem('prompt-library-debug');
    sessionStorage.removeItem('element-picker-audit');
  });

  /** Points at the password field and clicks it: the picker refuses it and records the refusal in its audit */
  const refusePasswordField = (): void => {
    picker = new ElementPicker();
    picker.activate();
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 1, clientY: 1, bubbles: true }));
    document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };

  const auditLines = () => consoleLog.mock.calls.filter(([first]) => String(first).startsWith('[ElementPicker Audit]'));

  it("prints nothing for a page that sets prompt-library-debug in its own localStorage while Debug mode is off", () => {
    localStorage.setItem('prompt-library-debug', 'true');

    refusePasswordField();

    expect(sessionStorage.getItem('element-picker-audit')).toContain('blocked_selection');
    expect(auditLines()).toEqual([]);
  });

  it('prints the refusal, reduced to its categories, in Debug mode', () => {
    vi.mocked(isDebugMode).mockReturnValue(true);

    refusePasswordField();

    expect(auditLines()).toEqual([
      ['[ElementPicker Audit] blocked_selection:', expect.objectContaining({ reasonType: 'password_field' })]
    ]);
  });
});

describe('ElementPicker: the page unloading', () => {
  const pickers: ElementPicker[] = [];
  const newPicker = (): ElementPicker => {
    const picker = new ElementPicker();
    pickers.push(picker);
    return picker;
  };

  afterEach(() => {
    for (const picker of pickers.splice(0)) {
      picker.deactivate();
    }
  });

  it('cancels the pick with the service worker, as Escape does, and closes the picker', () => {
    const picker = newPicker();
    picker.activate();

    window.dispatchEvent(new Event('pagehide'));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'PICKER_CANCELLED' });
    expect(document.getElementById('mpm-element-picker-overlay')).toBeNull();
  });

  it('names the start whose picker it cancels, on page unload and on Escape', () => {
    const picker = newPicker();
    picker.activate('first');
    window.dispatchEvent(new Event('pagehide'));
    picker.activate('second');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(chrome.runtime.sendMessage).toHaveBeenNthCalledWith(1, { type: 'PICKER_CANCELLED', attempt: 'first' });
    expect(chrome.runtime.sendMessage).toHaveBeenNthCalledWith(2, { type: 'PICKER_CANCELLED', attempt: 'second' });
  });

  // The service worker sends the element to the pick of that start alone (Copilot on PR #892)
  it('names the start whose picker the element clicked comes from, the last one that activated it', () => {
    const picker = newPicker();
    picker.activate('first');
    picker.activate('second');
    const button = document.body.appendChild(document.createElement('button'));
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(button);

    button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'ELEMENT_SELECTED', attempt: 'second' }));
    elementFromPoint.mockRestore();
    button.remove();
  });

  // The picker closes there without a pick: the form that asked stayed on "Picking..."
  it('cancels the pick, by its start, as a click on a sensitive site closes the picker', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const address = vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, hostname: 'www.example.gov', href: 'https://www.example.gov/' } as Location);
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(button);
    onTestFinished(() => {
      address.mockRestore();
      elementFromPoint.mockRestore();
      button.remove();
      document.getElementById('mpm-security-warning')?.remove();
    });
    newPicker().activate('first');

    button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(document.getElementById('mpm-element-picker-overlay')).toBeNull();
    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'PICKER_CANCELLED', attempt: 'first' });
  });

  it('sends nothing once the picker is closed', () => {
    const picker = newPicker();
    picker.activate();
    picker.deactivate();

    window.dispatchEvent(new Event('pagehide'));

    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith({ type: 'PICKER_CANCELLED' });
  });

  it('goes on through an in-page address change', () => {
    const picker = newPicker();
    picker.activate();

    window.history.pushState(null, '', '#/chat/2');
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    expect(chrome.runtime.sendMessage).not.toHaveBeenCalledWith({ type: 'PICKER_CANCELLED' });
    expect(document.getElementById('mpm-element-picker-overlay')).not.toBeNull();
  });
});

describe('ElementPicker: a deactivation that names a start', () => {
  const picker = new ElementPicker();
  const overlay = () => document.getElementById('mpm-element-picker-overlay');

  afterEach(() => {
    picker.deactivate();
  });

  it('leaves the picker of a later start active when it names an earlier one', () => {
    picker.activate('earlier');
    picker.activate('later');

    picker.deactivate('earlier');

    expect(overlay()).not.toBeNull();
  });

  it('closes the picker when it names the start that activated it last', () => {
    picker.activate('earlier');
    picker.activate('later');

    picker.deactivate('later');

    expect(overlay()).toBeNull();
  });

  it('closes the picker when it names no start', () => {
    picker.activate('earlier');

    picker.deactivate();

    expect(overlay()).toBeNull();
  });
});

describe('ElementPicker: the activations and deactivations the service worker sends', () => {
  type Listener = (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: () => void) => void;
  const overlay = () => document.getElementById('mpm-element-picker-overlay');

  /** Loads the content script afresh, so its own runtime.onMessage listener is registered again */
  const loadContentScript = async (): Promise<void> => {
    vi.resetModules();
    await import('../element-picker');
  };

  /** Delivers a message to the listeners registered and not removed, in the order they were added, as Chrome does */
  const deliver = (message: { type: string; attempt?: string }): void => {
    const removed = vi.mocked(chrome.runtime.onMessage.removeListener).mock.calls.map(([listener]) => listener);
    const listeners = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls
      .map(([listener]) => listener as unknown as Listener)
      .filter((listener) => !removed.includes(listener as never));
    for (const listener of listeners) {
      listener({ ...message, source: 'background' }, {}, () => undefined);
    }
  };

  afterEach(() => {
    deliver({ type: 'DEACTIVATE_ELEMENT_PICKER' });
  });

  it('closes the picker on the deactivation of the start that activated it', async () => {
    await loadContentScript();
    deliver({ type: 'ACTIVATE_ELEMENT_PICKER', attempt: 'first' });

    deliver({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: 'first' });

    expect(overlay()).toBeNull();
  });

  it('keeps the picker of a later start on the deactivation of an earlier one', async () => {
    await loadContentScript();
    deliver({ type: 'ACTIVATE_ELEMENT_PICKER', attempt: 'earlier' });
    deliver({ type: 'ACTIVATE_ELEMENT_PICKER', attempt: 'later' });

    deliver({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: 'earlier' });

    expect(overlay()).not.toBeNull();
  });

  it('closes the picker on the deactivation of the later start', async () => {
    await loadContentScript();
    deliver({ type: 'ACTIVATE_ELEMENT_PICKER', attempt: 'earlier' });
    deliver({ type: 'ACTIVATE_ELEMENT_PICKER', attempt: 'later' });

    deliver({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: 'later' });

    expect(overlay()).toBeNull();
  });
});

// The page that asked for the pick closes with no word: the side panel's pagehide message never arrives.
// It holds the pick by a port, which Chrome closes with the page, and with the extension
describe('ElementPicker: what started the pick is gone (My-Prompt-Manager-r8cr)', () => {
  let picker: ElementPicker;
  const overlay = () => document.getElementById('mpm-element-picker-overlay');
  const cancels = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string })
    .filter((message) => message.type === 'PICKER_CANCELLED');

  /** The port by which a page holds the pick `name`; `close` closes it from the page's end, as Chrome does */
  const portOf = (name: string) => {
    const listeners: Array<() => void> = [];
    const disconnect = vi.fn();
    const port = { name, disconnect, onDisconnect: { addListener: (listener: () => void) => { listeners.push(listener); } } };
    return { port: port as unknown as chrome.runtime.Port, disconnect, close: () => { for (const listener of listeners) { listener(); } } };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    picker = new ElementPicker();
  });

  afterEach(() => {
    Object.assign(chrome.runtime, { id: 'mpm-test-extension' });
    picker.deactivate();
    vi.useRealTimers();
  });

  it('leaves the page as the page that holds the pick closes, and names its start to the service worker', () => {
    const panel = portOf('panel-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);

    panel.close();

    expect(overlay()).toBeNull();
    expect(cancels()).toEqual([{ type: 'PICKER_CANCELLED', attempt: 'first' }]);
  });

  it('goes on as long as the page holds it', () => {
    picker.activate('first', 'panel-pick');
    picker.holdBy(portOf('panel-pick').port);

    vi.advanceTimersByTime(60_000);

    expect(overlay()).not.toBeNull();
    expect(cancels()).toEqual([]);
  });

  it('refuses the port of another pick, and that of a pick that has ended', () => {
    const other = portOf('other-pick');
    const late = portOf('panel-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(other.port);
    expect(other.disconnect).toHaveBeenCalledOnce();
    other.close();
    expect(overlay()).not.toBeNull();

    picker.deactivate();
    picker.holdBy(late.port);

    expect(late.disconnect).toHaveBeenCalledOnce();
  });

  it('a pick that takes the picker over goes on as the page of the earlier one closes, and is held by its own page', () => {
    const earlier = portOf('panel-pick');
    const later = portOf('window-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(earlier.port);
    picker.activate('second', 'window-pick');
    picker.holdBy(later.port);

    expect(earlier.disconnect).toHaveBeenCalledOnce();
    earlier.close();
    expect(overlay()).not.toBeNull();

    later.close();
    expect(overlay()).toBeNull();
    expect(cancels()).toEqual([{ type: 'PICKER_CANCELLED', attempt: 'second' }]);
  });

  it('"Place the icon" from the action popup that takes the picker over is held by nothing, the earlier page neither', () => {
    const panel = portOf('panel-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);
    picker.activate('second');

    panel.close();
    vi.advanceTimersByTime(60_000);

    expect(overlay()).not.toBeNull();
    expect(cancels()).toEqual([]);
  });

  it('closes the port as the pick ends', () => {
    const panel = portOf('panel-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);

    picker.deactivate('first');

    expect(panel.disconnect).toHaveBeenCalledOnce();
  });

  // Closed while the picker starts, or its start's answer lost with a service worker that stopped
  it('leaves the page when the page that asked never holds the pick, six seconds on', () => {
    picker.activate('first', 'panel-pick');

    vi.advanceTimersByTime(5_000);
    expect(overlay()).not.toBeNull();
    vi.advanceTimersByTime(1_000);

    expect(overlay()).toBeNull();
    expect(cancels()).toEqual([{ type: 'PICKER_CANCELLED', attempt: 'first' }]);
  });

  it('waits for no page when the pick has no name, as "Place the icon" from the action popup', () => {
    picker.activate('first');

    vi.advanceTimersByTime(60_000);

    expect(overlay()).not.toBeNull();
  });

  // Copilot on PR #930: updated, turned off or removed, the extension leaves its script in the page, and
  // the picker kept its listeners and its overlay there until a click or Escape
  it('leaves the page within a second of the extension, with no message to it, a pick no page holds', () => {
    picker.activate('first');
    const removed = vi.spyOn(document, 'removeEventListener');
    Object.assign(chrome.runtime, { id: undefined });

    vi.advanceTimersByTime(1_000);

    expect(overlay()).toBeNull();
    expect(cancels()).toEqual([]);
    expect(removed.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['mousemove', 'click', 'keydown']));
    removed.mockRestore();
  });

  it.each(['click', 'keydown'] as const)('a %s before that second is up ends the picker too, and throws nothing', (type) => {
    picker.activate('first');
    const runtime = chrome.runtime;
    const button = document.body.appendChild(document.createElement('button'));
    const reached = vi.fn();
    button.addEventListener(type, reached);
    const errors = vi.fn();
    window.addEventListener('error', errors);
    // An orphaned script has no chrome.runtime at all
    Object.assign(chrome, { runtime: undefined });

    button.dispatchEvent(type === 'click' ? new MouseEvent('click', { bubbles: true, cancelable: true }) : new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const left = overlay();
    Object.assign(chrome, { runtime });

    expect(left).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    if (type === 'click') {
      expect(reached, 'the click is the page\'s').toHaveBeenCalledOnce();
    }
    window.removeEventListener('error', errors);
    button.remove();
  });
});
