/**
 * The element the user picked on a Custom site, which the Prompts button stands by: which element of the page it
 * is when the site starts (onStart), and which one it is again once the page has rendered it anew (again).
 *
 * The two are not the same question (My-Prompt-Manager-tkl7). As the site starts, the page is all there is to go
 * by, and the element that fits the pick best is taken. A page that renders its toolbar again shows for a moment,
 * or for good, everything but the element picked: there the best fit is a look-alike, the button would go to it,
 * and stay. So an element stands for the one the page took away only when it is new on the page, and is told by
 * what it shows of itself, or stands where that one stood, in a toolbar as whole as it was. When none does, the
 * button waits on the text field.
 *
 * What is remembered of the element is read from the page, held in memory while the site is on, and written nowhere.
 */

import type { CustomSitePositioning } from '../../types';
import { getElementFingerprintGenerator } from '../utils/element-fingerprint';
import { debug } from '../utils/logger';
import { isShown, own } from '../utils/own';

/** What the extension itself puts in the page's body: no part of a toolbar, and there or not at any time */
const OURS = '[data-prompt-library-icon], #mpm-prompt-selector';
/** A click in the Element picker can land on what a button holds, an icon or its text: the button says what it is */
const CONTROL = 'button, [role="button"], a';
const SAYS_WHAT_IT_IS = ['type', 'role', 'name', 'aria-label', 'title', 'placeholder', 'data-testid', 'data-id'];
/** What draws an icon */
const SHAPES = ['d', 'points', 'href', 'src'];

/** More elements than a toolbar and its text field hold: what stands beside the element there says nothing of it */
const TOO_MANY_TO_TELL = 400;

/**
 * A page can answer each placement of the button, which writes on the element, by rendering its toolbar again, on and
 * on. More placements than frames in this time are that: the button leaves such a page alone, on its text field
 */
const TOO_MANY_PLACEMENTS = 20;
const PLACEMENTS_WITHIN_MS = 100;

/** A place among the elements of its tag in its parent, and how many they are */
interface Level {
  parent: Element;
  tagName: string;
  index: number;
  count: number;
}

/** The element the button stood by last, as it was while the page showed it */
interface Stood {
  element: HTMLElement;
  /** The elements of its tag that were on the page beside it: none of them is the picked one, rendered again */
  others: WeakSet<Element>;
  /** Where it stood, from its own parent up: as the page took it away (levels), and as the button was placed by it (first) */
  levels: Level[];
  first: Level[];
  /** What stands beside it, at the lowest level where something does */
  beside: { level: number; told: string | null } | null;
  /** The button or link that holds it, or that it is */
  control: Element | null;
  /** What it shows of itself */
  look: { read: (element: Element) => string; value: string };
  /** In how many of the levels no other element shows the same: Infinity when none on the page does */
  alone: number;
  /**
   * Those that show the same and came while the button stood by it, with the level each is in: another one, or this
   * one rendered again
   */
  came: Map<Element, number>;
}

const alikeByTag = (element: Element): Element[] =>
  Array.from(document.getElementsByTagName(own(element, 'tagName'))).filter((other) => other !== element);

/** How many of the levels, from the lowest, hold none of these elements */
const levelsWithout = (levels: Level[], elements: Element[]): number =>
  elements.length === 0 ? Infinity : levels.findIndex(({ parent }) => elements.some((element) => parent.contains(element)));

/** The levels where it is alone, those that came while the button stood by it counted, but for this one of them */
const aloneOf = ({ alone, came }: Stood, but?: Element): number =>
  Math.min(alone, ...Array.from(came).filter(([element]) => element !== but).map(([, level]) => level));

/** The children of an element, as they were before these changes of the page */
const childrenOf = (parent: Element, changes: MutationRecord[] = []): Element[] => {
  let nodes: Node[] = Array.from(parent.childNodes);
  for (const { target, addedNodes, removedNodes, previousSibling } of [...changes].reverse()) {
    if (target === parent) {
      const added = Array.from(addedNodes);
      nodes = nodes.filter((node) => !added.includes(node));
      nodes.splice(previousSibling ? nodes.indexOf(previousSibling) + 1 : 0, 0, ...Array.from(removedNodes));
    }
  }
  return nodes.filter((node): node is Element => node instanceof Element && !own(node, 'matches')(OURS));
};

