/**
 * Unit tests for HostGrant: the content script's side of the grant of a host to grant (copilot.com,
 * copilot.cloud.microsoft), tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b, and of a Custom
 * site (My-Prompt-Manager-1k9a). The service worker's side is in
 * src/background/__tests__/background.hostGrants.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HostGrant } from '../host-grant';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn()
}));

type Listener = (message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => unknown;

/** The listeners the page has on chrome.runtime.onMessage, added and not removed since the test began */
const pageListeners = (): Listener[] => {
  const removed = vi.mocked(chrome.runtime.onMessage.removeListener).mock.calls.map(([listener]) => listener);
  return vi.mocked(chrome.runtime.onMessage.addListener).mock.calls
    .map(([listener]) => listener as Listener)
    .filter((listener) => !removed.includes(listener as never));
};

/** A message of the service worker, as Chrome gives it to every listener of the page; what each returned */
const tell = (message: unknown): { returned: unknown[]; sendResponse: ReturnType<typeof vi.fn<(response: unknown) => void>> } => {
  const sendResponse = vi.fn<(response: unknown) => void>();
  const returned = pageListeners().map((listener) => listener(message, { id: 'extension' }, sendResponse));
  return { returned, sendResponse };
};

/** The page's own origin, as window.location gives it */
const pageAt = (hostname: string) => ({ hostname, origin: `https://${hostname}` });

/** The service worker's word on `origin`, given to the page of the test */
const tellGrantOf = (origin: string, granted: boolean) => tell({ type: 'HOST_GRANT_CHANGED', origin, granted });

const questions = () => vi.mocked(chrome.runtime.sendMessage).mock.calls.filter(([message]) => (message as { type?: string } | undefined)?.type === 'GET_HOST_GRANT');

