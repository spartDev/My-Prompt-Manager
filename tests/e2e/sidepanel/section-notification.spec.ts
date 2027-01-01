/**
 * E2E: a Section's header keeps its title and its actions apart, and a Notification over a Section lies
 * over none of its controls (My-Prompt-Manager-dmoc).
 *
 * The header. In a side panel 320px wide, the Analytics tab's header held "Analytics" (a 27px word that
 * cannot wrap), Full Dashboard and the close button on one row, 34px wider than the room: Full Dashboard
 * lay over the end of the title. Full Dashboard now goes under the title when the row has no room for
 * both, the close button staying at the top right, where every Section has it.
 * - In a side panel 320 x 600, in light: the box of the title's text (its client rects, past a box
 *   that clips it) and Full Dashboard's do not meet, nor Full Dashboard's and the close button's; the
 *   title and Full Dashboard's label overflow nothing; each is inside the side panel; elementFromPoint at
 *   Full Dashboard's centre is Full Dashboard.
 * - The headers of Analytics, Settings and Categories, in a side panel 320, 360 and 400px wide and in the
 *   popup, in light, as drawn: the same measures, and a screenshot of each, the header's band
 *   alone kept too (`header-<section>-<surface>-<theme>.png`), to compare with the same band on main.
 *
 * The Notification. A floating Notification lay over Full Dashboard, in the band of the Analytics tab's
 * header (at 320, 360 and 400px), and, under 360px, where it is laid out whole and grows a line at a
 * time, over the controls below a Section's header: the radios of Settings scrolled 120px, its sort
 * select scrolled 240px, the Library's search field at 340px. Those Sections now give the Notification a
 * room under their header (NotificationSlot), as the Prompt editor does under its bar. While it shows,
 * read with the pointer on it, which holds its time:
 * - Analytics, side panel 320, 360 and 400px, in light, "Category deleted" with a name of 48
 *   characters: elementFromPoint at Full Dashboard's centre is Full Dashboard, and at Undo's centre Undo;
 *   no pixel of any control (hit tested every 2px) reaches the pill; a press of the pointer at Full
 *   Dashboard's centre opens the full-page Analytics in a tab.
 * - Settings, side panel 320 and 340px, in light, the same Notification, the Settings scrolled 0,
 *   120 and 240px: elementFromPoint at the centre of each radio of Appearance and Open in, and of the
 *   sort select, that is on screen is that control; no pixel of any control reaches the pill.
 * - the Library, side panel 320 and 340px, in light, "Prompt copied" with a title of 100
 *   characters in capitals (wide letters: the tallest pill a title makes): elementFromPoint at the
 *   search field's centre is the field; no pixel of any control reaches the pill.
 * - Analytics' error state, side panel 320 x 600, in light, the usage history's reads refused: its
 *   Section header stays, the close button where Categories has it and reached at its centre, "Prompt
 *   copied" in the room under the header, above the error.
 * Each time the pill is whole on screen, its message never cut, nor its sub under 360px, where every
 * Notification is laid out whole (from 360px a long sub is cut with an ellipsis, as designed).
 * A control's pixels are those a press reaches once the pill lets the pointer through: one clipped by its
 * scroll container never took a press.
 *
 * Screenshots, with the measures beside them, in SECTION_NOTIFICATION_SCREENSHOTS
 * (test-results/section-notification when unset).
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { readWhileHovering } from '../utils/hover';
import { createCategorySeed, createPromptSeed, createUsageHistory, seedLibrary, seedUsageHistory } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = process.env.SECTION_NOTIFICATION_SCREENSHOTS ?? 'test-results/section-notification';

const HEIGHT = 600;

/**
 * A Category name of 48 characters: "Category deleted" four lines high as a floating pill under 360px
 * (three in a Section's room, which is wider), as wide as its room from 360px
 */
const LONG_CATEGORY = 'Quarterly customer research interviews and notes';

/** A title of 100 characters, the most a title may have, in capitals: the widest letters, the tallest pill */
const WIDE_TITLE = 'QUARTERLY BUSINESS REVIEW FOR THE LEADERSHIP TEAM WITH RISKS, DECISIONS, BLOCKERS AND NEXT STEPS NOW';

const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const meet = (a: Box, b: Box): boolean => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/** What a control's centre reaches: the control itself, the Notification, or another element */
type CentreHit = string;

