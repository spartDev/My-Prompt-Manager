import { afterEach, beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest';

import { trusted, userClicks, userMoves } from '../../../test/helpers/trusted-events';
import { isDebugMode } from '../../utils/logger';
import { ElementPicker } from '../element-picker';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn(() => false)
}));

/** The selectors of the elements picked, as the service worker is sent them */
const picks = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
  .map(([message]) => message as { type?: string; data?: { selector?: string } })
  .filter(({ type }) => type === 'ELEMENT_SELECTED').map(({ data }) => data?.selector);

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
    userMoves();
    userClicks();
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

// The icon of a Platform goes before the element picked: before <body>, it left the chat box for the page's
// corner, and pushed the page down
describe("ElementPicker: a click on the page itself, its body or its html, on a Platform's page and on another", () => {
  const setURL = (url: string): void => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
  };
  const address = window.location.href;
  let picker: ElementPicker;

  /** Points at the element and clicks it, and gives what the user reads of it */
  const click = (element: Element): { info: string | null | undefined; warning: string | null | undefined } => {
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(element);
    userMoves();
    const info = document.getElementById('mpm-element-info')?.textContent;
    userClicks();
    elementFromPoint.mockRestore();
    return { info, warning: document.getElementById('mpm-security-warning')?.textContent };
  };

  beforeEach(() => {
    picker = new ElementPicker();
    picker.activate();
  });

  afterEach(() => {
    picker.deactivate();
    document.getElementById('mpm-security-warning')?.remove();
    document.getElementById('send')?.remove();
    document.body.removeAttribute('id');
    setURL(address);
  });

  it.each([
    ['its body', () => document.body, ''],
    ['its body, which has an id', () => document.body, 'app'],
    ['its html', () => document.documentElement, '']
  ])('refuses %s on a Platform, says why, and picks the next element clicked', (_name, page, id) => {
    setURL('https://claude.ai/new');
    document.body.id = id;

    const { info, warning } = click(page());

    expect(warning).toBe('Cannot select this element: It is the whole page. Click the chat box, or a button beside it.');
    expect(info).toContain('It is the whole page');
    expect(info).not.toContain('Sensitive');
    expect(info).not.toContain('security');
    expect(picks()).toEqual([]);

    const send = document.body.appendChild(Object.assign(document.createElement('button'), { id: 'send' }));
    click(send);
    expect(picks()).toEqual(['#send']);
  });

  it.each([
    ['its body', () => document.body, 'body'],
    ['its html', () => document.documentElement, 'html']
  ])('picks %s on any other site', (_name, page, selector) => {
    setURL('https://notes.example.com/');

    expect(click(page()).warning).toBeUndefined();
    expect(picks()).toEqual([selector]);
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

    userMoves({}, button);
    userClicks(button);

    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'ELEMENT_SELECTED', attempt: 'second' }));
    elementFromPoint.mockRestore();
    button.remove();
  });

  // The picker closes there without a pick: the form that asked stayed on "Picking...". Whatever the click is
  // on: an element that came under the pointer since, or a field the picker refuses on any site
  it.each([
    ['the element highlighted', undefined],
    ['another one, the page having changed under the pointer', 'button'],
    ['a password field', 'input']
  ])('cancels the pick, by its start, as a click on a sensitive site closes the picker: on %s', (_name, clicked) => {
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

    userMoves({}, button);
    if (clicked) {
      const other = Object.assign(document.createElement(clicked), clicked === 'input' ? { type: 'password' } : {});
      elementFromPoint.mockReturnValue(button.appendChild(other));
    }
    if (clicked === 'input') { userMoves({}, button); }
    button.dispatchEvent(trusted(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true })));
    userClicks(button);

    expect(document.getElementById('mpm-element-picker-overlay')).toBeNull();
    expect(document.getElementById('mpm-security-warning')?.textContent).toContain('You are on a sensitive website');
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