const ofTag = (elements: Element[], tagName: string): Element[] => elements.filter((element) => own(element, 'tagName') === tagName);

/** The element's place among the children of its parent */
const placeOf = (element: Element, parent: Element, children: Element[]): Level => {
  const tagName = own(element, 'tagName');
  const alike = ofTag(children, tagName);
  return { parent, tagName, index: alike.indexOf(element), count: alike.length };
};

const attributes = (from: Element, names: string[]): (string | null)[] => names.map((name) => own(from, 'getAttribute')(name));

/** What the button or link holds: its text and its icon */
const contentOf = (control: Element): unknown[] => [
  own(control, 'textContent')?.replace(/\d+/g, '0'),
  Array.from(own(control, 'querySelectorAll')(SHAPES.map((name) => `[${name}]`).join()), (shape) => attributes(shape, SHAPES))
];

/**
 * What an element shows of itself, and the button that holds it: names, labels, text and icon. Not its state
 * (`aria-pressed`, `disabled`), which can differ once it is rendered again. Its id and its classes can as well, so
 * they count only when they tell it from more elements: the id without its numbers, which a framework gives anew
 */
const LOOKS = [[], ['id'], ['class'], ['id', 'class']].map((more) => (element: Element): string => {
  const itself = (from: Element) => [
    attributes(from, SAYS_WHAT_IT_IS),
    attributes(from, more).map((value) => value?.replace(/[a-z0-9]*\d[a-z0-9]*/gi, '0'))
  ];
  const control = own(element, 'closest')(CONTROL);
  return JSON.stringify([itself(element), attributes(element, SHAPES), control && [itself(control), contentOf(control)]]);
});

/** Those of the elements that show the same as this one. A long page has thousands of buttons: few are read in full */
const twinsOf = (element: Element, among: Element[], { read, value }: Stood['look']): Element[] => {
  const names = JSON.stringify(attributes(element, SAYS_WHAT_IT_IS));
  return among.filter((other) => JSON.stringify(attributes(other, SAYS_WHAT_IT_IS)) === names && read(other) === value);
};

/** What stands beside the element among these: each in order, and the buttons and links it holds */
const besideIn = (children: Element[], element: Element): string | null => {
  const others = children.filter((child) => child !== element);
  return others.reduce((sum, other) => sum + own(other, 'getElementsByTagName')('*').length, 0) > TOO_MANY_TO_TELL ? null
    : JSON.stringify(children.map((child) => child === element ? null
      : [child, ...own(child, 'querySelectorAll')(CONTROL)].map((from) =>
          [own(from, 'tagName'), attributes(from, SAYS_WHAT_IT_IS), own(from, 'matches')(CONTROL) && contentOf(from)])));
};

/** From its parent up */
const ancestorsOf = (element: Element): Element[] => {
  const parent = own(element, 'parentElement');
  return parent ? [parent, ...ancestorsOf(parent)] : [];
};

export class PickedElement {
  private stood: Stood | null = null;
  /** The page navigated since: what it renders can be another page, where the element is not */
  private navigated = false;
  /** How many times the button was placed by the element since the timer, which sets it to 0, was started */
  private placements = 0;
  private placementsTimer: number | null = null;
  /** Elements the button could not be placed by: tried once */
  private readonly refused = new WeakSet<Element>();

  /**
   * The element of the page that fits the pick best, by its fingerprint, then by its selector, or null.
   * Throws when the browser cannot read the selector.
   */
  private find(positioning: CustomSitePositioning, field: HTMLElement): HTMLElement | null {
    const { fingerprint, selector } = positioning;
    // PRIORITY 1: Try fingerprint matching (most robust)
    if (fingerprint && typeof fingerprint === 'object' && 'meta' in fingerprint) {
      const found = getElementFingerprintGenerator().findElement(fingerprint, selector, field);
      if (found) {
        debug('Found element using fingerprint matching', { tag: found.tagName, id: found.id, confidence: fingerprint.meta.confidence });
        return found;
      }
      debug('Fingerprint matching failed, trying fallback selector');
    }
    // PRIORITY 2: Try legacy selector as fallback, the text field itself before any other element it matches
    if (!selector) {
      return null;
    }
    const matched = field.matches(selector) ? field : document.querySelector<HTMLElement>(selector);
    debug('Custom positioning reference element looked for by its selector', { selector, found: matched !== null });
    return matched;
  }