interface ControlUnderThePill {
  control: string;
  pixels: number;
  onPill: number;
}

interface SectionAsDrawn {
  pill: (Box & { messageOverflow: number; subOverflow: number }) | null;
  viewport: { width: number; height: number };
  /** Each named control on screen, with what its centre reaches */
  centres: Record<string, CentreHit>;
  /** Every control of the screen with a pixel that reaches the pill */
  covered: ControlUnderThePill[];
}

/** A control to read at its centre: the first element of `selector` whose text, if given, is `text` */
interface Named {
  selector: string;
  text?: string;
}

/**
 * The screen as drawn, hit tested with elementFromPoint, which reads the page as painted: what the centre
 * of each control named reaches (`named`, read only where its centre is on screen), and every control
 * with a pixel under the pill
 */
const readTheSection = (page: Page, named: Record<string, Named>): Promise<SectionAsDrawn> =>
  page.evaluate((selectors) => {
    const pill = document.querySelector('[data-testid="toast"]');
    const describe = (element: Element): string =>
      `${element.tagName.toLowerCase()}${element.getAttribute('role') ? `[role=${element.getAttribute('role') ?? ''}]` : ''} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    const centres: Record<string, string> = {};
    for (const [label, { selector, text }] of Object.entries(selectors)) {
      const control = Array.from(document.querySelectorAll(selector)).find((element) => text === undefined || element.textContent?.trim() === text);
      if (!control) {
        continue;
      }
      const box = control.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (box.width === 0 || y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth) {
        continue;
      }
      // Clipped by its scroll container, past the room it scrolls in: not on screen
      const scroller = control.closest('[data-scroll-container]');
      if (scroller) {
        const room = scroller.getBoundingClientRect();
        if (y < room.top || y > room.bottom) {
          continue;
        }
      }
      const at = document.elementFromPoint(x, y);
      if (at === null) {
        centres[label] = 'nothing';
      } else if (control.contains(at)) {
        centres[label] = label;
      } else if (pill?.contains(at)) {
        centres[label] = 'the Notification';
      } else {
        centres[label] = describe(at);
      }
    }
    if (!pill) {
      return { pill: null, viewport: { width: window.innerWidth, height: window.innerHeight }, centres, covered: [] };
    }
    const pillBox = pill.getBoundingClientRect();
    const meetsThePill = (control: Element): boolean => {
      const box = control.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.right > pillBox.left && box.left < pillBox.right && box.bottom > pillBox.top && box.top < pillBox.bottom;
    };
    // Every control a press of the pointer can reach, the Notification's own aside, and none out of reach
    const controls = Array.from(document.querySelectorAll('button, input, textarea, select, a[href], [role="radio"], [role="tab"], [role="switch"], [tabindex]:not([tabindex="-1"])'))
      .filter((control) => !pill.contains(control) && control.closest('[inert]') === null && meetsThePill(control));
    // Of each control's pixels (every 2px), those a press reaches once the pill lets the pointer through,
    // since a pixel clipped by its scroll container or under another element never took a press, and of
    // those the ones the pill takes
    const style = (pill as HTMLElement).style;
    const reachable = controls.map((control) => {
      const box = control.getBoundingClientRect();
      const points: [number, number][] = [];
      for (let x = Math.ceil(box.left) + 0.5; x < box.right; x += 2) {
        for (let y = Math.ceil(box.top) + 0.5; y < box.bottom; y += 2) {
          points.push([x, y]);
        }
      }
      const pointerEvents = style.pointerEvents;
      style.pointerEvents = 'none';
      const reaching = points.filter(([x, y]) => {
        const at = document.elementFromPoint(x, y);
        return at !== null && control.contains(at);
      });
      style.pointerEvents = pointerEvents;
      return { control, reaching };
    });
    const covered = reachable
      .map(({ control, reaching }) => ({
        control: describe(control),
        pixels: reaching.length,
        onPill: reaching.filter(([x, y]) => {
          const at = document.elementFromPoint(x, y);
          return at !== null && pill.contains(at);
        }).length
      }))
      .filter((control) => control.onPill > 0);
    const overflowOf = (testId: string): number => {
      const text = pill.querySelector(`[data-testid="${testId}"]`);
      return text ? text.scrollWidth - text.clientWidth : 0;
    };
    return {
      pill: { left: pillBox.left, top: pillBox.top, right: pillBox.right, bottom: pillBox.bottom, messageOverflow: overflowOf('toast-message'), subOverflow: overflowOf('toast-sub') },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      centres,
      covered
    };
  }, named);

/** Waits for every finite animation of the page to end: the pill's entrance, a Section's slide, the cards' rise */
const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

/**
 * The screen as drawn with the pointer on the Notification, put back before each read: it holds the
 * Notification's time, and a headed run can take it away (tests/e2e/utils/hover.ts)
 */
const readWhileHeld = async (page: Page, named: Record<string, Named>): Promise<SectionAsDrawn> => {
  const notification = page.getByTestId('toast');
  let drawn: SectionAsDrawn | null = null;
  await readWhileHovering(notification, async () => {
    await animationsDone(page);
    drawn = await readTheSection(page, named);
    return drawn.pill !== null;
  }).toBe(true);
  if (!drawn) {
    throw new Error('The Section was not read');
  }
  return drawn;
};

/** The screenshot and the measures, kept before they are judged, so a failure keeps them too */
const keepEvidence = async (page: Page, name: string, measures: unknown): Promise<void> => {
  test.info().annotations.push({ type: `${name} (px)`, description: JSON.stringify(measures) });
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, `${name}.json`), `${JSON.stringify(measures, null, 2)}\n`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

/**
 * Every named control on screen reached at its centre, no control under the pill, the pill whole on
 * screen, its message never cut, and its sub neither under 360px, where every Notification is laid out
 * whole (from 360px a sub longer than the room is cut with an ellipsis, DESIGN_GUIDELINES.md, Notification)
 */
const expectNothingUnderThePill = (drawn: SectionAsDrawn, expectedCentres: string[]): void => {
  for (const label of expectedCentres) {
    expect.soft(drawn.centres[label], `what ${label}'s centre reaches`).toBe(label);
  }
  expect.soft(drawn.covered, 'the controls with a pixel under the Notification').toEqual([]);
  const { pill, viewport } = drawn;
  expect(pill, 'the Notification').not.toBeNull();
  if (pill) {
    expect.soft(pill.left, 'the Notification, inside the side panel on the left').toBeGreaterThanOrEqual(0);
    expect.soft(pill.right, 'the Notification, inside the side panel on the right').toBeLessThanOrEqual(viewport.width);
    expect.soft(pill.top, 'the Notification, inside the side panel above').toBeGreaterThanOrEqual(0);
    expect.soft(pill.bottom, 'the Notification, inside the side panel below').toBeLessThanOrEqual(viewport.height);
    expect.soft(pill.messageOverflow, 'its message, cut').toBeLessThanOrEqual(0);
    if (viewport.width < 360) {
      expect.soft(pill.subOverflow, 'its sub, cut').toBeLessThanOrEqual(0);
    }
  }
};

