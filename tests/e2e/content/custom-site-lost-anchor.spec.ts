/**
 * E2E: the page of a Custom site renders its toolbar again and keeps the text field (My-Prompt-Manager-tkl7)
 *
 * The Prompts button stands by the button the user picked in that toolbar. Up to 2.0.1, once the page took that
 * button away, the Prompts button dropped to the bottom left of the page, and stayed there. It goes by the picked
 * button again as soon as the page shows it, and is on the text field meanwhile, once a second has passed with no
 * picked button: a page that renders its toolbar in less shows no detour.
 *
 * The page notes where the Prompts button is at each frame (`seen`), so a place it holds for one frame counts: by
 * the picked button, on the text field, out of sight, or anywhere else, the bottom left of the page or a look-alike
 * (the toolbar of the note above the field is the same as the field's). Screenshots in light, by the picked
 * button and on the text field: test-results/custom-site-lost-anchor/.
 *
 * A page can also keep the element and take off it the style the Prompts button is anchored by: the button is then
 * where Chrome puts it, as in 2.0.1, and never out of sight.
 */

import type { BrowserContext, Page } from '@playwright/test';

import { type CustomSite, DEFAULT_CATEGORY } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { fieldText } from '../fixtures/insertion-flow';
import { promptSelector } from '../fixtures/platform-pages';
import { holdHover } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

const SCREENSHOT_DIR = 'test-results/custom-site-lost-anchor';
const ICON = '.prompt-library-icon-base';

type Place = 'by the picked button' | 'on the text field' | 'out of sight' | 'elsewhere' | 'no button';

/** What the page offers the tests */
interface Stage {
  /** Where the Prompts button was, each place it had since the last `watch` */
  seen: Place[];
  /** How many frames it was elsewhere since then */
  elsewhere: number;
  place: () => Place;
  watch: () => void;
  /** Takes the toolbar away, and renders it again `after` ms, or never */
  render: (after: number | null, how?: { ids?: string; hidden?: boolean; inParts?: boolean; stop?: boolean }) => void;
  showToolbar: (shown: boolean) => void;
}

