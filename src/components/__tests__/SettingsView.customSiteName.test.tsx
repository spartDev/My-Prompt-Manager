/**
 * The name and the description of a Custom site hold no Hidden character once the site is added, by hand or
 * from a configuration code (My-Prompt-Manager-w52f, ADR-001 "Custom site names"). Before, both kept them: a
 * code from someone else could show a name reversed (U+202E) or hide text in it, in the preview and in the
 * list of the sites.
 *
 * From Settings to storage, over the test storage: what the user sees and what is stored.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { compressToEncodedURIComponent } from 'lz-string';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { ThemeProvider } from '../../contexts/ThemeContext';
import { parseSiteSettings, SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { type CustomSite, DEFAULT_SETTINGS } from '../../types';
import SettingsView from '../SettingsView';

const REVERSED = '\u202E';
const ZERO_WIDTH_SPACE = '\u200B';

/** A site stored by a Release that kept Hidden characters in a name */
const STORED_WITH_ONE: CustomSite = { hostname: 'old.example.com', displayName: `Old${ZERO_WIDTH_SPACE} site`, enabled: true, dateAdded: 1 };

const storedSites = async (): Promise<CustomSite[]> =>
  parseSiteSettings((await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY]).customSites;

const openSettings = async () => {
  render(
    <ThemeProvider>
      <SettingsView showToast={vi.fn()} toastSettings={{ enabled: true }} onToastSettingsChange={vi.fn()} onStorageRefused={vi.fn()} />
    </ThemeProvider>
  );
  await userEvent.click(await screen.findByRole('button', { name: /Add a custom site/ }));
};

/** A configuration code as Release 2.0.1 writes it, made without the encoder, which cleans what it exports */
const codeOf = async (name: string, description: string): Promise<string> => {
  const payload = { v: '1.0', h: 'chat.example.com', n: name, p: { s: '#composer', pl: 'after', d: description } };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
  const checksum = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 16);
  return compressToEncodedURIComponent(JSON.stringify({ ...payload, c: checksum }));
};

const previewTheCode = async (code: string) => {
  await userEvent.click(screen.getByRole('button', { name: /Import Configuration/ }));
  await userEvent.click(screen.getByLabelText('Encoded configuration string'));
  await userEvent.paste(code);
  await userEvent.click(screen.getByRole('button', { name: 'Preview Configuration' }));
};

const addByHand = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: /Manual Configuration/ }));
  await userEvent.type(screen.getByLabelText('Website URL *'), 'chat.example.com');
  await userEvent.click(screen.getByLabelText('Display Name'));
  await userEvent.paste(name);
  await userEvent.click(screen.getByRole('button', { name: 'Add Site' }));
};

describe('SettingsView: the name of a custom site holds no Hidden character (My-Prompt-Manager-w52f)', () => {
  beforeEach(async () => {
    await chrome.storage.local.set({
      [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [STORED_WITH_ONE], debugMode: false },
      settings: DEFAULT_SETTINGS
    });
    (chrome.tabs.query as unknown as Mock).mockResolvedValue([]);
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
  });

  it('from a configuration code: the preview shows, and storage holds, the name and the description without U+202E and U+200B', async () => {
    await openSettings();
    await previewTheCode(await codeOf(`${REVERSED}Chat${ZERO_WIDTH_SPACE} site`, `By the ${REVERSED}composer${ZERO_WIDTH_SPACE}`));

    const preview = await screen.findByRole('dialog', { name: 'Review Configuration' });
    expect(within(preview).getByText('Display Name').nextElementSibling?.textContent).toBe('Chat site');
    expect(within(preview).getByText('Description').nextElementSibling?.textContent).toBe('By the composer');

    await userEvent.click(within(preview).getByRole('button', { name: 'Import Configuration' }));

    expect(await screen.findByRole('switch', { name: 'Chat site' })).toBeInTheDocument();
    const imported = (await storedSites()).find(({ hostname }) => hostname === 'chat.example.com');
    expect(imported?.displayName).toBe('Chat site');
    expect(imported?.positioning?.description).toBe('By the composer');
  });

  // Release 2.0.1 cut a name at 80 code units and a description at 160, through an emoji too, so its code can
  // carry the first half of one alone. Chrome stores that half as U+FFFD, and the preview shows what is stored
  it('from a configuration code whose name and description were cut inside an emoji: the half left alone is U+FFFD, as Admission writes it', async () => {
    const half = '\u{1F600}'.slice(0, 1);
    await openSettings();
    await previewTheCode(await codeOf(`${'x'.repeat(79)}${half}`, `${'y'.repeat(159)}${half}`));

    const preview = await screen.findByRole('dialog', { name: 'Review Configuration' });
    expect(within(preview).getByText('Display Name').nextElementSibling?.textContent).toBe(`${'x'.repeat(79)}\uFFFD`);
    expect(within(preview).getByText('Description').nextElementSibling?.textContent).toBe(`${'y'.repeat(159)}\uFFFD`);

    await userEvent.click(within(preview).getByRole('button', { name: 'Import Configuration' }));

    expect(await screen.findByRole('switch', { name: `${'x'.repeat(79)}\uFFFD` })).toBeInTheDocument();
    const imported = (await storedSites()).find(({ hostname }) => hostname === 'chat.example.com');
    expect(imported?.displayName).toBe(`${'x'.repeat(79)}\uFFFD`);
    expect(imported?.positioning?.description).toBe(`${'y'.repeat(159)}\uFFFD`);
  });

  it('from a configuration code whose name holds nothing else: the code is refused, as one with no name', async () => {
    await openSettings();
    await previewTheCode(await codeOf(`${REVERSED}${ZERO_WIDTH_SPACE} `, 'By the composer'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Display name is required');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('by hand: the list shows, and storage holds, the name without them; a site already stored keeps its own', async () => {
    await openSettings();
    await addByHand(` ${REVERSED}Chat${ZERO_WIDTH_SPACE} site `);

    expect(await screen.findByRole('switch', { name: 'Chat site' })).toBeInTheDocument();
    expect((await storedSites()).map(({ displayName }) => displayName)).toEqual([STORED_WITH_ONE.displayName, 'Chat site']);
  });

  it('by hand, with a name that holds nothing else: the site takes its hostname, as with the field left empty', async () => {
    await openSettings();
    await addByHand(`${REVERSED}${ZERO_WIDTH_SPACE}`);

    await waitFor(async () => { expect(await storedSites()).toHaveLength(2); });
    expect((await storedSites())[1].displayName).toBe('chat.example.com');
    expect(await screen.findByRole('switch', { name: 'chat.example.com' })).toBeInTheDocument();
  });
});