const open = async (page: Page, extensionId: string, file: 'sidepanel' | 'popup', width: number, height: number, theme: Theme): Promise<void> => {
  await page.setViewportSize({ width, height });
  await page.goto(`chrome-extension://${extensionId}/src/${file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
};

/** A Library with Insertions in the period, so the Analytics tab has data and its Full Dashboard */
const seedWithUsage = async (storage: Parameters<typeof seedLibrary>[0], theme: Theme, extra: { categories?: ReturnType<typeof createCategorySeed>[]; prompts?: ReturnType<typeof createPromptSeed>[] } = {}): Promise<void> => {
  await seedLibrary(storage, {
    categories: [createCategorySeed({ id: 'writing', name: 'Writing', color: '#10B981' }), ...(extra.categories ?? [])],
    prompts: extra.prompts ?? [
      createPromptSeed({ id: 'standup', title: 'Standup notes', category: 'Writing' }),
      createPromptSeed({ id: 'retro', title: 'Retro questions', category: 'Writing' })
    ],
    settings: { theme }
  });
  await seedUsageHistory(storage, createUsageHistory(12, { promptIds: (extra.prompts ?? [{ id: 'standup' }, { id: 'retro' }]).map((prompt) => prompt.id) }));
};

const selectSection = async (page: Page, section: 'library' | 'categories' | 'analytics' | 'settings'): Promise<void> => {
  await page.getByTestId(`tab-${section}`).click();
  await expect(page.getByTestId(`tab-${section}`)).toHaveAttribute('aria-selected', 'true');
};

/** "Category deleted", with Undo, for a Category of the Categories tab: 6s on screen, held under the pointer */
const deleteCategory = async (page: Page, name: string): Promise<Locator> => {
  await selectSection(page, 'categories');
  await page.getByRole('button', { name: `Edit category ${name}`, exact: true }).click();
  await page.getByRole('dialog', { name: 'Edit category' }).getByRole('button', { name: /delete/i }).click();
  const notification = page.getByTestId('toast');
  await expect(notification.getByText('Category deleted', { exact: true })).toBeVisible();
  return notification;
};

/** Full Dashboard, named by the words it shows (My-Prompt-Manager-tgbm) */
const fullDashboard = (page: Page): Locator => page.getByRole('button', { name: 'Full Dashboard', exact: true });

/** Full Dashboard in the page's own scripts, which have no role query: the Section header's button that shows those words */
const FULL_DASHBOARD = { selector: '[data-testid="section"] header button', text: 'Full Dashboard' } as const satisfies Named;

/** The side panel's close button, at the top right of every Section header */
const CLOSE = '[data-testid="close-modal"][aria-label="Close side panel"]';

/**
 * From the page's first script: every read of the usage history refused, as a storage that fails, so
 * the Analytics tab shows its error state (an init script, src/hooks/useUsageStats.ts)
 */
const refuseTheUsageReads = (): void => {
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
  (local as unknown as { get: (keys?: unknown) => Promise<Record<string, unknown>> }).get = (keys) => {
    const names = keys === null || keys === undefined ? [] : Array.isArray(keys) ? keys.map(String) : typeof keys === 'string' ? [keys] : Object.keys(keys as object);
    return names.includes('usageHistory') ? Promise.reject(new Error('Storage unavailable')) : get(keys);
  };
};

interface HeaderAsDrawn {
  title: Box & { overflowX: number };
  /** The title's text where it is painted: past a box that clips it */
  titleText: Box;
  action: (Box & { overflowX: number; atCentre: CentreHit }) | null;
  close: Box | null;
  header: Box;
  viewport: { width: number; height: number };
}

/** The Section's header as drawn: its title, its text as painted, its action and its close button */
const readTheHeader = (page: Page): Promise<HeaderAsDrawn> =>
  page.evaluate((named) => {
    const section = document.querySelector('[data-testid="section"]');
    const header = section?.querySelector('header');
    const title = header?.querySelector('h1');
    if (!header || !title) {
      throw new Error('No Section header on screen');
    }
    const boxOf = (rect: DOMRect) => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    const range = document.createRange();
    range.selectNodeContents(title);
    const rects = Array.from(range.getClientRects());
    const titleText = {
      left: Math.min(...rects.map((rect) => rect.left)),
      top: Math.min(...rects.map((rect) => rect.top)),
      right: Math.max(...rects.map((rect) => rect.right)),
      bottom: Math.max(...rects.map((rect) => rect.bottom))
    };
    const action = Array.from(header.querySelectorAll<HTMLElement>(named.selector)).find((button) => button.textContent?.trim() === named.text);
    const close = header.querySelector('[data-testid="close-modal"]');
    let actionDrawn = null;
    if (action) {
      const box = action.getBoundingClientRect();
      const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      actionDrawn = {
        ...boxOf(box),
        overflowX: action.scrollWidth - action.clientWidth,
        atCentre: at !== null && action.contains(at) ? 'Full Dashboard' : at === null ? 'nothing' : `${at.tagName.toLowerCase()} "${(at.textContent ?? '').trim().slice(0, 30)}"`
      };
    }
    return {
      title: { ...boxOf(title.getBoundingClientRect()), overflowX: title.scrollWidth - title.clientWidth },
      titleText,
      action: actionDrawn,
      close: close ? boxOf(close.getBoundingClientRect()) : null,
      header: boxOf(header.getBoundingClientRect()),
      viewport: { width: window.innerWidth, height: window.innerHeight }
    };
  }, FULL_DASHBOARD);

/** The title, the action and the close button apart, each whole and inside the screen */
const expectHeaderApart = (drawn: HeaderAsDrawn): void => {
  const { titleText, action, close, viewport } = drawn;
  expect.soft(drawn.title.overflowX, 'the title, past its box').toBeLessThanOrEqual(0);
  expect.soft(titleText.right, 'the title\'s text, inside the screen').toBeLessThanOrEqual(viewport.width);
  if (action) {
    expect.soft(meet(titleText, action), `the title's text (${JSON.stringify(titleText)}) and Full Dashboard (${JSON.stringify(action)}), apart`).toBe(false);
    expect.soft(action.overflowX, 'Full Dashboard\'s label, past its box').toBeLessThanOrEqual(0);
    expect.soft(action.left, 'Full Dashboard, inside the screen on the left').toBeGreaterThanOrEqual(0);
    expect.soft(action.right, 'Full Dashboard, inside the screen on the right').toBeLessThanOrEqual(viewport.width);
    expect.soft(action.atCentre, 'what Full Dashboard\'s centre reaches').toBe('Full Dashboard');
    if (close) {
      expect.soft(meet(action, close), 'Full Dashboard and the close button, apart').toBe(false);
    }
  }
  if (close) {
    expect.soft(meet(titleText, close), 'the title\'s text and the close button, apart').toBe(false);
    expect.soft(close.right, 'the close button, inside the screen').toBeLessThanOrEqual(viewport.width);
  }
};