const stage = () => {
  const NAMES = ['Attach', 'Dictate', 'Send'];
  const field = document.querySelector('#notes') as HTMLElement;
  const slot = document.querySelector('#slot') as HTMLElement;
  let picked: HTMLElement | null = null;

  const button = (name: string, id: string): HTMLElement => {
    const element = document.createElement('button');
    element.type = 'button';
    element.id = id;
    element.setAttribute('aria-label', name);
    element.textContent = name;
    return element;
  };
  const place = (): Place => {
    const icon = document.querySelector('.prompt-library-icon-base');
    if (!icon) { return 'no button'; }
    const at = icon.getBoundingClientRect();
    const by = picked?.getBoundingClientRect();
    const on = field.getBoundingClientRect();
    if (getComputedStyle(icon).visibility === 'hidden' || at.width === 0 || at.bottom <= 0 || at.top >= innerHeight) { return 'out of sight'; }
    if (by && by.width > 0 && Math.abs(at.left - by.right) <= 2 && at.top < by.bottom && at.bottom > by.top) { return 'by the picked button'; }
    return at.left >= on.left && at.right <= on.right && at.top >= on.top && at.bottom <= on.bottom ? 'on the text field' : 'elsewhere';
  };
  const page: Stage = {
    seen: [],
    elsewhere: 0,
    place,
    watch: () => { page.seen = [place()]; page.elsewhere = 0; },
    render: (after, { ids = 'tool', hidden = false, inParts = false, stop = false } = {}) => {
      slot.replaceChildren();
      const add = (): void => {
        const bar = document.createElement('div');
        bar.className = 'toolbar';
        bar.hidden = hidden;
        const buttons = NAMES.map((name, index) => button(stop && name === 'Send' ? 'Stop' : name, `${ids}-${index}`));
        slot.append(bar);
        if (inParts) {
          buttons.forEach((element, index) => { setTimeout(() => { bar.append(element); }, 80 * (index + 1)); });
        } else {
          bar.append(...buttons);
        }
        picked = buttons[2];
      };
      if (after === 0) { add(); } else if (after !== null) { setTimeout(add, after); }
    },
    showToolbar: (shown) => { (slot.firstElementChild as HTMLElement).hidden = !shown; },
  };
  page.render(0, { hidden: location.hash === '#hidden' });
  const look = (): void => {
    const now = place();
    if (page.seen.at(-1) !== now) { page.seen.push(now); }
    if (now === 'elsewhere') { page.elsewhere++; }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  Object.assign(window, { stage: page });
};

const pageBody = (theme: 'light' | 'dark') => /* html */ `<!DOCTYPE html>
<html lang="en" class="${theme}">
  <head>
    <meta charset="utf-8" />
    <title>Team notes</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #f6f7f9; color: #1f2933; }
      .dark body { background: #16181d; color: #e4e7eb; }
      main { max-width: 560px; }
      textarea { display: block; width: 100%; box-sizing: border-box; min-height: 120px; padding: 12px; font: inherit; border: 1px solid #cbd2d9; border-radius: 8px; }
      .toolbar { display: flex; gap: 8px; padding: 12px 0; }
      .toolbar[hidden] { display: none; }
      button { height: 32px; padding: 0 12px; font: inherit; border: 1px solid #cbd2d9; border-radius: 8px; background: #fff; color: inherit; }
      .dark textarea, .dark button { background: #1f2329; color: #e4e7eb; border-color: #3e4c59; }
      #slot { min-height: 56px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Team notes</h1>
      <article>
        <p>A note of the team</p>
        <div class="toolbar">${['Attach', 'Dictate', 'Send'].map((name, index) => `<button type="button" id="note-${index}" aria-label="${name}">${name}</button>`).join('')}</div>
      </article>
      <form>
        <textarea id="notes" aria-label="Message"></textarea>
        <div id="slot"></div>
      </form>
    </main>
    <script>(${stage.toString()})();</script>
  </body>
</html>`;

/** The site as the Element picker stores it, the Send button under the text field picked */
const pickedSite: CustomSite = {
  hostname: CUSTOM_SITE_HOSTNAME,
  displayName: 'Team notes',
  enabled: true,
  dateAdded: 1_760_000_000_000,
  positioning: {
    mode: 'custom',
    placement: 'after',
    selector: '#slot > div > button:nth-of-type(3)',
    offset: { x: 0, y: 0 },
    zIndex: 1000,
    fingerprint: {
      primary: { ariaLabel: 'Send' },
      secondary: { tagName: 'button', type: 'button' },
      content: { textContent: 'Send' },
      context: { parentTagName: 'div', siblingIndex: 2, siblingCount: 3, depth: 6 },
      attributes: {},
      meta: { generatedAt: 1_760_000_000_000, confidence: 'high' },
    },
  },
};

const summarize = createPromptSeed({ id: 'summarize', title: 'Summarize', content: 'Summarize  this thread,\n  in <b>three</b> lines.', category: DEFAULT_CATEGORY });

const { positioning: _, ...siteWithNoPick } = pickedSite;

const seedSite = async (storage: ExtensionStorage, site: CustomSite) => {
  await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [site], debugMode: false } });
};

/** The site, whose toolbar is hidden as it opens with `hidden`, with the Prompts button placed */
const open = async (
  context: BrowserContext, storage: ExtensionStorage,
  { theme = 'light', hidden = false, site = pickedSite }: { theme?: 'light' | 'dark'; hidden?: boolean; site?: CustomSite } = {}
): Promise<Page> => {
  await seedLibrary(storage, { prompts: [summarize], settings: { theme } });
  await seedSite(storage, site);
  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 600 });
  await page.route(`${CUSTOM_SITE_URL}**`, async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: pageBody(theme) });
  });
  await page.goto(`${CUSTOM_SITE_URL}${hidden ? '#hidden' : ''}`);
  await expectPlace(page, hidden || !site.positioning ? 'on the text field' : 'by the picked button');
  await page.evaluate(() => { (window as unknown as { stage: Stage }).stage.watch(); });
  return page;
};

