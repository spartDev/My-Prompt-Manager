import type { BrowserContext, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { seedLibrary } from '../utils/storage';

const resolveBackgroundWorker = async (context: BrowserContext): Promise<Worker> => {
  const [existingWorker] = context.serviceWorkers();
  if (existingWorker) {
    return existingWorker;
  }

  return context.waitForEvent('serviceworker', {
    predicate: (candidate) => candidate.url().startsWith('chrome-extension://'),
  });
};

test.describe('Element picker integration', () => {
  test('displays selected element after picker flow completes', async ({ context, page, storage, extensionId, extensionErrors }) => {
    // The popup is open in a tab of its own, the active tab Pick Element starts on: the permission it
    // asks for is the popup's chrome-extension:// origin, which Chrome refuses, and the start fails
    // before the message this test patches; the result the service worker sends below still lands
    extensionErrors.allow('Failed to check permission', "Pick Element asks Chrome about the popup's own origin, an invalid permission pattern");
    extensionErrors.allow('Failed to request permission', 'the same refusal, as the request for that origin reports it');
    extensionErrors.allow('Failed to start element picker', 'the start, stopped by that refusal');
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'sidepanel',
      },
      interfaceMode: 'sidepanel',
    });

    const background = await resolveBackgroundWorker(context);

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

    await page.evaluate(() => {
      const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = ((message: unknown, responseCallback?: (response: unknown) => void) => {
        if (message && typeof message === 'object' && (message as { type?: string }).type === 'START_ELEMENT_PICKER') {
          responseCallback?.({ success: true });
          return;
        }

        return originalSendMessage(
          message as Parameters<typeof chrome.runtime.sendMessage>[0],
          responseCallback as Parameters<typeof chrome.runtime.sendMessage>[1]
        );
      }) as typeof chrome.runtime.sendMessage;
    });

    await page.getByRole('button', { name: /Add a custom site/ }).click();
    await page.getByRole('button', { name: /Manual Configuration/i }).click();

    await page.getByLabel('Website URL').fill('https://claude.ai/qa');

    const pickElementButton = page.getByRole('button', { name: 'Pick Element' });
    await pickElementButton.scrollIntoViewIfNeeded();
    await pickElementButton.click();

    await background.evaluate(() => {
      chrome.runtime.sendMessage({
        type: 'ELEMENT_PICKER_RESULT',
        data: {
          selector: 'body',
          elementType: 'BODY',
          hostname: 'claude.ai',
        },
      });
    });

    // After element is picked, the positioning options should appear
    await expect(page.getByLabel('Placement')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Placement' })).toBeVisible();
  });
});
