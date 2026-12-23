/**
 * The real side panel of Chrome, beside the tabs of a window: opened by chrome.sidePanel.open() in a user
 * gesture, closed as its close button does. Playwright gives it no Page, so a spec drives it over the
 * DevTools protocol: it presses its buttons by their name, and reads what it shows.
 *
 * Most specs open src/sidepanel.html in a tab, which they can drive as any page. This one is for what a
 * tab cannot show: the page the user looks at stays the active one, and the panel closes with no event a
 * message can be sent on (My-Prompt-Manager-r8cr).
 */
import { expect, type Page } from '@playwright/test';

export interface RealSidePanel {
  /** Presses the button whose name (its aria-label, or its text) starts so, once it is there and not disabled */
  press: (name: string) => Promise<void>;
  /** Waits for a button whose name starts so */
  shows: (name: string) => Promise<void>;
  /** The text it shows */
  text: () => Promise<string>;
  /** Closes it, and waits until its page is gone */
  close: () => Promise<void>;
}

/** Opens the side panel in the window of `opener`, a page of the extension, which the panel is driven through */
export const openRealSidePanel = async (opener: Page): Promise<RealSidePanel> => {
  const cdp = await opener.context().newCDPSession(opener);
  const panelUrl = new URL('/src/sidepanel.html', opener.url()).href;
  const panels = async () => (await cdp.send('Target.getTargets')).targetInfos.filter(({ url }) => url === panelUrl);
  const gesture = async (expression: string) => {
    const { exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, userGesture: true, awaitPromise: true });
    expect(exceptionDetails, expression).toBeUndefined();
  };
  const inThisWindow = (act: 'open' | 'close') => `chrome.windows.getCurrent().then(({ id }) => chrome.sidePanel.${act}({ windowId: id }))`;

  await gesture(inThisWindow('open'));
  await expect.poll(async () => (await panels()).length, { message: 'the side panel opened' }).toBe(1);
  const [panel] = await panels();
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: panel.targetId, flatten: false });

  const answers = new Map<number, (value: unknown) => void>();
  cdp.on('Target.receivedMessageFromTarget', (event) => {
    const { id, result } = JSON.parse(event.message) as { id?: number; result?: { result?: { value?: unknown } } };
    if (event.sessionId === sessionId && id !== undefined) {
      answers.get(id)?.(result?.result?.value);
    }
  });
  /** The value of an expression in the panel's page, evaluated as in a user gesture: a press can ask Chrome for a permission */
  const evaluate = async (expression: string): Promise<unknown> => {
    const id = answers.size + 1;
    const answer = new Promise<unknown>((resolve) => { answers.set(id, resolve); });
    await cdp.send('Target.sendMessageToTarget', {
      sessionId,
      message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true, userGesture: true } }),
    });
    return answer;
  };
  /** Whether a button whose name starts so is there; pressed too, once it is not disabled */
  const button = (name: string, { pressed }: { pressed: boolean }) => evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((candidate) => (candidate.getAttribute('aria-label') ?? candidate.textContent).trim().startsWith(${JSON.stringify(name)}));
    if (!button) { return false; }
    if (!${String(pressed)}) { return true; }
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') { return false; }
    button.click();
    return true;
  })()`);

  return {
    press: async (name) => { await expect.poll(() => button(name, { pressed: true }), { message: `${name}, pressed in the side panel` }).toBe(true); },
    shows: async (name) => { await expect.poll(() => button(name, { pressed: false }), { message: `${name}, in the side panel` }).toBe(true); },
    text: async () => String(await evaluate('document.body.innerText')),
    close: async () => {
      await gesture(inThisWindow('close'));
      await expect.poll(async () => (await panels()).length, { message: 'the side panel closed' }).toBe(0);
      await cdp.detach();
    },
  };
};
