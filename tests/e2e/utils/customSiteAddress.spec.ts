/**
 * E2E: `fillAddress` of tests/e2e/utils/customSiteAddress.ts (My-Prompt-Manager-497j). With the form's
 * autofill of the Website URL field made to land in the middle of the fill (`autofillTheAddressMidFill`),
 * a plain `fill()` leaves the extension page's own address before the one typed, and `fillAddress`
 * leaves the address typed alone. Each test fills once the page's active-tab read has answered
 * (`activeTabReadHeld`): a fill before it is not raced (My-Prompt-Manager-pyvt).
 */
import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { activeTabReadHeld, autofillTheAddressMidFill, fillAddress } from './customSiteAddress';
import { seedLibrary } from './storage';

const ADDRESS = 'chat.example.com';

/**
 * Settings > AI sites > Add a custom site > Manual Configuration, in the popup opened as a tab, once the
 * active-tab read the race needs has answered
 */
const openTheAddressField = async (page: Page, extensionId: string): Promise<Locator> => {
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await page.getByTestId('tab-settings').click();
  const section = page.getByRole('region', { name: 'AI sites' });
  await section.getByRole('button', { name: /Add a custom site/ }).click();
  await section.getByRole('button', { name: /Manual Configuration/ }).click();
  await activeTabReadHeld(page);
  return section.getByLabel('Website URL *');
};

test.describe('The Website URL field, its autofill landing in the middle of a fill', () => {
  test.beforeEach(async ({ page, storage }) => {
    await seedLibrary(storage);
    await autofillTheAddressMidFill(page);
  });

  test('a plain fill() leaves the extension page\'s own address before the one typed', async ({ page, extensionId }) => {
    const field = await openTheAddressField(page, extensionId);
    await field.fill(ADDRESS);
    await expect(field).toHaveValue(`chrome-extension://${extensionId}/src/popup.html${ADDRESS}`);
  });

  test('fillAddress leaves the address typed alone', async ({ page, extensionId }) => {
    const field = await openTheAddressField(page, extensionId);
    await fillAddress(field, ADDRESS);
    await expect(field).toHaveValue(ADDRESS);
  });
});