/** An answer the test gives when it chooses */
const answerLater = () => {
  let answer: (value: unknown) => void = () => undefined;
  let fail: (reason: unknown) => void = () => undefined;
  vi.mocked(chrome.runtime.sendMessage).mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; fail = reject; }) as never);
  return { answer: (value: unknown) => { answer(value); }, fail: (reason: unknown) => { fail(reason); } };
};

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('HostGrant', () => {
  let grant: HostGrant;
  let onChange: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
    vi.mocked(chrome.runtime.onMessage.removeListener).mockClear();
    vi.mocked(chrome.runtime.sendMessage).mockClear();
    onChange = vi.fn<() => void>();
  });

  afterEach(() => {
    grant.stop();
  });

  describe.each(['claude.ai', 'copilot.microsoft.com', 'm365.cloud.microsoft'])('at %s, a host the manifest lists', (hostname) => {
    it('is granted, listens for nothing and asks nothing', async () => {
      grant = new HostGrant(pageAt(hostname));
      grant.follow(onChange);
      await settle();

      expect(grant.granted).toBe(true);
      expect(chrome.runtime.onMessage.addListener).not.toHaveBeenCalled();
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe.each(['copilot.com', 'copilot.cloud.microsoft', 'custom-site.example', 'localhost'])('at %s, a host the user grants', (hostname) => {
    const { origin } = pageAt(hostname);
    const tellGrant = (granted: boolean) => tellGrantOf(origin, granted);

    beforeEach(() => {
      grant = new HostGrant(pageAt(hostname));
    });

    it('is granted at first: the service worker injects the content script only then', () => {
      expect(grant.granted).toBe(true);
    });

    it('listens for the grant, then asks the service worker whether the host is granted', () => {
      grant.follow(onChange);

      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
      expect(questions()).toEqual([[{ type: 'GET_HOST_GRANT' }]]);
      expect(vi.mocked(chrome.runtime.onMessage.addListener).mock.invocationCallOrder[0])
        .toBeLessThan(vi.mocked(chrome.runtime.sendMessage).mock.invocationCallOrder[0]);
    });

    it('follows each change the service worker tells, once per turn of the grant', async () => {
      grant.follow(onChange);
      await settle();

      tellGrant(false);
      expect(grant.granted).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);

      // The service worker tells after every change of the permissions: the same value may come again
      tellGrant(false);
      expect(onChange).toHaveBeenCalledTimes(1);

      tellGrant(true);
      expect(grant.granted).toBe(true);
      expect(onChange).toHaveBeenCalledTimes(2);

      tellGrant(true);
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it('answers no message and keeps no channel open: the service worker waits for none', () => {
      grant.follow(onChange);

      const { returned, sendResponse } = tellGrant(false);

      expect(returned).toEqual([undefined]);
      expect(sendResponse).not.toHaveBeenCalled();
    });

    it.each([
      ['another type', { type: 'GET_HOST_GRANT', granted: false }],
      ['a grant that is no boolean', { type: 'HOST_GRANT_CHANGED', origin, granted: 'false' }],
      ['a grant of no origin', { type: 'HOST_GRANT_CHANGED', granted: false }],
      ['an action of the element picker', { action: 'testSelector', selector: 'textarea' }],
      ['no object', 'HOST_GRANT_CHANGED'],
      ['null', null]
    ])('ignores a message of %s', (_name, message) => {
      grant.follow(onChange);

      tell(message);

      expect(grant.granted).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    it.each([
      ['another site', 'https://notes.example.com'],
      ['its host over http', `http://${hostname}`],
      ['its host on another port', `${origin}:8443`]
    ])('ignores a revoke of %s, the page its tab showed before, and still takes the answer to its question', async (_name, other) => {
      const later = answerLater();
      grant.follow(onChange);

      tellGrantOf(other, false);
      expect(grant.granted).toBe(true);
      expect(onChange).not.toHaveBeenCalled();

      later.answer({ granted: false });
      await settle();
      expect(grant.granted).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('stops when the answer says the host is not granted: a revoke came before it listened', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({ granted: false } as never);

      grant.follow(onChange);
      await settle();

      expect(grant.granted).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('changes nothing when the answer says the host is granted', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({ granted: true } as never);

      grant.follow(onChange);
      await settle();

      expect(grant.granted).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    it.each([
      ['an error', { error: 'Chrome could not be read' }],
      ['no answer', undefined]
    ])('keeps the grant it has on %s', async (_name, answer) => {
      grant.follow(onChange);
      tellGrant(false);
      onChange.mockClear();
      grant.stop();

      // Asked again on the next start, as after a navigation in the page
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce(answer as never);
      grant.follow(onChange);
      await settle();

      expect(grant.granted).toBe(false);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('keeps the grant it has when the question fails, as when the extension was reloaded', async () => {
      const later = answerLater();
      grant.follow(onChange);

      later.fail(new Error('Extension context invalidated.'));
      await settle();

      expect(grant.granted).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('takes a change told after the question over its answer, which is older', async () => {
      const later = answerLater();
      grant.follow(onChange);

      tellGrant(false);
      later.answer({ granted: true });
      await settle();

      expect(grant.granted).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('takes only the answer to its last question', async () => {
      const first = answerLater();
      grant.follow(onChange);
      grant.stop();
      const second = answerLater();
      grant.follow(onChange);

      second.answer({ granted: false });
      await settle();
      first.answer({ granted: true });
      await settle();

      expect(grant.granted).toBe(false);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it('listens once while it follows', () => {
      grant.follow(onChange);
      grant.follow(onChange);

      expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
      expect(questions()).toHaveLength(1);
    });

    it('once stopped, no message and no answer reach it', async () => {
      const later = answerLater();
      grant.follow(onChange);
      const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0][0];

      grant.stop();
      expect(chrome.runtime.onMessage.removeListener).toHaveBeenCalledWith(listener);
      later.answer({ granted: false });
      await settle();
      tellGrant(false);

      expect(grant.granted).toBe(true);
      expect(onChange).not.toHaveBeenCalled();
    });
  });
});
