/** A pick of the Element picker in jsdom, which reads the escapes of a selector as Chrome does; happy-dom refuses them */
import { vi } from 'vitest';

import { ElementPicker } from '../../content/modules/element-picker';
import type { ElementFingerprint } from '../../types';

/**
 * Calls the picker's listener of this event as for the user's mouse: the picker takes trusted events alone,
 * and jsdom lets nothing make one, so the event is the test's own object
 */
const hears = (listeners: ReadonlyArray<Parameters<typeof document.addEventListener>>, type: 'mousemove' | 'click'): void => {
  const listener = listeners.find(([heard]) => heard === type)?.[1] as EventListener;
  const nothing = () => undefined;
  listener({ type, isTrusted: true, detail: 1, buttons: 0, clientX: 10, clientY: 10, preventDefault: nothing, stopPropagation: nothing, stopImmediatePropagation: nothing } as unknown as MouseEvent);
};

/** The user points at this element and clicks it: what the picker sends of it, or the warning by which it refuses it */
export const pickInJsdom = (element: Element): { selector?: string; fingerprint?: ElementFingerprint; warning?: string } => {
  const picker = new ElementPicker();
  Object.assign(document, { elementFromPoint: () => element });
  const listeners = vi.spyOn(document, 'addEventListener');
  vi.mocked(chrome.runtime.sendMessage).mockClear();
  try {
    picker.activate();
    for (const type of ['mousemove', 'click'] as const) {
      hears(listeners.mock.calls, type);
    }
  } finally {
    listeners.mockRestore();
    picker.deactivate();
    Reflect.deleteProperty(document, 'elementFromPoint');
  }
  const warning = document.getElementById('mpm-security-warning');
  warning?.remove();
  const sent = vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: { selector: string; fingerprint: ElementFingerprint } })
    .find((message) => message.type === 'ELEMENT_SELECTED');
  return { selector: sent?.data?.selector, fingerprint: sent?.data?.fingerprint, warning: warning?.textContent ?? undefined };
};