// The extension updated, turned off or removed under an open page: Chrome leaves the picker's script running
// there, chrome.runtime gone, or its messages throwing. The picker kept every click (PR #892)
describe('ElementPicker: the service worker cannot be told', () => {
  const press = (key: string) => () => { document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); };
  const click = () => {
    const button = document.querySelector('button') ?? document;
    userMoves({}, button);
    userClicks(button);
  };
  const clickOnASensitiveSite = () => {
    const address = vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, hostname: 'www.example.gov', href: 'https://www.example.gov/' } as Location);
    onTestFinished(() => { address.mockRestore(); });
    click();
  };
  // The refused send is a plain function: a mock handles the rejections it returns, so none is ever unhandled
  const ways = [
    ['the send throws', () => { vi.mocked(chrome.runtime.sendMessage).mockImplementation((() => { throw new Error('Extension context invalidated.'); }) as never); }],
    ['chrome.runtime is gone', () => { vi.stubGlobal('chrome', { ...chrome, runtime: undefined }); }],
    ['the send is refused', () => { vi.stubGlobal('chrome', { ...chrome, runtime: { ...chrome.runtime, sendMessage: () => Promise.reject(new Error('Could not establish connection.')) } }); }]
  ] as const;
  const endings = [
    ['Escape', press('Escape')],
    ['the page left', () => { window.dispatchEvent(new Event('pagehide')); }],
    ['an element clicked', click],
    ['a click on a sensitive site', clickOnASensitiveSite]
  ] as const;

  it.each(endings)('%s: the picker has left the page as the service worker is told, once', (_ending, end) => {
    const button = document.body.appendChild(document.createElement('button'));
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(button);
    const onPage: boolean[] = [];
    vi.mocked(chrome.runtime.sendMessage).mockImplementation((() => {
      onPage.push(document.getElementById('mpm-element-picker-overlay') !== null);
      return Promise.resolve({ success: true });
    }) as never);
    const picker = new ElementPicker();
    onTestFinished(() => {
      picker.deactivate();
      elementFromPoint.mockRestore();
      button.remove();
      document.getElementById('mpm-security-warning')?.remove();
    });
    picker.activate('first');

    end();

    expect(onPage).toEqual([false]);
  });

  it.each(ways.flatMap(([way, gone]) => endings.map(([ending, end]) => [way, ending, gone, end] as const)))('%s: %s still takes the picker off the page, with no error', async (_way, _ending, gone, end) => {
    const button = document.body.appendChild(document.createElement('button'));
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(button);
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    const onRejection = (reason: unknown) => { errors.push(reason); };
    window.addEventListener('error', onError);
    process.on('unhandledRejection', onRejection);
    const picker = new ElementPicker();
    onTestFinished(() => {
      vi.unstubAllGlobals();
      picker.deactivate();
      window.removeEventListener('error', onError);
      process.off('unhandledRejection', onRejection);
      elementFromPoint.mockRestore();
      button.remove();
      document.getElementById('mpm-security-warning')?.remove();
    });
    picker.activate('first');
    gone();

    end();
    await new Promise((resolve) => { setTimeout(resolve, 0); });

    expect(document.getElementById('mpm-element-picker-overlay')).toBeNull();
    expect(document.body.style.cursor).toBe('');
    expect(userClicks(button).defaultPrevented, 'the next click taken').toBe(false);
    expect(errors).toEqual([]);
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
    const postMessage = vi.fn();
    const port = { name, disconnect, postMessage, onDisconnect: { addListener: (listener: () => void) => { listeners.push(listener); } } };
    return { port: port as unknown as chrome.runtime.Port, disconnect, postMessage, close: () => { for (const listener of listeners) { listener(); } } };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    picker = new ElementPicker();
  });

  afterEach(() => {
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

  // The form given up ends its pick through the service worker, then its page closes: one ending, no other
  it('closes the port once the picker has left the page, and tells nothing of the pick again as its page closes', () => {
    const panel = portOf('panel-pick');
    const onPage: boolean[] = [];
    panel.disconnect.mockImplementation(() => { onPage.push(overlay() !== null); });
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);

    picker.deactivate('first');
    panel.close();

    expect(onPage).toEqual([false]);
    expect(cancels()).toEqual([]);
  });

  /** What the page that holds the pick hears by its port, in order */
  const heardBy = ({ postMessage, disconnect }: ReturnType<typeof portOf>) => {
    const heard: string[] = [];
    postMessage.mockImplementation(() => { heard.push('word'); });
    disconnect.mockImplementation(() => { heard.push('closed'); });
    return heard;
  };

  // The service worker tells that page of these; a port closed with no word is of a page left
  it.each([
    ['the element clicked', () => {
      const button = document.body.appendChild(document.createElement('button'));
      const elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(button);
      userMoves();
      userClicks(button);
      elementFromPoint.mockRestore();
      button.remove();
    }],
    ['Escape', () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }],
    ['its form given up', () => { picker.deactivate('first'); }],
    ['another pick on the page', () => { picker.activate('second', 'window-pick'); }]
  ])('closes the port with a word first as the pick ends by %s (My-Prompt-Manager-34hd)', (_ending, end) => {
    const panel = portOf('panel-pick');
    const heard = heardBy(panel);
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);

    end();

    expect(heard).toEqual(['word', 'closed']);
  });

  it('refuses a port with a word first', () => {
    const late = portOf('panel-pick');
    const heard = heardBy(late);

    picker.holdBy(late.port);

    expect(heard).toEqual(['word', 'closed']);
  });

  it('says nothing by the port as the page is left: Chrome closes it, and the service worker is told if it runs', () => {
    const panel = portOf('panel-pick');
    const heard = heardBy(panel);
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);

    window.dispatchEvent(new Event('pagehide'));

    expect(heard).toEqual([]);
    expect(overlay()).toBeNull();
    expect(cancels()).toEqual([{ type: 'PICKER_CANCELLED', attempt: 'first' }]);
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
  it('leaves the page within a second of the extension, with no error, a pick no page holds', () => {
    picker.activate('first');
    const removed = vi.spyOn(document, 'removeEventListener');
    const runtime = chrome.runtime;
    Object.assign(chrome, { runtime: undefined });
    onTestFinished(() => { Object.assign(chrome, { runtime }); });

    expect(() => { vi.advanceTimersByTime(1_000); }).not.toThrow();

    expect(overlay()).toBeNull();
    expect(removed.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['mousemove', 'click', 'keydown']));
    removed.mockRestore();
  });

  it('leaves the port of a pick a page held alone once the extension is gone: Chrome has closed it', () => {
    const panel = portOf('panel-pick');
    picker.activate('first', 'panel-pick');
    picker.holdBy(panel.port);
    const runtime = chrome.runtime;
    Object.assign(chrome, { runtime: undefined });
    onTestFinished(() => { Object.assign(chrome, { runtime }); });

    vi.advanceTimersByTime(1_000);

    expect(overlay()).toBeNull();
    expect(panel.disconnect).not.toHaveBeenCalled();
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

// The highlight is placed in an overlay fixed to the window, not in the page (My-Prompt-Manager-uydl). Where
// it lands on a real page: tests/e2e/content/picker-highlight.spec.ts
describe('ElementPicker: its highlight as the page scrolls', () => {
  let picker: ElementPicker;
  let elementFromPoint: MockInstance<typeof document.elementFromPoint>;
  const highlight = () => document.getElementById('mpm-element-highlight')?.style;
  const box = () => [highlight()?.left, highlight()?.top, highlight()?.width, highlight()?.height];

  /** An element at this place in the window */
  const at = (left: number, top: number, id: string) => {
    const element = document.body.appendChild(document.createElement('button'));
    element.id = id;
    const place = { left, top };
    element.getBoundingClientRect = () => new DOMRect(place.left, place.top, 120, 40);
    return { element, place };
  };

  beforeEach(() => {
    document.body.replaceChildren();
    elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
    picker = new ElementPicker();
    picker.activate();
  });

  afterEach(() => {
    picker.deactivate();
    elementFromPoint.mockRestore();
    document.body.replaceChildren();
    document.body.removeAttribute('style');
  });

  it('is on the element where the window shows it, whatever the window has scrolled', () => {
    const { element } = at(30, 200, 'send');
    elementFromPoint.mockReturnValue(element);
    const scrolled = vi.spyOn(window, 'scrollX', 'get').mockReturnValue(70);
    const scrolledDown = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(1000);

    userMoves({ x: 40, y: 210 });

    expect(box()).toEqual(['30px', '200px', '120px', '40px']);
    scrolled.mockRestore();
    scrolledDown.mockRestore();
  });

  it('follows its element at once as a container scrolls under a still pointer, then glides again on a move', () => {
    const { element, place } = at(30, 200, 'send');
    const other = at(30, 300, 'stop').element;
    const container = document.body.appendChild(document.createElement('div'));
    elementFromPoint.mockReturnValue(element);
    userMoves({ x: 40, y: 210 });

    place.top = 185;
    container.dispatchEvent(trusted(new Event('scroll')));

    expect(elementFromPoint).toHaveBeenLastCalledWith(40, 210);
    expect(box()).toEqual(['30px', '185px', '120px', '40px']);
    expect(highlight()?.transition).toBe('none');

    elementFromPoint.mockReturnValue(other);
    userMoves({ x: 40, y: 310 });
    expect(highlight()?.transition).toContain('0.1s');
  });

  it('takes what comes under a still pointer: the highlight, its color and the click are for that element', () => {
    const { element } = at(30, 200, 'send');
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    password.getBoundingClientRect = () => new DOMRect(10, 205, 200, 30);
    elementFromPoint.mockReturnValue(element);
    userMoves({ x: 40, y: 210 });
    const allowed = highlight()?.borderColor;

    elementFromPoint.mockReturnValue(password);
    document.dispatchEvent(trusted(new Event('scroll')));

    expect(box()).toEqual(['10px', '205px', '200px', '30px']);
    expect(highlight()?.borderColor).not.toBe(allowed);
    userClicks(password);
    expect(vi.mocked(chrome.runtime.sendMessage)).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ELEMENT_SELECTED' }));
  });

  /** A click of the user's mouse, which the browser trusts and counts; a key's has no count */
  const clickOf = (from: 'mouse' | 'key' | 'script') => {
    const click = new MouseEvent('click', { detail: from === 'key' ? 0 : 1, bubbles: true, cancelable: true });
    return from === 'script' ? click : trusted(click);
  };
  /** A button of the pointer pressed on the page, which the browser says before the click, when there is one */
  const press = ({ pointerType = 'mouse', button = 0, from = 'user' } = {}) => {
    const down = new PointerEvent('pointerdown', { pointerType, button, bubbles: true, cancelable: true });
    document.body.dispatchEvent(from === 'user' ? trusted(down) : down);
  };
  /** The pointer on Send, highlighted, then Stop drawn in front of it: no event tells the picker */
  const stopComesOverSend = () => {
    const send = at(30, 200, 'send').element;
    const stop = at(30, 190, 'stop').element;
    elementFromPoint.mockReturnValue(send);
    userMoves({ x: 40, y: 210 });
    elementFromPoint.mockReturnValue(stop);
    return { send, stop };
  };
  const STOP_BOX = ['30px', '190px', '120px', '40px'];

  it('a mouse click on another element than the highlighted one picks nothing, and moves the highlight there; the next one picks it', () => {
    const { stop } = stopComesOverSend();

    press();
    expect(box()).toEqual(STOP_BOX);
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual([]);
    expect(box()).toEqual(STOP_BOX);
    press();
    stop.dispatchEvent(clickOf('mouse'));
    expect(picks()).toEqual(['#stop']);
  });

  it('a click after a change the page made as the mouse was pressed picks the highlighted element', () => {
    const send = at(30, 200, 'send').element;
    const backdrop = at(0, 0, 'backdrop').element;
    elementFromPoint.mockReturnValue(send);
    userMoves({ x: 40, y: 210 });
    // The page's own handler, which hears the press after the picker's
    document.body.addEventListener('pointerdown', () => { elementFromPoint.mockReturnValue(backdrop); }, { once: true });

    press();
    backdrop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#send']);
  });

  // Its handler came first when the picker listened on the document too, where the page's was already
  it("a click after a change the page's own handler makes on the document, before the page's elements hear the press, picks the highlighted element", () => {
    picker.deactivate();
    const send = at(30, 200, 'send').element;
    const backdrop = at(0, 0, 'backdrop').element;
    elementFromPoint.mockReturnValue(send);
    const cover = () => { elementFromPoint.mockReturnValue(backdrop); };
    document.addEventListener('pointerdown', cover, { capture: true, once: true });
    picker.activate();
    userMoves({ x: 40, y: 210 });

    press();
    backdrop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#send']);
  });

  // A hand moves the mouse a little between the press and the release of a click (My-Prompt-Manager-34hd)
  describe('the mouse moves while it is pressed', () => {
    /** Send on the left with Stop on its right, the pointer on Send; `covered` puts a backdrop over both */
    const sendBesideStop = () => {
      const send = at(30, 200, 'send').element;
      const stop = at(150, 200, 'stop').element;
      const backdrop = at(0, 0, 'backdrop').element;
      const beneath = (x: number) => (x < 150 ? send : stop);
      elementFromPoint.mockImplementation(beneath);
      userMoves({ x: 40, y: 210 });
      return { send, stop, backdrop, covered: () => { elementFromPoint.mockReturnValue(backdrop); } };
    };
    const SEND_BOX = ['30px', '200px', '120px', '40px'];

    it.each([['by a pixel', 41, 210], ['to its last pixel', 149, 239]])('%s, on the element pressed, which the page has covered since: the click picks that element', (_name, x, y) => {
      const { backdrop, covered } = sendBesideStop();

      press();
      covered();
      userMoves({ x, y, held: true });
      expect(box()).toEqual(SEND_BOX);
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    it('off the element pressed and back on it: the click picks that element', () => {
      const { backdrop, covered } = sendBesideStop();

      press();
      covered();
      userMoves({ x: 150, y: 210, held: true });
      expect(box()).toEqual(['0px', '0px', '120px', '40px']);
      userMoves({ x: 41, y: 210, held: true });
      expect(box()).toEqual(SEND_BOX);
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    // As before My-Prompt-Manager-34hd, each
    it('a press released on another element picks the one it is released on', () => {
      sendBesideStop();

      press();
      userMoves({ x: 160, y: 210, held: true });
      expect(box()).toEqual(['150px', '200px', '120px', '40px']);
      document.body.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#stop']);
    });

    it('onto an element inside the one pressed, on a page that changes nothing: the click picks what it is on', () => {
      const { send } = sendBesideStop();
      const icon = send.appendChild(Object.assign(document.createElement('i'), { id: 'icon' }));
      elementFromPoint.mockImplementation((x) => (x > 40 ? icon : send));

      press();
      userMoves({ x: 41, y: 210, held: true });
      icon.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#icon']);
    });

    /** The page gives an element another size */
    const resized = (id: string, { width, height }: { width: number; height: number }) => {
      const element = document.getElementById(id);
      if (element) { element.getBoundingClientRect = () => new DOMRect(30, 200, width, height); }
    };
    const FOLLOWED: Array<[name: string, pointer: { pointerType?: string }, move: () => void]> = [
      ['a drag off the element by its left, into what the page opened, takes what it is on', {}, () => { userMoves({ x: 29, y: 210, held: true }); }],
      ['a drag off it by its right', {}, () => { userMoves({ x: 150, y: 210, held: true }); }],
      ['a drag off it by its top', {}, () => { userMoves({ x: 40, y: 199, held: true }); }],
      ['a drag off it by its bottom', {}, () => { userMoves({ x: 40, y: 240, held: true }); }],
      ['a pen takes what the page puts under it', { pointerType: 'pen' }, () => { userMoves({ x: 41, y: 210, held: true }); }],
      ['a finger takes what is under it', { pointerType: 'touch' }, () => { userMoves({ x: 41, y: 210 }); }],
      ['a mouse released since, with no click, takes what it moves onto', {}, () => { userMoves({ x: 41, y: 210 }); }],
      ['a picker started again since takes what the mouse, still pressed, is on', {}, () => {
        picker.deactivate();
        picker.activate();
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that hides the element gives what the user then sees', {}, () => {
        document.getElementById('send')?.style.setProperty('visibility', 'hidden');
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that displays the element no more, too', {}, () => {
        document.getElementById('send')?.style.setProperty('display', 'none');
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that makes it transparent, too', {}, () => {
        document.getElementById('send')?.style.setProperty('opacity', '0');
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that makes what holds it transparent, too', {}, () => {
        document.body.style.setProperty('opacity', '0');
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that leaves it no height, too', {}, () => {
        resized('send', { width: 120, height: 0 });
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that leaves it no width, too', {}, () => {
        resized('send', { width: 0, height: 40 });
        userMoves({ x: 41, y: 210, held: true });
      }],
      ['a page that removes it gives what the user then sees', {}, () => {
        document.getElementById('send')?.remove();
        userMoves({ x: 41, y: 210, held: true });
      }]
    ];
    it.each(FOLLOWED)('%s', (_name, pointer, move) => {
      const { backdrop, covered } = sendBesideStop();

      press(pointer);
      covered();
      move();
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#backdrop']);
    });

    // A transparent file field over a button of the page's own, a box with no height whose text shows out of it:
    // the page has not hidden them since the press
    it.each<[string, (send: HTMLElement) => void]>([
      ['transparent', (send) => { send.style.opacity = '0'; }],
      ['with no height', () => { resized('send', { width: 120, height: 0 }); }]
    ])('an element %s before the press is still the one pressed, once the page covers it', (_name, change) => {
      const { send, backdrop, covered } = sendBesideStop();
      change(send);

      press();
      covered();
      userMoves({ x: 40, y: 210, held: true });
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    it('but not once the page has removed it', () => {
      const { send, backdrop, covered } = sendBesideStop();
      send.style.opacity = '0';

      press();
      covered();
      send.remove();
      userMoves({ x: 40, y: 210, held: true });
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#backdrop']);
    });

    // A list that opens and scrolls to its option, a reply that scrolls the chat meanwhile
    it.each([['still', 40], ['moved by a pixel', 41]])('the page scrolls, or says so, under the pressed mouse, %s: the click picks the element pressed', (_name, x) => {
      const { backdrop, covered } = sendBesideStop();

      press();
      covered();
      document.dispatchEvent(trusted(new Event('scroll')));
      expect(box()).toEqual(SEND_BOX);
      document.dispatchEvent(new Event('scroll'));
      if (x > 40) { userMoves({ x, y: 210, held: true }); }
      document.dispatchEvent(trusted(new Event('scroll')));
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    // A pen's own moves take what it is on, as before (above): a scroll is not one
    it('the page scrolls under a pen pressed and still: the click picks the element pressed', () => {
      const { backdrop, covered } = sendBesideStop();

      press({ pointerType: 'pen' });
      covered();
      document.dispatchEvent(trusted(new Event('scroll')));
      expect(box()).toEqual(SEND_BOX);
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    it('the page scrolls under a mouse pressed on a text wider than its element: the click picks that element', () => {
      const { backdrop, covered } = sendBesideStop();
      elementFromPoint.mockReturnValue(document.getElementById('send'));
      userMoves({ x: 155, y: 210 });

      press();
      covered();
      document.dispatchEvent(trusted(new Event('scroll')));
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    const RELEASED: Array<[name: string, first: () => void]> = [
      ['a press released with no click', () => { press(); document.body.dispatchEvent(trusted(new PointerEvent('pointerup', { bubbles: true }))); }],
      ['a press that a drag ends', () => { press(); document.body.dispatchEvent(trusted(new PointerEvent('pointercancel', { bubbles: true }))); }],
      // The menu it opens can keep its release from the page
      ['a right button, its release not heard', () => { press({ button: 2 }); }]
    ];
    it.each(RELEASED)('%s: what then scrolls under the still mouse is highlighted, and picked', (_name, first) => {
      const { backdrop, covered } = sendBesideStop();

      first();
      covered();
      document.dispatchEvent(trusted(new Event('scroll')));
      expect(box()).toEqual(['0px', '0px', '120px', '40px']);
      press();
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#backdrop']);
    });

    it("the page's script releases nothing: the click picks the element pressed", () => {
      const { backdrop, covered } = sendBesideStop();

      press();
      covered();
      for (const type of ['pointerup', 'pointercancel']) { document.body.dispatchEvent(new PointerEvent(type, { bubbles: true })); }
      userMoves({ x: 41, y: 210, held: true });
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    it('takes the new node of an element the page draws again as it is pressed', () => {
      const { send } = sendBesideStop();

      press();
      send.remove();
      elementFromPoint.mockReturnValue(at(30, 200, 'send').element);
      userMoves({ x: 41, y: 210, held: true });
      document.body.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual(['#send']);
    });

    it('a second press, the mouse still, is on what the page has put there: it moves the highlight, and picks nothing', () => {
      const { backdrop, covered } = sendBesideStop();

      press();
      covered();
      press();
      expect(box()).toEqual(['0px', '0px', '120px', '40px']);
      backdrop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual([]);
    });

    it('a press on another element than the highlighted one still picks nothing', () => {
      const { stop } = stopComesOverSend();

      press();
      userMoves({ x: 41, y: 210, held: true });
      stop.dispatchEvent(clickOf('mouse'));

      expect(picks()).toEqual([]);
    });
  });

  it.each([
    ['a press with no click, dragged off the page say', {}],
    ['a right button, which makes no click', { button: 2 }]
  ])('%s moves the highlight, and the next click picks what it is on', (_name, first) => {
    const { stop } = stopComesOverSend();

    press(first);
    expect(box()).toEqual(STOP_BOX);
    press();
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#stop']);
  });

  it('a tap picks the element it moves the pointer to: neither a press with no click before it, nor what is where the mouse was, counts', () => {
    const { send, stop } = stopComesOverSend();
    press({ button: 2 });

    // The browser moves the pointer to the finger after its press, before the click
    elementFromPoint.mockReturnValue(send);
    press({ pointerType: 'touch' });
    elementFromPoint.mockReturnValue(stop);
    userMoves({ x: 100, y: 210 });
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#stop']);
  });

  it('a click whose press came before the picker picks the highlighted element, whatever the picker before it heard', () => {
    const earlier = stopComesOverSend();
    press();
    picker.deactivate();
    earlier.send.remove();
    earlier.stop.remove();
    picker.activate();
    const { send } = stopComesOverSend();

    send.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#send']);
  });

  it("a press the page's script makes says nothing of the user's click", () => {
    const { send } = stopComesOverSend();

    press({ from: 'script' });
    send.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#send']);
  });

  it('a button the page drew again on the same place is the one highlighted: the first click picks it', () => {
    const { send, stop } = stopComesOverSend();
    send.remove();
    stop.getBoundingClientRect = () => new DOMRect(30, 200, 120, 40);

    press();
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#stop']);
  });

  it('a click whose press the picker did not hear picks the highlighted element, though the press before was on another', () => {
    const { stop } = stopComesOverSend();
    press();
    stop.dispatchEvent(clickOf('mouse'));
    expect(picks()).toEqual([]);

    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual(['#stop']);
  });

  it('another button on the very place of the highlighted one, which is still on the page: the click picks nothing', () => {
    const { stop } = stopComesOverSend();
    stop.getBoundingClientRect = () => new DOMRect(30, 200, 120, 40);

    press();
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual([]);
  });

  it.each([
    ['gone, another drawn beside its place', 'button', [30, 190, 120, 40]],
    ['gone, an element of another kind on its place', 'a', [30, 200, 120, 40]]
  ] as const)('the highlighted element %s: the click picks nothing', (_name, tag, [left, top, width, height]) => {
    const { send } = stopComesOverSend();
    send.remove();
    const beneath = document.body.appendChild(document.createElement(tag));
    beneath.getBoundingClientRect = () => new DOMRect(left, top, width, height);
    elementFromPoint.mockReturnValue(beneath);

    press();
    beneath.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual([]);
  });

  it.each(['key', 'script'] as const)("a click made by a %s while the mouse is pressed leaves the user's own click as it is", (from) => {
    const { stop } = stopComesOverSend();

    press();
    stop.dispatchEvent(clickOf(from));
    stop.dispatchEvent(clickOf('mouse'));

    expect(picks()).toEqual([]);
    press();
    stop.dispatchEvent(clickOf('mouse'));
    expect(picks()).toEqual(['#stop']);
  });

  it.each([
    ['zooms or scales its body', new DOMRect(10, -100, 125, 125), ['16px', '240px', '96px', '32px']],
    ['scales its body sideways only', new DOMRect(10, -100, 125, 100), ['16px', '300px', '96px', '40px']],
  ])("is sized and placed in the overlay's own pixels, where the page %s", (_page, inTheWindow, expected) => {
    const { element } = at(30, 200, 'send');
    elementFromPoint.mockReturnValue(element);
    const overlay = document.getElementById('mpm-element-picker-overlay');
    if (!overlay) { throw new Error('no overlay'); }
    overlay.getBoundingClientRect = () => inTheWindow;
    Object.defineProperties(overlay, { offsetWidth: { value: 100 }, offsetHeight: { value: 100 } });

    userMoves({ x: 40, y: 210 });

    expect(box()).toEqual(expected);
  });

  it("has nothing of the page's CSS for its divs cut it to its overlay, smaller than the window", () => {
    const kept = (id: string, properties: string[]) => {
      const style = document.getElementById(id)?.style;
      return Object.fromEntries(properties.map((property) => [property, `${style?.getPropertyValue(property) ?? ''} ${style?.getPropertyPriority(property) ?? ''}`]));
    };

    expect(kept('mpm-element-picker-overlay', ['width', 'height', 'max-width', 'max-height', 'overflow', 'contain', 'content-visibility', 'clip-path', 'clip', 'mask'])).toEqual({
      width: '100px important',
      height: '100px important',
      'max-width': 'none important',
      'max-height': 'none important',
      overflow: 'visible important',
      contain: 'none important',
      'content-visibility': 'visible important',
      'clip-path': 'none important',
      clip: 'auto important',
      mask: 'none important',
    });
    expect(kept('mpm-element-highlight', ['max-width', 'max-height'])).toEqual({ 'max-width': 'none important', 'max-height': 'none important' });
  });

  it("a scroll event of the page's script changes no element", () => {
    const { stop } = stopComesOverSend();
    const shown = document.getElementById('mpm-element-info')?.textContent;

    document.dispatchEvent(new Event('scroll'));

    expect(box()).toEqual(['30px', '200px', '120px', '40px']);
    expect(document.getElementById('mpm-element-info')?.textContent).toBe(shown);
    document.dispatchEvent(trusted(new Event('scroll')));
    stop.dispatchEvent(clickOf('mouse'));
    expect(picks()).toEqual(['#stop']);
  });

  it('reads nothing on a scroll before the pointer has moved, nor once the pick has ended', () => {
    document.dispatchEvent(trusted(new Event('scroll')));
    expect(elementFromPoint).not.toHaveBeenCalled();

    userMoves({ x: 40, y: 210 });
    const removed = vi.spyOn(document, 'removeEventListener');
    const removedFromWindow = vi.spyOn(window, 'removeEventListener');
    picker.deactivate();
    elementFromPoint.mockClear();
    document.dispatchEvent(trusted(new Event('scroll')));
    expect(elementFromPoint).not.toHaveBeenCalled();
    expect(removed.mock.calls.map(([type]) => type)).toContain('scroll');
    expect(removedFromWindow.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['pointerdown', 'pointerup', 'pointercancel']));
    removed.mockRestore();
    removedFromWindow.mockRestore();
  });
});

// The page's script, or a key on the control that has the focus, completed a pick of whatever the pointer was
// on, and a script's own mousemove chose that element
describe("ElementPicker: only the user's own pointer picks (My-Prompt-Manager-2hxy)", () => {
  const address = window.location.href;
  let picker: ElementPicker;
  let composer: HTMLElement;
  let other: HTMLElement;
  let elementFromPoint: MockInstance<typeof document.elementFromPoint>;
  const info = () => document.getElementById('mpm-element-info')?.textContent;
  const log = () => sessionStorage.getItem('element-picker-audit');

  beforeEach(() => {
    sessionStorage.removeItem('element-picker-audit');
    composer = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'composer' }));
    other = document.body.appendChild(Object.assign(document.createElement('button'), { id: 'other' }));
    // The composer is on the left, the other button on the right
    elementFromPoint = vi.spyOn(document, 'elementFromPoint').mockImplementation((x) => (x < 100 ? composer : other));
    picker = new ElementPicker();
    picker.activate();
  });

  afterEach(() => {
    picker.deactivate();
    elementFromPoint.mockRestore();
    document.body.replaceChildren();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(address);
  });

  const NOT_THE_POINTERS = [
    ["the page's script, by click()", () => { other.click(); }],
    ["the page's script, on the element highlighted, with a place and a count", () => { composer.dispatchEvent(new MouseEvent('click', { clientX: 1, clientY: 1, detail: 1, bubbles: true })); }],
    // As Chrome makes it: trusted, with no count, on the control that has the focus
    ['a key', () => { other.dispatchEvent(trusted(new PointerEvent('click', { detail: 0, bubbles: true, cancelable: true }))); }],
    // Chrome's own click, on the control of a label the script clicks: the count alone tells the first, the
    // trust alone the second
    ["the page's script, by a label, up to Chrome 147: trusted, with no count", () => { other.dispatchEvent(trusted(new PointerEvent('click', { detail: 0, bubbles: true, cancelable: true }))); }],
    ["the page's script, by a label, from Chrome 148: not trusted, with the count it gave", () => { other.dispatchEvent(new PointerEvent('click', { detail: 1, bubbles: true, cancelable: true })); }]
  ] as const;

  it.each(NOT_THE_POINTERS)("a click made by %s picks nothing and leaves no entry in the log; the user's own then picks", (_name, click) => {
    userMoves();
    const shown = info();

    click();

    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    expect(log()).toBeNull();
    expect(info()).toBe(shown);

    userClicks(composer);
    expect(picks()).toEqual(['#composer']);
  });

  it.each(NOT_THE_POINTERS)('a click made by %s on what the picker refuses, or on a sensitive site, says and logs nothing', (_name, click) => {
    composer.className = 'sensitive';
    userMoves();
    click();
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://www.example.gov/');
    click();

    expect(document.getElementById('mpm-security-warning')).toBeNull();
    expect(log()).toBeNull();
    expect(document.getElementById('mpm-element-picker-overlay')).not.toBeNull();
  });

  // It never reached the page while the picker was on: Enter on Send would send the draft
  it('keeps from the page the click a key makes', () => {
    const reached = vi.fn();
    other.addEventListener('click', reached);
    const click = trusted(new PointerEvent('click', { detail: 0, bubbles: true, cancelable: true }));

    other.dispatchEvent(click);

    expect(click.defaultPrevented).toBe(true);
    expect(reached).not.toHaveBeenCalled();
  });

  it("a mousemove the page's script makes does not change the element, before a click or as the answer to its press", () => {
    const moveOfTheScript = () => { other.dispatchEvent(new MouseEvent('mousemove', { clientX: 200, clientY: 1, bubbles: true })); };
    moveOfTheScript();
    userClicks(other);
    expect(picks(), 'no pointer on the page yet').toEqual([]);

    userMoves();
    const shown = info();
    moveOfTheScript();
    expect(info()).toBe(shown);
    document.body.addEventListener('pointerdown', moveOfTheScript, { once: true });
    composer.dispatchEvent(trusted(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true })));
    userClicks(composer);

    expect(picks()).toEqual(['#composer']);
  });

  // What Chrome sends as a screen reader, or voice control, activates an element (simulated_event_util.cc):
  // a trusted press and click of a mouse, with a count
  it("an assistive tool's click picks the element highlighted, as the user's own", () => {
    userMoves();

    composer.dispatchEvent(trusted(new PointerEvent('pointerdown', { pointerType: 'mouse', pointerId: 1, bubbles: true })));
    composer.dispatchEvent(trusted(new PointerEvent('click', { pointerType: 'mouse', pointerId: 1, detail: 1, bubbles: true, cancelable: true })));

    expect(picks()).toEqual(['#composer']);
  });
});