test.describe('The Section header at 320px: the title and Full Dashboard apart (My-Prompt-Manager-dmoc)', () => {
  for (const theme of ONE_THEME) {
    test(`Analytics: "Analytics" and Full Dashboard do not overlap, nothing cut (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedWithUsage(storage, theme);
      await open(page, extensionId, 'sidepanel', 320, HEIGHT, theme);
      await selectSection(page, 'analytics');
      await expect(fullDashboard(page)).toBeVisible();
      await animationsDone(page);
      const drawn = await readTheHeader(page);
      await keepEvidence(page, `analytics-header-sidepanel-320-${theme}`, drawn);

      expect(drawn.action, 'Full Dashboard').not.toBeNull();
      expectHeaderApart(drawn);
    });
  }
});

const SURFACES = [
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: HEIGHT },
  { name: 'sidepanel-360', file: 'sidepanel', width: 360, height: HEIGHT },
  { name: 'sidepanel-400', file: 'sidepanel', width: 400, height: HEIGHT },
  { name: 'popup-400', file: 'popup', width: 400, height: 500 }
] as const;

test.describe('The Section headers as drawn, at every width (My-Prompt-Manager-dmoc)', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`Analytics, Settings and Categories: the title and the actions apart (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedWithUsage(storage, theme);
        await open(page, extensionId, surface.file, surface.width, surface.height, theme);
        for (const section of ['analytics', 'settings', 'categories'] as const) {
          await selectSection(page, section);
          if (section === 'analytics' && surface.file === 'sidepanel') {
            await expect(fullDashboard(page)).toBeVisible();
          }
          await expect(page.getByTestId('section').locator('h1')).toBeVisible();
          await animationsDone(page);
          const drawn = await readTheHeader(page);
          await keepEvidence(page, `${section}-${surface.name}-${theme}`, drawn);
          // The header's band alone, to compare with main's: the content below it differs (the period's
          // Insertions are drawn at random)
          await page.screenshot({
            path: path.join(SCREENSHOT_DIR, `header-${section}-${surface.name}-${theme}.png`),
            clip: { x: 0, y: 0, width: surface.width, height: Math.ceil(drawn.header.bottom) }
          });
          expectHeaderApart(drawn);
        }
      });
    }
  }
});