const placeOf = (page: Page) => page.evaluate(() => (window as unknown as { stage: Stage }).stage.place());
const expectPlace = (page: Page, place: Place) => expect.poll(() => placeOf(page), { message: 'where the Prompts button is' }).toBe(place);
/** The places the Prompts button had since the last call, one frame at each being enough */
const seenSince = (page: Page) => page.evaluate(() => {
  const { stage } = window as unknown as { stage: Stage };
  const seen = [...stage.seen, stage.place()].filter((place, index, all) => place !== all[index - 1]);
  stage.watch();
  return seen;
});
const framesElsewhere = (page: Page) => page.evaluate(() => (window as unknown as { stage: Stage }).stage.elsewhere);
const render = (page: Page, ...how: Parameters<Stage['render']>) =>
  page.evaluate((args) => { (window as unknown as { stage: Stage }).stage.render(...args); }, how);
const showToolbar = (page: Page, shown: boolean) =>
  page.evaluate((value) => { (window as unknown as { stage: Stage }).stage.showToolbar(value); }, shown);

test.describe('A Custom site whose page renders its toolbar again', () => {
  test('the Prompts button is by the picked button at every frame, when the toolbar is rendered again at once', async ({ context, storage }) => {
    const page = await open(context, storage);

    for (const how of [{}, { ids: 'r1a' }, { ids: 'r2b' }, {}]) {
      await render(page, 0, how);
      await page.waitForTimeout(300);
      expect(await seenSince(page)).toEqual(['by the picked button']);
    }
    // One Prompts button, and the mark of one place
    await expect(page.locator(ICON)).toHaveCount(1);
    await expect(page.locator('[data-mpm-anchor-name]')).toHaveCount(1);
  });

  test('it goes nowhere else while the page renders its toolbar again and again, by parts or after a while', async ({ context, storage }) => {
    const page = await open(context, storage);

    for (const [after, inParts] of [[0, false], [250, false], [0, true], [600, false], [0, false], [150, true], [0, false], [400, false]] as const) {
      await render(page, after, { inParts, ids: `r${after}` });
      await expectPlace(page, 'by the picked button');
      await page.waitForTimeout(350);
      expect(await placeOf(page)).toBe('by the picked button');
    }
    expect((await seenSince(page)).filter((place) => place !== 'by the picked button' && place !== 'out of sight')).toEqual([]);
  });

  test('it stays where it is when the page puts Stop in the place of Send, and back', async ({ context, storage }) => {
    const page = await open(context, storage);

    await render(page, 0, { stop: true });
    await page.waitForTimeout(300);
    await render(page, 0);
    await page.waitForTimeout(300);

    expect(await seenSince(page)).toEqual(['by the picked button']);
  });

  for (const theme of ONE_THEME) {
    test(`it is on the text field while there is no picked button, and by it again once the page shows it (${theme})`, async ({ context, storage }) => {
      const page = await open(context, storage, { theme });

      // The toolbar does not come back
      await render(page, null);
      await expectPlace(page, 'on the text field');
      await page.screenshot({ path: `${SCREENSHOT_DIR}/on-the-text-field-${theme}.png` });
      await page.waitForTimeout(1500);
      expect(await seenSince(page)).toEqual(['by the picked button', 'out of sight', 'on the text field']);

      // It comes back hidden, then is shown, hidden and shown again
      await render(page, 0, { hidden: true });
      await page.waitForTimeout(1500);
      expect(await seenSince(page)).toEqual(['on the text field']);
      await showToolbar(page, true);
      await expectPlace(page, 'by the picked button');
      await page.screenshot({ path: `${SCREENSHOT_DIR}/by-the-picked-button-${theme}.png` });
      expect(await seenSince(page)).toEqual(['on the text field', 'by the picked button']);
      await showToolbar(page, false);
      await expectPlace(page, 'on the text field');
      await showToolbar(page, true);
      await expectPlace(page, 'by the picked button');
      // Chrome tells that an element is hidden once it has painted the page: the button is elsewhere for that frame
      expect(await framesElsewhere(page)).toBeLessThanOrEqual(2);
      expect((await seenSince(page)).filter((place) => place !== 'elsewhere')).toEqual(['by the picked button', 'out of sight', 'on the text field', 'by the picked button']);
    });
  }

  test('it is on the text field of a page that opens with its toolbar hidden, until the page shows it', async ({ context, storage }) => {
    const page = await open(context, storage, { hidden: true });
    // Long after the Prompts button came, by a style alone: no change of the page tells of it
    await page.waitForTimeout(7000);
    await showToolbar(page, true);
    await expectPlace(page, 'by the picked button');
    expect(await seenSince(page)).toEqual(['on the text field', 'by the picked button']);
  });

  test('it is on the text field when the page hides its toolbar out of the window', async ({ context, storage }) => {
    const page = await open(context, storage);
    await page.evaluate(() => { (document.querySelector('#slot') as HTMLElement).style.paddingTop = '2000px'; });
    await expectPlace(page, 'out of sight');
    // Past the frame in which Chrome tells that the element left the window
    await page.waitForTimeout(1000);

    await showToolbar(page, false);

    await expectPlace(page, 'on the text field');
  });

  test('it is on the page, not out of sight, while the page hides the text field too, and on what it shows again first', async ({ context, storage }) => {
    const page = await open(context, storage);
    const show = (selector: string, shown: boolean) =>
      page.evaluate(([part, display]) => { (document.querySelector(part) as HTMLElement).style.display = display; }, [selector, shown ? '' : 'none'] as const);

    for (const selector of ['#notes', '#slot']) { await show(selector, false); }
    await page.waitForTimeout(2000);
    await expect(page.locator(ICON)).toBeInViewport({ ratio: 1 });
    await show('#notes', true);
    await expectPlace(page, 'on the text field');
    await show('#slot', true);
    await expectPlace(page, 'by the picked button');
  });

  test('it keeps the keyboard wherever it goes, and opens the Prompt selector from there', async ({ context, storage }) => {
    const page = await open(context, storage);
    const icon = page.locator(ICON);
    await icon.focus();

    await render(page, 300);
    await page.waitForTimeout(100);
    await expect(icon).toBeFocused();
    await expectPlace(page, 'by the picked button');
    await expect(icon).toBeFocused();
    await render(page, null);
    await expectPlace(page, 'on the text field');
    await expect(icon).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(promptSelector(page)).toBeVisible();

    // The toolbar is back, but the user is in the selector: the button stays until it closes
    await render(page, 0);
    await page.waitForTimeout(1500);
    expect(await placeOf(page)).toBe('on the text field');
    await page.keyboard.press('Escape');
    await expect(promptSelector(page)).toBeHidden();
    await expectPlace(page, 'by the picked button');
  });

  test('it does not leave the pointer that is on it, on the text field', async ({ context, storage }) => {
    const page = await open(context, storage);
    await render(page, null);
    await expectPlace(page, 'on the text field');

    await page.locator(ICON).hover();
    await render(page, 0);
    await holdHover(page.locator(ICON), 1500);
    expect(await placeOf(page)).toBe('on the text field');

    await page.mouse.move(700, 500);
    await expectPlace(page, 'by the picked button');
  });

  test('the Prompt selector open over a draft stays open where it is, and its Prompt goes in the draft', async ({ context, storage }) => {
    const page = await open(context, storage);
    const field = page.locator('#notes');
    await field.fill('Hello team, ');
    await page.locator(ICON).click();
    const selector = promptSelector(page);
    await expect(selector).toBeVisible();
    await page.keyboard.type('summ');
    await selector.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))));
    const box = await selector.boundingBox();

    await render(page, 0);
    await render(page, 300);
    await expectPlace(page, 'by the picked button');
    await render(page, 1500);
    await expectPlace(page, 'on the text field');
    await page.waitForTimeout(700);

    await expect(selector).toBeVisible();
    expect(await selector.boundingBox()).toEqual(box);
    await page.keyboard.press('Enter');
    await expect(selector).toBeHidden();
    expect(await fieldText(field)).toBe(`Hello team, ${summarize.content}`);
    await expectPlace(page, 'by the picked button');
    expect(await seenSince(page)).not.toContain('elsewhere');
  });

  test('after a navigation inside the page, it is by the picked button of the toolbar rendered again', async ({ context, storage }) => {
    const page = await open(context, storage);

    // The content script starts over about a second after it sees the new address: with a toolbar there, then without
    for (const after of [200, 3500]) {
      await page.evaluate((path) => { history.pushState({}, '', path); }, `/note/${after}`);
      await render(page, after, { ids: `n${after}` });
      await page.waitForTimeout(4000);
      await expectPlace(page, 'by the picked button');
    }
    expect(await seenSince(page)).not.toContain('elsewhere');
    await expect(page.locator(ICON)).toHaveCount(1);
  });

  test('turned off while the picked button is away, the site has no Prompts button, whatever the page renders', async ({ context, storage }) => {
    const page = await open(context, storage);

    for (const wait of ['out of sight', 'on the text field'] as const) {
      await render(page, null);
      await expectPlace(page, wait);
      await seedSite(storage, { ...pickedSite, enabled: false });
      await expectPlace(page, 'no button');
      await render(page, 0);
      await page.waitForTimeout(1500);
      expect(await placeOf(page)).toBe('no button');

      await seedSite(storage, pickedSite);
      await expectPlace(page, 'by the picked button');
    }
  });

  for (const [observed, pace, delays] of [
    ['#slot', 'at once', []], ['#slot', '50 ms later', [50]], ['body', 'in two steps, a frame apart', [16, 16]]
  ] as const) {
    test(`a page that renders its toolbar again ${pace}, each time the Prompts button writes in its ${observed}, stops, the button on the text field`, async ({ context, storage }) => {
      const page = await open(context, storage);

      await page.evaluate(([root, [first, second]]) => {
        const { stage: { render: again } } = window as unknown as { stage: Stage };
        const slot = document.querySelector('#slot') as HTMLElement;
        Object.assign(window, { renders: 0 });
        let answering = false;
        const observer = new MutationObserver(() => {
          if (answering) { return; }
          answering = true;
          const answer = (): void => {
            (window as unknown as { renders: number }).renders++;
            const fill = (): void => { again(0); observer.takeRecords(); answering = false; };
            if (second === undefined) { fill(); } else { slot.replaceChildren(); setTimeout(fill, second); }
          };
          if (first === undefined) { answer(); } else { setTimeout(answer, first); }
        });
        observer.observe(document.querySelector(root) as Element, { subtree: true, attributes: true });
      }, [observed, delays as readonly number[]] as const);
      const renders = () => page.evaluate(() => (window as unknown as { renders: number }).renders);
      await render(page, 0);
      await page.waitForTimeout(6000);
      const rendered = await renders();
      await page.waitForTimeout(1500);

      expect(await renders()).toBe(rendered);
      expect(rendered).toBeGreaterThan(5);
      expect(rendered).toBeLessThan(40);
      expect(await placeOf(page)).toBe('on the text field');
      expect(await seenSince(page)).not.toContain('elsewhere');
    });
  }

  test('a page that writes the style of its text field at each key does not hide the Prompts button of a site with no element picked', async ({ context, storage }) => {
    const page = await open(context, storage, { site: siteWithNoPick });

    await page.evaluate(() => {
      const field = document.querySelector('#notes') as HTMLElement;
      field.addEventListener('input', () => { field.setAttribute('style', `height: ${String(Math.max(120, field.scrollHeight))}px`); });
    });
    await page.locator('#notes').click();
    await page.keyboard.type('hello');
    await page.waitForTimeout(1500);

    expect(await seenSince(page)).not.toContain('out of sight');
    await expect(page.locator(ICON)).toBeInViewport({ ratio: 1 });
  });

  test('a page that takes off the attributes it did not write does not hide the Prompts button that stands by the picked one', async ({ context, storage }) => {
    const page = await open(context, storage);

    await page.evaluate(() => {
      for (const element of document.querySelectorAll('main *')) {
        for (const { name } of Array.from(element.attributes)) {
          if (name === 'style' || name.startsWith('data-mpm')) { element.removeAttribute(name); }
        }
      }
    });
    await page.waitForTimeout(1500);

    expect(await seenSince(page)).not.toContain('out of sight');
    await expect(page.locator(ICON)).toBeInViewport({ ratio: 1 });
    // By the picked button again once the page renders it
    await render(page, 0);
    await expectPlace(page, 'by the picked button');
  });
});