  /**
   * The element to stand by as the site starts, or on a new text field: the one that fits the pick best (find),
   * unless it stood beside the picked one, which the page has taken away: that one is another
   */
  onStart(positioning: CustomSitePositioning, field: HTMLElement): HTMLElement | null {
    const found = this.find(positioning, field);
    const away = this.stood && !(this.stood.element.isConnected && isShown(this.stood.element));
    const another = found && away && this.stood?.others.has(found) && !(positioning.selector && found.matches(positioning.selector));
    return another ? null : found;
  }

  /** The button now stands by this element: remembers what tells it, for when the page renders it again */
  standsBy(element: HTMLElement): void {
    const others = alikeByTag(element);
    const { levels, beside } = this.placeOnPage(element);
    // Rendered again: what told it before still does. The page can be rendering the others again too, one toolbar
    // after the other, so those it showed before and has not rendered yet count
    const before = this.stood?.look.read(element) === this.stood?.look.value ? this.stood : null;
    const limit = before ? aloneOf(before, element) : Infinity;
    const part = before?.levels[limit - 1]?.parent;
    const inPart = levels.findIndex(({ parent }) => parent === part) + 1;
    const [first, ...rest] = (before ? [before.look.read] : LOOKS).map((read) => ({ read, value: read(element) }))
      .map((look) => ({ look, alone: levelsWithout(levels, twinsOf(element, others, look)) }));
    const { look, alone } = rest.reduce((best, next) => (next.alone > best.alone ? next : best), first);
    this.navigated = false;
    this.placements++;
    this.placementsTimer ??= window.setTimeout(() => {
      this.placementsTimer = null;
      // Once there are too many, it stays so
      this.placements = this.isPlacedTooOften ? this.placements : 0;
    }, PLACEMENTS_WITHIN_MS);
    this.stood = {
      element, others: new WeakSet(others), levels, first: levels, beside, control: own(element, 'closest')(CONTROL), look,
      alone: Math.min(alone, inPart || limit), came: new Map()
    };
  }

  /**
   * The page takes the element away, or hides it, in these changes. It can have changed since the button stands by
   * it, and what it shows as it goes is what tells it, as the name of a model does. What shows the same and came
   * before these changes cannot be told from it, rendered again, but by its place
   */
  lost(changes: MutationRecord[]): void {
    const { stood } = this;
    if (!stood) {
      return;
    }
    const { element, look, control } = stood;
    const { levels } = Object.assign(stood, this.placeOnPage(element, stood.levels.map(({ parent }) => parent), changes));
    if (own(element, 'closest')(CONTROL) === control && !changes.some(({ target }) => (control ?? element).contains(target))) {
      look.value = look.read(element);
    }
    const added = changes.flatMap(({ addedNodes }) => Array.from(addedNodes));
    const came = twinsOf(element, alikeByTag(element), look).filter((other) => !added.some((node) => node.contains(other)));
    stood.came = new Map(came.map((other) => [other, levelsWithout(levels, [other])]));
  }

  /**
   * The picked element, now that the page shows it again or for the first time, or null while it does not. It can
   * be in a part of the page that is hidden (isShown).
   */
  again(positioning: CustomSitePositioning, field: HTMLElement): HTMLElement | null {
    if (this.isPlacedTooOften) {
      return null;
    }
    let found: HTMLElement | null = null;
    try {
      found = this.stood ? this.renderedAgain(this.stood) : this.renderedLate(positioning, field);
      if (found && this.navigated && this.find(positioning, field) !== found) {
        found = null;
      }
    } catch (err) {
      debug('The element picked for the icon has an invalid selector', { error: String(err) });
    }
    return found && !this.refused.has(found) && !own(found, 'closest')(OURS) ? found : null;
  }

  /** The button could not be placed by this element: again() does not give it any more */
  refuse(element: HTMLElement): void {
    this.refused.add(element);
  }

  /** The content script starts over, as after a navigation inside the page, which can still be rendering */
  startOver(): void {
    this.navigated = true;
    this.forgetPlacements();
  }

  /** The site is turned off, or its pick changes */
  forget(): void {
    this.stood = null;
    this.forgetPlacements();
  }