test.describe('A Notification over a Section lies over none of its controls (My-Prompt-Manager-dmoc)', () => {
  for (const width of [320, 360, 400] as const) {
    for (const theme of ONE_THEME) {
      test(`Analytics: "Category deleted" leaves Full Dashboard and Undo free, and Full Dashboard takes a press while it shows (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, context, storage, extensionId }) => {
        await seedWithUsage(storage, theme, { categories: [createCategorySeed({ id: 'research', name: LONG_CATEGORY, color: '#2563EB' })] });
        await open(page, extensionId, 'sidepanel', width, HEIGHT, theme);
        const notification = await deleteCategory(page, LONG_CATEGORY);
        await selectSection(page, 'analytics');
        await expect(fullDashboard(page)).toBeVisible();
        await expect(notification).toBeVisible();
        const drawn = await readWhileHeld(page, {
          'Full Dashboard': FULL_DASHBOARD,
          Undo: { selector: '[data-testid="toast"] button', text: 'Undo' }
        });
        await keepEvidence(page, `analytics-notification-sidepanel-${String(width)}-${theme}`, drawn);

        expectNothingUnderThePill(drawn, ['Full Dashboard']);
        // Its action reached at its centre: the pill is on top of nothing, and nothing on top of it
        expect.soft(drawn.centres.Undo, 'what Undo\'s centre reaches').toBe('Undo');

        // A press of the pointer at Full Dashboard's centre, the Notification still on screen, opens the
        // full-page Analytics in a tab
        await expect(notification).toBeVisible();
        const box = await fullDashboard(page).boundingBox();
        if (!box) {
          throw new Error('No Full Dashboard');
        }
        const opened = context.waitForEvent('page', { timeout: 5000 });
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        const dashboard = await opened;
        await expect(dashboard).toHaveURL(/\/src\/analytics\.html$/);
        await dashboard.close();
      });
    }
  }

  // The error state had no Section header: no close button in the side panel, the one every Section has
  // at its top right, and a room of its own at the top. It keeps the header now, and its room under it
  for (const theme of ONE_THEME) {
    test(`Analytics' error state keeps its Section header: the close button where Categories has it, and "Prompt copied" in the room under it (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedWithUsage(storage, theme);
      await page.addInitScript(refuseTheUsageReads);
      await open(page, extensionId, 'sidepanel', 320, HEIGHT, theme);
      await selectSection(page, 'categories');
      await animationsDone(page);
      const inCategories = await page.locator(CLOSE).boundingBox();

      await selectSection(page, 'library');
      await page.getByRole('button', { name: 'Copy content of Standup notes to clipboard' }).click();
      await expect(page.getByTestId('toast').getByText('Prompt copied', { exact: true })).toBeVisible();
      await selectSection(page, 'analytics');
      await expect(page.getByRole('alert')).toContainText('Unable to load analytics');
      await expect(page.getByRole('banner').getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
      await expect(fullDashboard(page)).toHaveCount(0);
      const drawn = await readWhileHeld(page, { 'the close button': { selector: CLOSE } });
      const close = await page.locator(CLOSE).boundingBox();
      // The error fills the Analytics content, centred in it (My-Prompt-Manager-dwg7): the content's top is where the error starts
      const content = await page.getByRole('main', { name: 'Analytics' }).boundingBox();
      await keepEvidence(page, `analytics-error-sidepanel-320-${theme}`, { ...drawn, close, inCategories, content });

      expectNothingUnderThePill(drawn, ['the close button']);
      expect(close, 'the close button').not.toBeNull();
      expect(close, 'the close button, where Categories has it').toEqual(inCategories);
      // The pill in the room under the header, above the error
      await expect(page.getByTestId('section-notification').getByTestId('toast')).toBeVisible();
      if (drawn.pill && close && content) {
        expect(drawn.pill.top, 'the Notification, below the close button').toBeGreaterThanOrEqual(close.y + close.height);
        expect(drawn.pill.bottom, 'the Notification, above the error').toBeLessThanOrEqual(content.y);
      }
    });
  }

  for (const width of [320, 340] as const) {
    for (const theme of ONE_THEME) {
      test(`Settings scrolled 0, 120 and 240px: "Category deleted" leaves the radios and the sort select free (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedWithUsage(storage, theme, { categories: [createCategorySeed({ id: 'research', name: LONG_CATEGORY, color: '#2563EB' })] });
        await open(page, extensionId, 'sidepanel', width, HEIGHT, theme);
        const notification = await deleteCategory(page, LONG_CATEGORY);
        await selectSection(page, 'settings');
        await expect(page.getByRole('radio', { name: 'Popup', exact: true })).toBeVisible();
        await expect(notification).toBeVisible();
        const named: Record<string, Named> = {
          Light: { selector: '[role="radio"]', text: 'Light' },
          Dark: { selector: '[role="radio"]', text: 'Dark' },
          System: { selector: '[role="radio"]', text: 'System' },
          Popup: { selector: '[role="radio"]', text: 'Popup' },
          'Side panel': { selector: '[role="radio"]', text: 'Side panel' },
          'the sort select': { selector: '#library-sort-order' }
        };
        const results: Record<string, SectionAsDrawn> = {};
        for (const scroll of [0, 120, 240]) {
          await page.getByTestId('section').locator('[data-scroll-container]').evaluate((scroller, top) => { scroller.scrollTop = top; }, scroll);
          const drawn = await readWhileHeld(page, named);
          results[String(scroll)] = drawn;
          await keepEvidence(page, `settings-notification-scrolled-${String(scroll)}-sidepanel-${String(width)}-${theme}`, drawn);
        }
        for (const [scroll, drawn] of Object.entries(results)) {
          const onScreen = Object.keys(drawn.centres);
          test.info().annotations.push({ type: `scrolled ${scroll}px: controls read at their centre`, description: onScreen.join(', ') });
          expectNothingUnderThePill(drawn, onScreen);
        }
        // The radios and the select were each read at least once, on screen
        const read = new Set(Object.values(results).flatMap((drawn) => Object.keys(drawn.centres)));
        for (const label of Object.keys(named)) {
          expect.soft(read.has(label), `${label}, read on screen at one of the scrolls`).toBe(true);
        }
      });

      test(`the Library: "Prompt copied" with a title of 100 capitals leaves the search field free (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, {
          categories: [createCategorySeed({ id: 'writing', name: 'Writing', color: '#10B981' })],
          prompts: [createPromptSeed({ id: 'wide', title: WIDE_TITLE, category: 'Writing' }), createPromptSeed({ id: 'short', title: 'Short', category: 'Writing' })],
          settings: { theme }
        });
        await open(page, extensionId, 'sidepanel', width, HEIGHT, theme);
        await page.getByRole('button', { name: `Copy content of ${WIDE_TITLE} to clipboard` }).click();
        await expect(page.getByTestId('toast').getByText('Prompt copied', { exact: true })).toBeVisible();
        const drawn = await readWhileHeld(page, { 'the search field': { selector: 'input[aria-label="Search prompts"]' } });
        await keepEvidence(page, `library-notification-sidepanel-${String(width)}-${theme}`, drawn);

        expectNothingUnderThePill(drawn, ['the search field']);
      });
    }
  }
});

