// @vitest-environment jsdom

/**
 * The anchor chain of each built-in Platform, run on a sanitized copy of its live composer
 * (tests/fixtures/composers/<platform>.html). A Platform that changes its composer fails here once
 * the fixture is captured again with `npm run composers:capture`, which runs this file on what it
 * captured this run (scripts/composers/fixtures.ts); every other Platform is read from the
 * committed fixtures.
 *
 * On jsdom, which reads `:has(> div + div > input)` whole as Chrome does: happy-dom 21 checks its
 * first element only, so a composer selector would match where the live page has no composer.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { composerFixturePath } from '../../../../scripts/composers/fixtures';
import { SUPPORTED_PLATFORMS } from '../../../config/platforms';
import { placeAtAnchor, resolveIconPlacement } from '../icon-placement';

const FIXTURES = resolve(__dirname, '../../../../tests/fixtures/composers');

/** The fixture of a Platform: the one the capture wrote this run, if any, else the committed one */
const fixtureOf = (platformId: string): string => composerFixturePath(platformId, FIXTURES, process.env);

/** Where a chain led on a composer: the anchor it reached, or the Anchored overlay */
function describeResolution(index: number | undefined, chainLength: number): string {
  return index === undefined
    ? `no anchor of the ${String(chainLength)} found: the icon falls to the Anchored overlay`
    : `anchor ${String(index)} of ${String(chainLength)} found, the earlier ones no longer match`;
}

/** Another composer of a Platform, kept beside the one its live page serves today: a file of FIXTURES */
const otherComposer = (file: string): string => readFileSync(resolve(FIXTURES, file), 'utf8');

/** The composer copilot.cloud.microsoft served in November 2026, whose anchors the chain keeps */
const NOVEMBER_2026 = 'm365copilot-november-2026.html';

/** Loads a Platform's composer fixture, or the HTML given, into the page and returns its editor */
function loadComposer(platformId: string, html = readFileSync(fixtureOf(platformId), 'utf8')): HTMLElement {
  document.body.innerHTML = html;
  // The strategies, not this config, find the editor on the page: any editable element will do here
  const editor = document.querySelector<HTMLElement>('[contenteditable="true"], textarea');
  if (!editor) {
    throw new Error(`No editor of ${platformId} in its composer fixture`);
  }
  return editor;
}

/** The Prompts button as the injector marks it before it places it */
function promptsButton(): HTMLElement {
  const icon = document.createElement('button');
  icon.setAttribute('data-prompt-library-icon', 'true');
  return icon;
}