  private get isPlacedTooOften(): boolean {
    return this.placements > TOO_MANY_PLACEMENTS;
  }

  private forgetPlacements(): void {
    this.placements = 0;
    if (this.placementsTimer !== null) {
      window.clearTimeout(this.placementsTimer);
      this.placementsTimer = null;
    }
  }

  private renderedAgain(stood: Stood): HTMLElement | null {
    const { element, others, levels, first, look, came } = stood;
    const alone = aloneOf(stood);
    if (element.isConnected && isShown(element)) {
      return element;
    }
    // The lowest part of the page around it that the page kept
    const kept = levels.findIndex(({ parent }) => parent.isConnected);
    const inPlace = [levels, first].map((at) => this.atItsPlace(at, kept)).map((at) => (at && at !== element && !others.has(at) ? at : null));
    const isNew = (candidate: Element) => !others.has(candidate) && !came.has(candidate) && (alone === Infinity || levels[kept]?.parent.contains(candidate));
    const alike = (kept < alone ? alikeByTag(element).filter(isNew) : inPlace.filter((candidate) => candidate !== null))
      .filter((candidate) => look.read(candidate) === look.value) as HTMLElement[];
    // Rendered twice, one of them hidden perhaps, for a narrow window: the one the page shows, or the one in its place
    const shown = alike.filter(isShown);
    const [one, another] = shown.length > 0 ? shown : alike;
    const same = another && another !== one ? alike.find((candidate) => inPlace.includes(candidate)) : one;
    // None shows the same: it can show something else now, as Stop in the place of Send, where all beside it is as it was
    const changed = !one && inPlace[0] && this.isBesideTheSame(stood, inPlace[0], kept) ? inPlace[0] : null;
    // The page can also hide the element, and show it again
    return same ?? changed ?? (element.isConnected ? element : null);
  }

  /** Where the element stands on the page, or stood in these parents before these changes */
  private placeOnPage(element: Element, parents = ancestorsOf(element), changes: MutationRecord[] = []): Pick<Stood, 'levels' | 'beside'> {
    let child = element;
    let beside: Stood['beside'] = null;
    const levels = parents.map((parent, level) => {
      const children = childrenOf(parent, changes);
      if (!beside && children.length > 1) {
        beside = { level, told: besideIn(children, child) };
      }
      const place = placeOf(child, parent, children);
      child = parent;
      return place;
    });
    return { levels, beside };
  }

  /** Whether what stands beside this element is what stood beside the picked one, or was nothing in the part that was kept */
  private isBesideTheSame({ beside }: Stood, element: Element, kept: number): boolean {
    if (!beside || beside.level > kept) {
      return beside !== null;
    }
    const child = [element, ...ancestorsOf(element)][beside.level];
    return beside.told !== null && besideIn(childrenOf(ancestorsOf(element)[beside.level]), child) === beside.told;
  }

  /**
   * The element that now stands where the picked one stood in the part of the page that was kept: the same place
   * at each level, among as many elements, so not while a toolbar is rendered in parts
   */
  private atItsPlace(levels: Level[], kept: number): HTMLElement | null {
    let at: Element | undefined = levels[kept]?.parent;
    for (let level = kept; at && level >= 0; level--) {
      const { tagName, index, count } = levels[level];
      const alike = ofTag(childrenOf(at), tagName);
      at = alike.length === count ? alike[index] : undefined;
    }
    return (at as HTMLElement | undefined) ?? null;
  }

  /**
   * The picked element was not on the page as the site started. Of the page it was picked on the pick keeps little,
   * and the element that fits it best can be a look-alike while the page renders: it is taken only when the selector
   * names one element, by what it is and not by its place, and the fingerprint says the same. In a pick made in
   * 2.0.1 or before (`meta.url`), the selector could name several
   */
  private renderedLate(positioning: CustomSitePositioning, field: HTMLElement): HTMLElement | null {
    const { fingerprint, selector } = positioning;
    if (!selector || selector.includes(':nth-') || fingerprint?.meta.url !== undefined) {
      return null;
    }
    const [named, another] = Array.from(document.querySelectorAll<HTMLElement>(selector));
    return named && !another && this.find(positioning, field) === named ? named : null;
  }
}