// The room keeps what the Notification took as laid out, never as drawn. Measured as drawn, it was short by
// the scale of the screen around it: "Category saved" reaches the room as the Section steps forward from
// behind its sheet (scale 0.93, 0.5s), and the Library as it steps forward from beneath the editor (0.96).
// The room kept 59.43px of 59.69px, and the list moved 0.26px as the Notification left. How short depends
// on the render that measured last in the step forward; the screen held at 0.93 for the Notification's
// whole stay makes every measure a scaled one
test.describe('A Notification that goes moves nothing of the Section, whatever the scale around it (My-Prompt-Manager-dmoc)', () => {
  for (const theme of ONE_THEME) {
    test(`Library: "Prompt copied", in a screen held at scale 0.93, keeps its room as laid out and leaves the cards where they were (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedWithUsage(storage, theme);
      await open(page, extensionId, 'sidepanel', 320, HEIGHT, theme);
      await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
      await page.evaluate(() => {
        const root = document.getElementById('root');
        if (root) {
          root.style.transformOrigin = '50% 0';
          root.style.transform = 'scale(0.93)';
        }
      });

      await page.getByRole('button', { name: 'Copy content of Standup notes to clipboard' }).click();
      // The pointer off the Notification, which would hold its time
      await page.mouse.move(1, 1);
      const room = page.getByTestId('section-notification');
      await expect(room.getByTestId('toast').getByText('Prompt copied', { exact: true })).toBeVisible();
      await animationsDone(page);
      const card = page.getByRole('button', { name: 'Copy content of Retro questions to clipboard' });
      const read = async (): Promise<{ cardTop: number; kept: string; laidOut: string }> => ({
        cardTop: await card.evaluate((element) => element.getBoundingClientRect().top),
        ...(await room.evaluate((element) => ({ kept: element.style.minHeight, laidOut: getComputedStyle(element).height })))
      });
      const shown = await read();
      await keepEvidence(page, `library-copied-scaled-sidepanel-320-${theme}-shown`, shown);

      await expect(page.getByTestId('toast')).toHaveCount(0, { timeout: 10_000 });
      const gone = await read();
      await keepEvidence(page, `library-copied-scaled-sidepanel-320-${theme}-gone`, gone);

      expect(shown.kept, 'the room kept, as the room the Notification took when laid out').toBe(shown.laidOut);
      expect(gone.laidOut, 'the room, the Notification gone').toBe(shown.laidOut);
      expect(gone.cardTop, 'the next card, where it was while the Notification showed').toBe(shown.cardTop);
    });
  }
});