describe('icon placement chains on the live composers', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it.each(['claude', 'chatgpt', 'mistral', 'perplexity', 'gemini', 'copilot', 'm365copilot'])('%s resolves its first anchor', (platformId) => {
    const editor = loadComposer(platformId);

    const placement = SUPPORTED_PLATFORMS[platformId].iconPlacement;

    const resolution = resolveIconPlacement(editor, placement);

    expect(resolution?.index, `${platformId}: ${describeResolution(resolution?.index, placement?.anchors.length ?? 0)}`).toBe(0);
  });

  it.each([
    ['English', ['Message Copilot', 'Add attachments', 'Start dictation', 'Send']],
    ['French', ['Envoyer un message à Copilot', 'Ajouter des pièces jointes', 'Démarrer la dictée', 'Envoyer']]
  ])('m365copilot places the icon before the dictation button of today\'s composer, in its div, on a page in %s', (_language, labels) => {
    const editor = loadComposer('m365copilot');
    [editor, ...document.querySelectorAll('button')].forEach((element, index) => { element.setAttribute('aria-label', labels[index]); });
    const dictation = document.querySelector(`[aria-label="${labels[2]}"]`);
    const chain = SUPPORTED_PLATFORMS.m365copilot.iconPlacement;
    const resolution = resolveIconPlacement(editor, chain);
    expect(resolution?.index).toBe(0);
    const icon = promptsButton();

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    expect(icon.nextElementSibling).toBe(dictation);
    // The chain still finds the dictation button, not the icon that now comes before it
    expect(resolveIconPlacement(editor, chain)?.anchor).toBe(dictation);
  });

  it('m365copilot puts the icon first in the actions with no dictation button, not beside the send button, whose div has no width while the draft is empty', () => {
    const editor = loadComposer('m365copilot');
    const [, dictation, send] = document.querySelectorAll('button');
    const actions = dictation.parentElement?.parentElement as HTMLElement;
    // As on the live page, where the send button is one div deeper than a capture leaves it
    const deeper = document.createElement('div');
    send.replaceWith(deeper);
    deeper.append(send);
    dictation.remove();
    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);
    expect(resolution?.index).toBe(1);
    const icon = document.createElement('button');

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    expect(icon.parentElement).toBe(actions);
    expect(actions.firstElementChild).toBe(icon);
  });

  it('m365copilot gives no anchor to today\'s composer without its file input: the icon goes on the editor', () => {
    const editor = loadComposer('m365copilot');
    document.querySelector('input[type="file"]')?.remove();

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
  });

  it('m365copilot gives no anchor before today\'s composer has its "+", though the page holds another file input before other buttons', () => {
    // An icon placed beside such a button would stay there once the composer has its toolbar
    const editor = loadComposer('m365copilot', `
      <div>
        <div><div>${readFileSync(fixtureOf('m365copilot'), 'utf8')}</div></div>
        <div><input type="file"></div>
        <div><div><button type="button" id="elsewhere"></button></div></div>
      </div>`);
    const composer = document.querySelector('button')?.parentElement?.parentElement as HTMLElement;
    const toolbar = Array.from(composer.children).slice(1);
    for (const element of toolbar) { element.remove(); }
    const chain = SUPPORTED_PLATFORMS.m365copilot.iconPlacement;

    expect(resolveIconPlacement(editor, chain)).toBeNull();

    composer.append(...toolbar);
    expect(resolveIconPlacement(editor, chain)).toEqual({ index: 0, anchor: toolbar[1].querySelector('button'), relation: 'before' });
  });

  it('m365copilot gives another editor on the page, such as a message being edited, no anchor of today\'s composer', () => {
    const composerEditor = loadComposer('m365copilot', `
      <div>
        ${readFileSync(fixtureOf('m365copilot'), 'utf8')}
        <div><div><div><span><span contenteditable="true" data-lexical-editor="true" role="textbox" id="edited-message"></span></span></div></div></div>
      </div>`);
    const edited = document.getElementById('edited-message') as HTMLElement;

    expect(resolveIconPlacement(edited, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
    expect(resolveIconPlacement(composerEditor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)?.index).toBe(0);
  });

  it('m365copilot gives no anchor on the page a signed-out visitor gets, where the icon stays at the user\'s pick', () => {
    const editor = loadComposer('m365copilot', otherComposer('m365copilot-signed-out.html'));
    expect(editor.id).toBe('unauth-prompt-input');

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
  });

  it('m365copilot still finds the Fluent actions of the composer m365.cloud.microsoft served before its redirect', () => {
    // Reconstructed on 2026-11-11 from the attributes the injector relied on before Phase 2
    document.body.innerHTML = `
      <div class="fai-ChatInput">
        <span id="m365-chat-editor-target-element" data-lexical-editor="true" contenteditable="true" role="combobox"><p><br></p></span>
        <div class="fai-ChatInput__actions"><span><button type="button"></button><button type="submit"></button></span></div>
      </div>`;
    const editor = document.getElementById('m365-chat-editor-target-element') as HTMLElement;

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);

    expect(resolution?.anchor).toBe(document.querySelector('.fai-ChatInput__actions'));
  });

  it('m365copilot still finds the send button of a Fluent composer that has no actions element', () => {
    document.body.innerHTML = `
      <div class="fai-ChatInput">
        <span id="m365-chat-editor-target-element" data-lexical-editor="true" contenteditable="true" role="combobox"><p><br></p></span>
        <span><button type="submit"></button></span>
      </div>`;
    const editor = document.getElementById('m365-chat-editor-target-element') as HTMLElement;

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);

    expect(resolution?.index).toBe(5);
    expect(resolution?.anchor).toBe(document.querySelector('button[type="submit"]'));
  });

  it('m365copilot takes the Fluent composer that holds the actions, not an inner .fai-ChatInput around the editor', () => {
    document.body.innerHTML = `
      <div class="fai-ChatInput">
        <div class="fai-ChatInput"><span id="m365-chat-editor-target-element" data-lexical-editor="true" contenteditable="true" role="combobox"><p><br></p></span></div>
        <div class="fai-ChatInput__actions"><button type="submit"></button></div>
      </div>`;
    const editor = document.getElementById('m365-chat-editor-target-element') as HTMLElement;

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)?.index).toBe(4);
  });

  it('m365copilot places the icon first in the actions of the November 2026 composer, before the dictation button, not in the plus menu\'s div', () => {
    // The plus menu sits in a block div: an icon put after it in there went to a second line under
    // the "+" and widened the composer's first column, which pushed the field (seen live on 2026-11-18)
    const editor = loadComposer('m365copilot', otherComposer(NOVEMBER_2026));
    const plus = document.querySelector('[data-testid="PlusMenuButton"]') as HTMLElement;
    const actions = document.querySelector('.fai-BebopLiteChatInput__actions') as HTMLElement;
    const dictation = actions.firstElementChild;
    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);
    // The first anchor: a toolbar rendered long after the editor still takes the icon, and a pick does not
    expect(resolution?.index).toBe(0);
    const icon = promptsButton();

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    expect(icon.parentElement).toBe(actions);
    expect(icon.nextElementSibling).toBe(dictation);
    expect(plus.parentElement?.contains(icon)).toBe(false);
    // The chain still finds the dictation button, not the icon that now comes before it
    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)?.anchor).toBe(dictation);
  });

  it('m365copilot puts the icon first in the actions of the November 2026 composer that hold no button yet', () => {
    const editor = loadComposer('m365copilot', otherComposer(NOVEMBER_2026));
    const actions = document.querySelector('.fai-BebopLiteChatInput__actions') as HTMLElement;
    actions.replaceChildren();

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);

    expect(resolution).toEqual({ index: 2, anchor: actions, relation: 'inside-start' });
  });

  // One selector list finds the button of either composer: each editor must get its own
  it.each([
    ['today\'s first', false],
    ['the November 2026 one first', true]
  ])('m365copilot gives each editor the button of its own composer when the page holds both, %s, and none to one whose toolbar is not there', (_order, novemberFirst) => {
    const composers = [readFileSync(fixtureOf('m365copilot'), 'utf8'), otherComposer(NOVEMBER_2026)];
    document.body.innerHTML = `<main>${(novemberFirst ? composers.reverse() : composers).map((html) => `<section><div>${html}</div></section>`).join('')}</main>`;
    const chain = SUPPORTED_PLATFORMS.m365copilot.iconPlacement;
    const novemberActions = document.querySelector('.fai-BebopLiteChatInput__actions') as HTMLElement;
    const november = novemberActions.parentElement as HTMLElement;
    const fileInput = document.querySelector('input[type="file"]') as HTMLElement;
    const today = fileInput.parentElement?.parentElement as HTMLElement;
    const editorOf = (composer: HTMLElement) => composer.querySelector('[data-lexical-editor]') as HTMLElement;
    const todayDictation = today.querySelector(':scope > div:last-child > div > button');

    expect(resolveIconPlacement(editorOf(today), chain)).toEqual({ index: 0, anchor: todayDictation, relation: 'before' });
    expect(resolveIconPlacement(editorOf(november), chain)).toEqual({ index: 0, anchor: novemberActions.firstElementChild, relation: 'before' });

    // Its toolbar not rendered yet, only its field (after the November attachments' div): the other
    // composer's button is not its anchor
    const novemberToolbar = Array.from(november.children).slice(2);
    for (const element of novemberToolbar) { element.remove(); }
    expect(resolveIconPlacement(editorOf(november), chain)).toBeNull();
    november.append(...novemberToolbar);
    for (const element of Array.from(today.children).slice(1)) { element.remove(); }
    expect(resolveIconPlacement(editorOf(today), chain)).toBeNull();
  });

  it('m365copilot puts the icon beside the November 2026 plus menu\'s div, on its row, once the actions lose their class', () => {
    document.body.innerHTML = otherComposer(NOVEMBER_2026).replace(' class="fai-BebopLiteChatInput__actions"', '');
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;
    const plusWrapper = document.querySelector('[data-testid="PlusMenuButton"]')?.parentElement as HTMLElement;
    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement);
    expect(resolution).not.toBeNull();
    const icon = document.createElement('button');

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    expect(resolution?.index).toBe(3);
    expect(icon.previousElementSibling).toBe(plusWrapper);
    expect(icon.parentElement).toBe(plusWrapper.parentElement);
  });

  it('m365copilot finds its November 2026 composer still when a capture folds the span around the editor', () => {
    document.body.innerHTML = otherComposer(NOVEMBER_2026).replace('<span></span>', '');
    const wrapper = document.querySelector('[data-lexical-editor]')?.parentElement as HTMLElement;
    wrapper.replaceWith(...Array.from(wrapper.children));
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;
    expect(editor.parentElement?.tagName).toBe('DIV');

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)?.index).toBe(0);
  });

  it('m365copilot gives no anchor once the November 2026 plus menu loses its test id: the icon goes on the editor', () => {
    document.body.innerHTML = otherComposer(NOVEMBER_2026).replace(' data-testid="PlusMenuButton"', '');
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
  });

  it('m365copilot gives another editor on the page, such as a message being edited, no anchor of the November 2026 composer', () => {
    document.body.innerHTML = `
      <div>
        <div><div contenteditable="true" data-lexical-editor="true" role="textbox" id="edited-message"></div></div>
        ${otherComposer(NOVEMBER_2026)}
      </div>`;
    const edited = document.getElementById('edited-message') as HTMLElement;
    const composerEditor = document.querySelector<HTMLElement>('[contenteditable="true"]:not(#edited-message)') as HTMLElement;

    expect(resolveIconPlacement(edited, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
    // The composer's own editor still finds its toolbar
    expect(resolveIconPlacement(composerEditor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)?.index).toBe(0);
  });

  it('m365copilot takes no button of the page outside the composer, such as a dictation button in a header', () => {
    document.body.innerHTML = `
      <div>
        <header><button type="button" aria-label="Start dictation"></button></header>
        <div><div contenteditable="true" data-lexical-editor="true" role="textbox"></div></div>
      </div>`;
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS.m365copilot.iconPlacement)).toBeNull();
  });

  it('gemini places the icon in the trailing actions, before the microphone and outside its wrapper', () => {
    // The microphone's container (.mic-button-container, in the wrapper) is 3rem wide, as wide as
    // the microphone: an icon put next to the microphone overflows past the field's rounded right
    // edge, which clips it (seen live on 2026-11-17)
    const editor = loadComposer('gemini');
    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.gemini.iconPlacement);
    expect(resolution).not.toBeNull();
    const icon = document.createElement('button');

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    const microphone = document.querySelector('.input-buttons-wrapper-bottom');
    expect(icon.parentElement).toBe(document.querySelector('.trailing-actions-wrapper'));
    expect(icon.nextElementSibling).toBe(microphone);
    expect(microphone?.contains(icon)).toBe(false);
  });

  it('gemini puts the icon at the end of the trailing actions once the microphone wrapper is gone', () => {
    document.body.innerHTML = readFileSync(fixtureOf('gemini'), 'utf8').replace('class="input-buttons-wrapper-bottom"', '');
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.gemini.iconPlacement);

    expect(resolution?.anchor).toBe(document.querySelector('.trailing-actions-wrapper'));
    expect(resolution?.relation).toBe('inside-end');
  });

  it('mistral places the icon in the action row, before the voice button\'s wrapper and not in it', () => {
    // The voice button sits alone in a block <div>: an icon put in there stacks above the button
    // and wraps the row (seen live on 2026-11-15 and 2026-11-17)
    const editor = loadComposer('mistral');
    const voice = document.querySelector('button[aria-label*="voice" i]') as HTMLElement;
    const wrapper = voice.parentElement as HTMLElement;
    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.mistral.iconPlacement);
    expect(resolution).not.toBeNull();
    const icon = document.createElement('button');

    placeAtAnchor(icon, resolution as NonNullable<typeof resolution>);

    expect(icon.nextElementSibling).toBe(wrapper);
    expect(icon.parentElement).toBe(wrapper.parentElement);
    expect(wrapper.contains(icon)).toBe(false);
  });

  it('mistral puts the icon before the voice button when it is straight in the action row', () => {
    document.body.innerHTML = `
      <form>
        <div class="ProseMirror" contenteditable="true"></div>
        <div id="row"><button type="button"></button><button aria-label="Voice Mode" type="button"></button></div>
      </form>`;
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]') as HTMLElement;

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.mistral.iconPlacement);

    expect(resolution?.anchor).toBe(document.querySelector('button[aria-label="Voice Mode"]'));
    expect(resolution?.relation).toBe('before');
  });

  it('never takes an anchor outside the composer, such as a message action bar above it', () => {
    const editor = loadComposer('claude');
    const messageBar = document.createElement('div');
    messageBar.innerHTML = '<div data-testid="composer-dictate"></div>';
    document.body.prepend(messageBar);

    const resolution = resolveIconPlacement(editor, SUPPORTED_PLATFORMS.claude.iconPlacement);

    const composer = editor.closest(SUPPORTED_PLATFORMS.claude.iconPlacement?.composer ?? ':not(*)');
    expect(composer).not.toBeNull();
    expect(composer?.contains(resolution?.anchor ?? null)).toBe(true);
    expect(messageBar.contains(resolution?.anchor ?? null)).toBe(false);
  });

  it.each(Object.keys(SUPPORTED_PLATFORMS))('%s gives no anchor for an editor alone on the page', (platformId) => {
    document.body.innerHTML = '<div contenteditable="true" role="textbox"></div>';
    const editor = document.body.firstElementChild as HTMLElement;

    expect(resolveIconPlacement(editor, SUPPORTED_PLATFORMS[platformId].iconPlacement)).toBeNull();
  });
});
