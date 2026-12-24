/**
 * A Custom site whose element was picked on another site's page, imported and exported from Settings
 * (My-Prompt-Manager-xecc). Up to 2.0.1 a fingerprint kept the address of the page of the pick, path and
 * query included, and Add Site did not compare its host with the site's (My-Prompt-Manager-79c8), so a
 * configuration code could bring, and an export give away, the address of a page of another site.
 *
 * From Settings to storage and to the clipboard, over the test storage.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { ThemeProvider } from '../../contexts/ThemeContext';
import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { type CustomSite, DEFAULT_SETTINGS, type ElementFingerprint } from '../../types';
import SettingsView from '../SettingsView';

const ADDRESS_ELSEWHERE = 'https://chat.example.com/c/42?draft=1';

/** The fingerprint 2.0.1 stored for a textarea picked on ADDRESS_ELSEWHERE, its keys in the order a code's checksum reads them */
const PICKED_ELSEWHERE: ElementFingerprint = {
  primary: { id: 'prompt-input' },
  secondary: { tagName: 'textarea' },
  content: {},
  context: { parentTagName: 'form', siblingIndex: 0, siblingCount: 1, depth: 4 },
  attributes: {},
  meta: { generatedAt: 1_760_000_000_000, url: ADDRESS_ELSEWHERE, confidence: 'high' }
};

const expectNothingOfTheOtherSite = (text: string) => {
  for (const value of [ADDRESS_ELSEWHERE, 'chat.example.com', '/c/42', 'draft=1']) {
    expect(text, `holds "${value}"`).not.toContain(value);
  }
};

const openSettingsWith = async (customSites: CustomSite[]) => {
  await chrome.storage.local.set({
    [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites, debugMode: false },
    settings: DEFAULT_SETTINGS
  });
  render(
    <ThemeProvider>
      <SettingsView showToast={vi.fn()} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
    </ThemeProvider>
  );
  await screen.findByRole('button', { name: /Add a custom site/ });
};

describe("SettingsView: a custom site whose element was picked on another site's page (My-Prompt-Manager-xecc)", () => {
  beforeEach(() => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
  });

  it('imported from a code of an earlier Release: what is stored holds no address of the other site, and the rest of the pick', async () => {
    const payload = { v: '1.0', h: 'www.example.org', n: 'Example', p: { fp: PICKED_ELSEWHERE, pl: 'before' } };
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
    const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);

    await openSettingsWith([]);
    await userEvent.click(screen.getByRole('button', { name: /Add a custom site/ }));
    await userEvent.click(screen.getByRole('button', { name: /Import Configuration/ }));
    await userEvent.click(screen.getByLabelText('Encoded configuration string'));
    await userEvent.paste(compressToEncodedURIComponent(JSON.stringify({ ...payload, c: checksum })));
    await userEvent.click(screen.getByRole('button', { name: 'Preview Configuration' }));
    const preview = await screen.findByRole('dialog', { name: 'Review Configuration' });
    await userEvent.click(within(preview).getByRole('button', { name: 'Import Configuration' }));
    await screen.findByRole('switch', { name: 'Example' });

    const stored = JSON.stringify(await chrome.storage.local.get(SITE_SETTINGS_KEY));
    expect(stored).toContain('"hostname":"www.example.org"');
    expect(stored).toContain('"id":"prompt-input"');
    expectNothingOfTheOtherSite(stored);
  });

  it('stored by an earlier Release, then exported: the code holds no address of the other site, and the rest of the pick', async () => {
    await openSettingsWith([{
      hostname: 'www.example.org',
      displayName: 'Example',
      enabled: true,
      dateAdded: 1,
      positioning: { mode: 'custom', placement: 'before', fingerprint: PICKED_ELSEWHERE }
    }]);
    const user = userEvent.setup();
    // After setup, which puts its own clipboard on navigator
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(await screen.findByRole('button', { name: 'More actions for Example' }));
    await user.click(screen.getByRole('menuitem', { name: 'Export configuration' }));
    await waitFor(() => { expect(writeText).toHaveBeenCalledTimes(1); });

    const exported = decompressFromEncodedURIComponent(writeText.mock.calls[0][0]);
    expect(exported).toContain('"h":"www.example.org"');
    expect(exported).toContain('"id":"prompt-input"');
    expectNothingOfTheOtherSite(exported);
  });
});
