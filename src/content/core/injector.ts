/**
 * Prompt Library Injector module
 * 
 * Main orchestration class that manages the prompt library integration.
 * Handles icon injection, prompt selector display, and coordinates between
 * all the modular components.
 */

import { getPlatformByHostname, type IconPlacement } from '../../config/platforms';
import { isHostnameEnabled, onSiteSettingsChanged, type SiteSettings } from '../../services/siteSettings';
import type { CustomSite, PromptIdAsRead } from '../../types/index';
import { PromptSelectorController } from '../selector/controller';
import { loadSelectorFont } from '../selector/font';
import { HeldLetters, startsSearch } from '../selector/heldLetters';
import { editorSettled, endsWithSelectorTrigger, MODIFIER_KEYS, removeTypedTrigger, takesPrompt, takesPromptByKind, textBeforeCaret } from '../selector/inputText';
import { heardOn, replacementOf, slashTargets } from '../selector/loadingField';
import type { SelectorLibrary } from '../selector/selectorData';
import type { InsertionResult, Prompt } from '../types/index';
import { BAR_SEARCH_DEPTH, fitPromptsPill, syncPromptsPillTheme, UIElementFactory } from '../ui/element-factory';
import { EventManager } from '../ui/event-manager';
import { DOMUtils } from '../utils/dom';
import { debug, error, info, isDebugMode, refreshDebugMode, warn } from '../utils/logger';
import { isOrphaned } from '../utils/orphan';
import { isShown } from '../utils/own';
import { getCategories, getPrompts, getSettings, isSiteEnabled } from '../utils/storage';
import { injectCSS } from '../utils/styles';
import { ThemeManager } from '../utils/theme-manager';

import { AnchoredOverlay, INSIDE_CORNER_INSET } from './anchored-overlay';
import { HostGrant } from './host-grant';
import { IconPlacementController, placeAtAnchor, resolveIconPlacement } from './icon-placement';
import { PlatformInsertionManager } from './insertion-manager';
import { PickedElement } from './picked-element';
import { PlacementRepair } from './placement-repair';

export interface InjectorState {
  icon: HTMLElement | null;
  currentTextarea: HTMLElement | null;
  isInitialized: boolean;
  isSiteEnabled: boolean;
  detectionTimeout: number | null;
  mutationObserver: MutationObserver | null;
  spaMonitoringInterval: NodeJS.Timeout | null;
  hostname: string;
  instanceId: string;
  settings: SiteSettings | null;
}

export interface CustomSelectorRetry {
  attempts: number;
  maxAttempts: number;
  baseDelay: number;
  maxDelay: number;
  currentDelay: number;
  timeoutId: number | null;
  selector: string | null;
  positioning: string | null;
}

export interface SPAState {
  lastUrl: string;
  navigationDetected: boolean;
  routeChangeTimeout: number | null;
}

/** How many frames a Prompts button is waited for before it is fitted: about five seconds, for a placement that loads a library first. */
const PLACEMENT_FRAMES = 300;

/** How long, at most, the letters typed after a `//` are held out of the input field while its Prompt selector opens: they show nowhere meanwhile. */
const HOLD_LETTERS_MS = 1000;

export class PromptLibraryInjector {
  private state: InjectorState;
  private eventManager: EventManager;
  private uiFactory: UIElementFactory;
  private selector: PromptSelectorController;
  private platformManager: PlatformInsertionManager;
  private customSelectorRetry: CustomSelectorRetry;
  private spaState: SPAState;
  private selectorCache: Map<string, HTMLElement[]>;
  private lastCacheTime: number;
  private readonly cacheTimeout: number = 2000;
  /** Places the icon on the editor when the Platform's toolbar is not found, and on a custom site's element */
  private readonly overlay: AnchoredOverlay;
  /** Watches the placed icon and asks for a new placement when the Platform removes it */
  private readonly placement: IconPlacementController;
  /** The element the user picked for a built-in Platform whose chain's first anchor is not found, and the placement reports */
  private readonly repair: PlacementRepair;
  /** Whether Chrome holds the grant of this page, at a host the manifest does not list: a host to grant of a Platform, a Custom site */
  private readonly hostGrant: HostGrant;
  /** The element the user picked on a Custom site, on the page and once the page has rendered it again */
  private readonly picked = new PickedElement();
  /** The picked element showed in the wait just read: the placement that follows was asked for by the pick (pickShowsBeside) */
  private pickShowed = false;
  /**
   * Whether the waits of this placement count the picked element showing. Not after a placement
   * asked for by the pick that could not use it: a selector by position (`:nth-of-type`) may
   * match only while the icon is in the bar, and counting it again would place the icon again
   * and again
   */
  private pickCounts = true;
  private iconCleanups: Map<HTMLElement, () => void>;
  /**
   * Themes the Prompts button when the extension's theme is read or changes. The theme manager
   * finds buttons in the page only, and a button being placed asynchronously is not there yet.
   */
  private readonly onThemeChange = (): void => {
    if (this.state.icon) {
      syncPromptsPillTheme(this.state.icon);
    }
  };

  constructor() {
    const hostname = window.location.hostname || '';

    this.state = {
      icon: null,
      currentTextarea: null,
      isInitialized: false,
      isSiteEnabled: false,
      detectionTimeout: null,
      mutationObserver: null,
      spaMonitoringInterval: null,
      hostname,
      instanceId: `prompt-lib-${hostname}-${Date.now().toString()}-${Math.random().toString(36).slice(2, 11)}`,
      settings: null
    };

    // Initialize specialized components
    this.eventManager = new EventManager();
    this.uiFactory = new UIElementFactory(this.state.instanceId);
    this.selector = new PromptSelectorController({
      loadLibrary: () => this.loadSelectorLibrary(),
      insert: (prompt, content, target, asRead) => this.insertSelectedPrompt(prompt, content, target, asRead),
      restore: (text, target) => this.restoreInputText(text, target),
      onOpenChange: (open, trigger) => {
        this.markIconOpen(open, trigger);
        // The button that waited for the end of its use (pickedIsBack) goes by the picked element
        if (!open) {this.lookForPicked();}
      }
    }, (field) => heardOn(field, hostname));

    // Initialize platform manager
    this.platformManager = new PlatformInsertionManager({
      debug: isDebugMode(),
      maxRetries: 3,
      timeout: 5000
    });

    // Enhanced retry system for custom selectors
    this.customSelectorRetry = {
      attempts: 0,
      maxAttempts: 30,
      baseDelay: 250,
      maxDelay: 2000,
      currentDelay: 250,
      timeoutId: null,
      selector: null,
      positioning: null
    };

    // SPA navigation detection. The address is read when its watch starts (setupSPAMonitoring), on a
    // site that is on: on a site turned off the script does not follow the page's address
    // (My-Prompt-Manager-9rq3)
    this.spaState = {
      lastUrl: '',
      navigationDetected: false,
      routeChangeTimeout: null
    };

    // Performance optimization: caching for DOM queries
    this.selectorCache = new Map();
    this.lastCacheTime = 0;

    this.overlay = new AnchoredOverlay();
    this.placement = new IconPlacementController((editor) => {
      this.handleIconLost(editor);
    });
    this.repair = new PlacementRepair(hostname, () => {
      this.handleOverrideChange();
    });
    this.hostGrant = new HostGrant(window.location);

    // Icon cleanup tracking (prevents MutationObserver memory leaks)
    this.iconCleanups = new Map();

    // Note: initialize() is now called externally to handle async site enablement checking
  }

  /**
   * Initializes the prompt library injector
   */
  async initialize(): Promise<void> {
    if (this.state.isInitialized) {return;}

    // Follows the Site settings, and the grant of this page, before reading them: a change
    // made during the read is handled once the start is done, in the order it was made
    this.followSiteSettings();
    this.followHostGrant();
    const started = this.start();
    this.siteChanges = started.catch(() => undefined);
    await started;
  }

  /** Reads the Site settings and starts on the site when it is on, and its host granted */
  private async start(): Promise<void> {
    const teardowns = this.teardowns;
    try {
      debug('Initializing my prompt manager for site', { hostname: this.state.hostname });

      // Load settings and check if site is enabled
      const settings = await getSettings();
      const siteOn = await isSiteEnabled(this.state.hostname);
      // Cleaned up during the reads: the page was left, or a newer start reads them for itself
      if (teardowns !== this.teardowns) {return;}
      this.state.settings = settings;
      // The grant as heard once the reads are done: a revoke heard during them is not undone
      this.state.isSiteEnabled = siteOn && this.hostGrant.granted;

      debug('Site enablement check completed', {
        hostname: this.state.hostname,
        isSiteEnabled: this.state.isSiteEnabled,
        hostGranted: this.hostGrant.granted
      });

      // Set up even on a site that is off: the element picker's selector test reaches the page through it
      this.setupMessageListener();

      // A site that is off waits for a change of the Site settings that turns it on, or for the grant of its host
      if (!this.state.isSiteEnabled) {
        debug('Site is disabled, minimal initialization only (following the Site settings)', { hostname: this.state.hostname });
        // A turn-off read here, as an in-page navigation starts over, reaches no change of the Site
        // settings: it forgets the page's focus as a turn-off does
        this.selector.forgetFocus();
        this.state.isInitialized = true; // Mark as initialized to prevent re-initialization
        return;
      }

      // Full initialization for enabled sites
      try {
        if (!(await this.initializeForEnabledSite())) {return;}
        debug('Full initialization completed, setting isInitialized = true');
        // Set initialization flag after full setup is complete
        this.state.isInitialized = true;
      } catch (enabledSiteErr) {
        error('Error during full initialization for enabled site', enabledSiteErr as Error);
        // Don't reset isInitialized to false, as we still want message listener active
        throw enabledSiteErr;
      }

    } catch (err) {
      error('Error during initialization', err as Error);
      // Only reset isInitialized to false if we haven't set up the message listener
      if (this.state.isSiteEnabled) {
        this.state.isInitialized = false;
      }
      throw err; // Re-throw the error so tests can catch it if needed
    }
  }

  /**
   * Performs full initialization for enabled sites. Resolves to false, with nothing more set up,
   * when a cleanup came while it read storage: the page was left, or a newer start replaced this one.
   */
  private async initializeForEnabledSite(): Promise<boolean> {
    const teardowns = this.teardowns;
    try {
      debug('Performing full initialization for enabled site', { hostname: this.state.hostname });

      // Only now does the page get a listener of its focus: none while the site is off
      this.selector.followFocus();
      // Until the address is watched: nothing answers the reads below once the extension is gone
      this.lookEachSecond(() => { this.standDownIfOrphaned(); });

      // Inject CSS styles
      injectCSS();
      ThemeManager.getInstance().addObserver(this.onThemeChange);
      // The Prompts button is set in the extension's font; without it the system font shows
      void loadSelectorFont();

      // Initialize platform strategies for enabled sites only
      debug('Initializing platform strategies for enabled site');
      await this.platformManager.initializeStrategies();
      if (teardowns !== this.teardowns) {return false;}
      // A built-in Platform may have an element the user picked for the icon while its toolbar is not found
      if (this.platformManager.getIconPlacement()) {
        await this.repair.load();
        if (teardowns !== this.teardowns) {return false;}
      }

      // Setup SPA monitoring for dynamic navigation detection
      this.setupSPAMonitoring();

      // Wait for page to be ready
      if (document.readyState === 'loading') {
        this.eventManager.addTrackedEventListener(document, 'DOMContentLoaded', () => { this.startDetection(); });
      } else {
        this.startDetection();
      }

      debug('Full initialization completed for enabled site', { hostname: this.state.hostname });
      return true;

    } catch (err) {
      error('Error during full initialization', err as Error);
      throw err;
    }
  }

  /**
   * Starts the detection process for text areas and icon injection
   */
  private startDetection(): void {
    // Initial detection
    this.detectAndInjectIcon();

    // For dynamic content loading, retry detection periodically
    const retry = (left: number): void => {
      this.later(() => {
        if (this.state.currentTextarea) {return;}
        this.detectAndInjectIcon();
        if (left > 1) {retry(left - 1);}
      }, 500);
    };
    retry(20);

    // Create mutation observer for dynamic content
    this.state.mutationObserver = new MutationObserver((mutations) => {
      let shouldRedetect = false;
      for (const mutation of mutations) {
        if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
          shouldRedetect = true;
          break;
        }
      }
      if (shouldRedetect) {
        this.detectSoon();
      }
    });

    // Start observing
    this.state.mutationObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    // Also detect on focus events for input elements
    const focusHandler = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target.matches('textarea, div[contenteditable="true"]')) {
        this.detectSoon();
      }
    };
    this.eventManager.addTrackedEventListener(document, 'focusin', focusHandler);

    this.listenForSelectorTrigger();
  }

  /** The page changed, or a field took the focus, since the detection that waits was asked for */
  private detectAgain = false;

  /**
   * Detects 100 ms after a change of the page or a focus. Those that come while that detection
   * waits set none of their own: it reads the page as they left it, and one more detection, 100 ms
   * after it, sees what the page had not laid out yet.
   */
  private detectSoon(): void {
    if (this.state.detectionTimeout !== null) {
      this.detectAgain = true;
      return;
    }
    this.detectAgain = false;
    this.state.detectionTimeout = window.setTimeout(() => {
      this.state.detectionTimeout = null;
      this.detectAndInjectIcon();
      if (this.detectAgain) {
        this.detectSoon();
      }
    }, 100);
  }

  /**
   * What a cleanup stops, beside the listeners the event manager tracks: the timers set with
   * later(), and the listeners of a `//` whose Prompt selector is still opening
   */
  private readonly pending = new Set<() => void>();

  /** setTimeout for a callback that is for the page as it is until the next cleanup, which clears it */
  private later(callback: () => void, delay: number): void {
    const timer = window.setTimeout(() => {
      this.pending.delete(clear);
      callback();
    }, delay);
    const clear = (): void => { window.clearTimeout(timer); };
    this.pending.add(clear);
  }

  /** The `//` being taken out of the field, or whose Prompt selector is still opening */
  private typedOpenings = 0;

  /** Stops what is pending: part of every cleanup */
  private stopPending(): void {
    for (const stop of this.pending) {
      stop();
    }
    this.pending.clear();
  }

  /**
   * Removes the `//` just typed, then opens the Prompt selector once the Platform's editor is done
   * with that removal (`editorSettled`): an editor that finishes later would take the focus back
   * from the selector. A `//` that cannot be removed stays as typed text, and the selector closed:
   * opening over it would leave it in the field when the selector is closed without an Insertion.
   * The removal, the wait, then reading the Library, and React the first time, can take a moment: 40
   * to 110 ms on a live page, when a key can come every 30. The letters typed meanwhile are the search,
   * as those typed once the selector shows: they are held out of the field (heldLetters.ts), for a second
   * at most, and the selector opens on them (My-Prompt-Manager-hlok). A user who does anything else in
   * the field, a space or a slash right after the `//` included, or clicks elsewhere, wants their text or
   * that other field, not a selector that takes the focus from them: the opening is then dropped. So does one
   * who types in another field, a password for one, where the page has moved the focus: nothing typed there
   * is held (My-Prompt-Manager-qxto). A focus moved with nothing typed is looked at as the selector would show
   * (PromptSelectorController.open), since a page can give it back. Dropped, failed or closed by a cleanup, it
   * gives the letters held to the field, before that action has its effect, or once the user is back in it.
   * `removed` is called once the removal is over, whatever its outcome, before the Library is read.
   * `letter` is the key being handled, when that key made the `//` be read (listenForSelectorTrigger).
   */
  private openFromTyping(field: HTMLElement, removed: () => void, letter?: KeyboardEvent): void {
    let dropped = false;
    const teardowns = this.teardowns;
    const page = heardOn(field, this.state.hostname);
    const findReplacement = replacementOf(field, this.state.hostname);
    const letters = new HeldLetters(field, findReplacement, (element) => this.isInputField(element));
    this.typedOpenings++;
    const drop = (reason: string): void => {
      debug('Prompt selector opening dropped while it was loading', { reason });
      dropped = true;
      this.selector.close(false);
      letters.giveBack(this.selector.waiting);
    };
    let holding = true;
    const limit = window.setTimeout(() => {
      holding = false;
      if (letters.text !== '') {
        drop('time limit');
      }
    }, HOLD_LETTERS_MS);
    // A key, a paste, a drop or a composed character in the field or in another one, or a click
    // anywhere: the user's own actions only, which are trusted events
    const onUserAction = (event: Event): void => {
      if (dropped || !event.isTrusted || (event instanceof KeyboardEvent && MODIFIER_KEYS.has(event.key))) {
        return;
      }
      const here = letters.isTypedHere(event);
      if (here && holding && letters.hold(event)) {
        return;
      }
      // In the field, text that comes with no key is only heard to be held with the letters before it. A
      // key on what is no field, a button for one, is not text
      if (here ? event.type !== 'beforeinput' : event.type === 'pointerdown' || letters.isTypedElsewhere(event)) {
        drop(event.type);
      }
    };
    const actions = ['keydown', 'beforeinput', 'paste', 'drop', 'compositionstart', 'pointerdown'] as const;
    const stop = (): void => {
      for (const type of actions) {
        page.removeEventListener(type, onUserAction, true);
      }
      window.clearTimeout(limit);
      // Called by a cleanup and at the end of the opening: counted once
      if (this.pending.delete(stop)) {
        this.typedOpenings--;
      }
      letters.giveBack(this.selector.waiting);
    };
    for (const type of actions) {
      page.addEventListener(type, onUserAction, true);
    }
    if (letter) {
      // Being handled already: the listeners just added do not hear it
      onUserAction(letter);
    }
    // A cleanup takes these listeners away at once, whatever the opening still waits for
    this.pending.add(stop);
    const open = async (): Promise<void> => {
      try {
        if (!(await removeTypedTrigger(field, () => teardowns === this.teardowns))) {
          debug('Could not remove the typed //, the prompt selector stays closed');
          return;
        }
        await editorSettled(field);
        letters.followCaret();
      } finally {
        removed();
      }
      // The site turned off or the injector cleaned up meanwhile: no selector over that page. Nor
      // for a field the Platform replaced, unless it is ChatGPT's loading one (loadingField.ts), or
      // when the Prompts button opened the selector
      if (!dropped && teardowns === this.teardowns && (field.isConnected || findReplacement) && !this.selector.isOpen) {
        await this.selector.open(field, this.state.icon, findReplacement, () => letters.take());
      }
    };
    // Once the selector shows, what the user does is its own business: the listeners go
    open().then(stop, stop);
  }

  /**
   * The input field a `/` was typed in: the one the Prompts button was placed for. Only when that
   * one is out of the page (the Platform has just replaced its input field and the new one is not
   * detected yet) is it the element on the event's path that the Platform's selectors name.
   */
  private triggerField(event: Event): HTMLElement | null {
    const path = event.composedPath();
    const current = this.state.currentTextarea;
    if (current?.isConnected) {
      // The detected field is in the page: a // typed anywhere else (a search box, a rename
      // field) is not for the Prompt selector
      return path.includes(current) ? current : null;
    }
    return path.find((node): node is HTMLElement => node instanceof HTMLElement && this.isInputField(node)) ?? null;
  }

  /** Whether the Platform's selectors name `element` */
  private isInputField(element: HTMLElement): boolean {
    return this.platformManager.getAllSelectors().some((selector) => {
      try {
        return element.matches(selector);
      } catch {
        // A custom site's selector the browser does not parse
        return false;
      }
    });
  }

  /**
   * Opens the Prompt selector when the user types `//` in the input field, at its start or after
   * a space or a line break (so the `//` of a URL opens nothing). The two characters are removed
   * first, as Backspace would, and the rest of the field is left as it is. A field that takes no
   * Prompt keeps its `//`: nothing in it is read.
   */
  private listenForSelectorTrigger(): void {
    // While the // is taken out, and until the reads the slash's other events set have run, those
    // reads do nothing: the // they see is the one being removed, or one that could not be
    let removing = false;
    // The last read a slash set, while it waits. Chrome handles a key that waits before any timer: on a
    // page busy with the slash, the next letter comes first, and the // would be read with it, as text
    let waiting: ((letter?: KeyboardEvent) => void) | null = null;
    const onSlash = (page: EventTarget, event: Event): void => {
      if (this.standDownIfOrphaned() || this.selector.isOpen) {
        return;
      }
      if (waiting && event instanceof KeyboardEvent && event.isTrusted && startsSearch(event)) {
        waiting(event);
        return;
      }
      const field = this.triggerField(event);
      if (!field || page !== heardOn(field, this.state.hostname)) {
        return;
      }
      // An editor that handles typing itself sends no input event: the key is heard as well, and so
      // is the beforeinput event, which an editor that cancels it to write the character itself
      // (Lexical) still lets reach the page
      const typedSlash = event instanceof KeyboardEvent
        ? event.key === '/' && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey
        : event instanceof InputEvent && event.data === '/' && !event.isComposing;
      // A password, a checkbox or a Send button, which a Custom site's selector can name, takes no
      // Prompt: the // stays there, and the field is not read. Nor is a text field locked for now,
      // in which the key writes nothing: it is asked again at the next slash (My-Prompt-Manager-ljuc)
      if (!typedSlash || !takesPrompt(field)) {
        return;
      }
      // Once the Platform has handled the character itself: its editor is then up to date. Each
      // event the slash sends reads the field again. The key of the second slash can be heard
      // before its character is written, and an editor that cancels beforeinput sends no input
      // event after it: only the read set by its beforeinput sees the //. A read that comes
      // after the // was taken out, or after the selector opened, does nothing
      const read = (letter?: KeyboardEvent): void => {
        if (letter && !letter.composedPath().includes(field)) {
          return;
        }
        // By its kind alone, which the page may have changed meanwhile (a password masked again): a
        // field it locks as it hears the character has the // all the same
        const before = field.isConnected && takesPromptByKind(field) ? textBeforeCaret(field) : null;
        if (before === null || !endsWithSelectorTrigger(before) || this.selector.isOpen || removing) {
          return;
        }
        removing = true;
        // Released once the // is out, or could not be, not when the selector shows: a Library that
        // takes long to read does not hold the next //. The reads the slash's other events set come
        // first: a // that stayed is not tried again
        this.openFromTyping(field, () => {
          this.later(() => { removing = false; }, 0);
        }, letter);
      };
      waiting = read;
      this.later(() => {
        if (waiting === read) {
          waiting = null;
        }
        read();
      }, 0);
    };
    // In the capture phase: a Platform's own slash menu (Microsoft 365 Copilot opens one on a /)
    // may stop the slash's events at its editor, before they reach the document
    for (const page of slashTargets(this.state.hostname)) {
      const listener = (event: Event): void => { onSlash(page, event); };
      this.eventManager.addTrackedEventListener(page, 'keydown', listener, true);
      this.eventManager.addTrackedEventListener(page, 'beforeinput', listener, true);
      this.eventManager.addTrackedEventListener(page, 'input', listener, true);
    }
  }

  /** Stops listening for the element picker's selector test; null while the injector does not listen */
  private stopListeningForSelectorTests: (() => void) | null = null;

  /**
   * Sets up the message listener for the element picker's selector test, once: each start calls it,
   * and a listener added at each would answer every test once per start. A full cleanup removes it.
   */
  private setupMessageListener(): void {
    if (this.stopListeningForSelectorTests) {return;}
    debug('Setting up message listener', { hostname: this.state.hostname });

    const listener: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (message: Record<string, unknown>, _sender, sendResponse) => {
      debug('Received message', { action: message.action });

      if (message.action === 'testSelector') {
        const result = this.handleSelectorTest(message as { selector: string; placement: string; offset: { x: number; y: number }; zIndex: number });
        sendResponse(result);
      } else {
        debug('Ignoring unrecognized message', { action: message.action });
        sendResponse({ success: false, error: 'Unknown message action' });
      }
      return true; // Keep message channel open for async response
    };
    chrome.runtime.onMessage.addListener(listener);
    this.stopListeningForSelectorTests = () => { chrome.runtime.onMessage.removeListener(listener); };

    debug('Message listener setup completed');
  }

  /** Stops following the Site settings in storage; null while they are not followed */
  private stopFollowingSiteSettings: (() => void) | null = null;
  /** The changes of the Site settings and of the grant of this host being handled, each after the one before it */
  private siteChanges: Promise<void> = Promise.resolve();
  /** Counts the cleanups: an opening that started before one is not for the page after it. */
  private teardowns = 0;

  /**
   * Follows the Site settings in storage, whoever changes them: the popup, the side panel, Clear
   * All Data, the upgrade of stored data. Each change is handled after the one before it.
   */
  private followSiteSettings(): void {
    if (this.stopFollowingSiteSettings) {return;}
    const stopFollowing = onSiteSettingsChanged((settings) => {
      this.siteChanges = this.siteChanges
        // A change queued before a full cleanup is not for this page any more, nor for the start that
        // follows that cleanup, which reads the Site settings itself
        .then(() => (this.stopFollowingSiteSettings === stopFollowing ? this.handleSiteSettingsChange(settings) : undefined))
        .catch((err: unknown) => {
          error('Failed to handle a change of the Site settings', err as Error);
        });
    });
    this.stopFollowingSiteSettings = stopFollowing;
  }

  /**
   * Follows the grant of this page, at a host the manifest does not list (a host to grant of a
   * Platform, a Custom site), which the service worker tells: a revoke stops the site as when the
   * Site settings turn it off, and nothing starts until the host is granted again, whatever the Site
   * settings say meanwhile; a grant starts it if they have it on. Each change is handled after the
   * ones before it, those of the Site settings included.
   */
  private followHostGrant(): void {
    this.hostGrant.follow(() => {
      // Followed from initialize() until a full cleanup, as the Site settings are
      const following = this.stopFollowingSiteSettings;
      this.siteChanges = this.siteChanges
        // As a change of the Site settings: not one queued before a full cleanup
        .then(() => (this.stopFollowingSiteSettings === following ? this.handleHostGrantChange() : undefined))
        .catch((err: unknown) => {
          error('Failed to handle a change of the grant of this host', err as Error);
        });
    });
  }

  /**
   * Starts on the site when a change turns it on, stops when one turns it off, and starts over when
   * the Custom site of this hostname changes while it is on. A change that leaves both as they were,
   * like the upgrade of stored data, only updates the settings. A host whose grant was revoked
   * stays off.
   */
  private async handleSiteSettingsChange(newSettings: SiteSettings): Promise<void> {
    debug('Site settings changed', { hostname: this.state.hostname });

    // Refresh debug mode cache when settings are updated
    refreshDebugMode();

    const customSiteBefore = this.customSiteOf(this.state.settings);
    this.state.settings = newSettings;
    const wasSiteEnabled = this.state.isSiteEnabled;
    this.state.isSiteEnabled = this.hostGrant.granted && isHostnameEnabled(newSettings, this.state.hostname);

    if (wasSiteEnabled && !this.state.isSiteEnabled) {
      debug('Site disabled, performing partial cleanup', { hostname: this.state.hostname });
      this.partialCleanup();
      // Turned off, it keeps nothing of the page's focus; a start over on the site keeps it
      this.selector.forgetFocus();
    } else if (!wasSiteEnabled && this.state.isSiteEnabled) {
      debug('Site enabled, performing full initialization', { hostname: this.state.hostname });
      await this.startOnEnabledSite();
    } else if (this.state.isSiteEnabled && customSiteBefore !== this.customSiteOf(newSettings)) {
      // Its positioning is read when the site starts
      debug('Custom site changed, starting over', { hostname: this.state.hostname });
      this.partialCleanup();
      await this.startOnEnabledSite();
    } else {
      debug('No site enablement change, updating settings only');
    }
  }

  /**
   * Stops on the site when its host's grant is revoked, as when the Site settings turn it off: the
   * Prompts button, the Prompt selector, `//` and the page's listeners go. Starts on it when the
   * grant comes back and the Site settings, read again, have it on.
   */
  private async handleHostGrantChange(): Promise<void> {
    const teardowns = this.teardowns;
    const granted = this.hostGrant.granted;
    debug('Grant of this host changed', { hostname: this.state.hostname, granted });

    // Read again: a store that cannot be read gives no, as at the start
    const siteOn = granted && await isSiteEnabled(this.state.hostname);
    // Cleaned up during the read: the page was left, or a newer start reads it for itself
    if (teardowns !== this.teardowns) {return;}
    const wasSiteEnabled = this.state.isSiteEnabled;
    this.state.isSiteEnabled = siteOn && this.hostGrant.granted;

    if (wasSiteEnabled && !this.state.isSiteEnabled) {
      debug('Host grant revoked, performing partial cleanup', { hostname: this.state.hostname });
      this.partialCleanup();
      // As on a site turned off: nothing of the page's focus is kept
      this.selector.forgetFocus();
    } else if (!wasSiteEnabled && this.state.isSiteEnabled) {
      debug('Host granted, performing full initialization', { hostname: this.state.hostname });
      await this.startOnEnabledSite();
    }
  }

  /** The Custom site of this hostname as text, to tell whether a change changed it */
  private customSiteOf(settings: SiteSettings | null): string | undefined {
    const site = settings?.customSites.find((custom) => custom.hostname === this.state.hostname);
    return site ? JSON.stringify(site) : undefined;
  }

  /** Full initialization on a site a change turned on, then a detection once the page has settled */
  private async startOnEnabledSite(): Promise<void> {
    // Clear the cache to ensure fresh detection
    this.selectorCache.clear();
    this.lastCacheTime = 0;

    if (!(await this.initializeForEnabledSite())) {return;}

    // Force immediate detection after a short delay to ensure DOM is ready
    this.later(() => {
      this.detectAndInjectIcon();
    }, 100);

    // Also try after a longer delay as fallback
    this.later(() => {
      if (!this.state.icon) {
        this.detectAndInjectIcon();
      }
    }, 500);
  }

  /**
   * Handle selector test request
   */
  private handleSelectorTest(message: { selector: string; placement: string; offset: { x: number; y: number }; zIndex: number }): { success: boolean; error?: string; elementCount?: number } {
    try {
      debug('Testing selector', { selector: message.selector, placement: message.placement });

      // Find all matching elements
      const elements = document.querySelectorAll(message.selector);
      if (elements.length === 0) {
        const errorMsg = `No elements found matching selector "${message.selector}"`;
        warn('Selector test failed - no elements found', { selector: message.selector });
        return { success: false, error: errorMsg };
      }

      // Use the first matching element for positioning test
      const element = elements[0] as HTMLElement;
      const rect = element.getBoundingClientRect();

      // Check if element is visible
      if (rect.width === 0 && rect.height === 0) {
        const errorMsg = `Element found but has zero dimensions (may be hidden)`;
        warn('Selector test - element has zero dimensions', { selector: message.selector });
        return { success: false, error: errorMsg };
      }

      // Create temporary test element to show positioning
      const testElement = document.createElement('div');
      testElement.textContent = `🎯 Test (${String(elements.length)} found)`;
      testElement.style.cssText = `
        position: absolute;
        background: #10b981;
        color: white;
        padding: 6px 12px;
        border-radius: 6px;
        font-size: 13px;
        font-weight: 600;
        z-index: ${String(message.zIndex)};
        pointer-events: none;
        border: 2px solid #059669;
        box-shadow: 0 4px 12px rgba(0,0,0,0.3);
        white-space: nowrap;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
      `;

      // Add the element to DOM first to get proper dimensions
      document.body.appendChild(testElement);

      // Calculate position after element is in DOM
      const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
      const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
      const testElementRect = testElement.getBoundingClientRect();

      switch (message.placement) {
        case 'before':
          testElement.style.top = `${String(rect.top + scrollTop + message.offset.y)}px`;
          testElement.style.left = `${String(rect.left + scrollLeft - testElementRect.width + message.offset.x)}px`;
          break;
        case 'after':
          testElement.style.top = `${String(rect.top + scrollTop + message.offset.y)}px`;
          testElement.style.left = `${String(rect.right + scrollLeft + message.offset.x)}px`;
          break;
        case 'inside-start':
          testElement.style.top = `${String(rect.top + scrollTop + message.offset.y)}px`;
          testElement.style.left = `${String(rect.left + scrollLeft + message.offset.x)}px`;
          break;
        case 'inside-end':
          testElement.style.top = `${String(rect.top + scrollTop + message.offset.y)}px`;
          testElement.style.left = `${String(rect.right + scrollLeft - testElementRect.width + message.offset.x)}px`;
          break;
        default:
          testElement.style.top = `${String(rect.top + scrollTop + message.offset.y)}px`;
          testElement.style.left = `${String(rect.right + scrollLeft + message.offset.x)}px`;
          break;
      }

      // Highlight the target element temporarily
      const originalOutline = element.style.outline;
      const originalTransition = element.style.transition;
      element.style.transition = 'outline 0.2s ease';
      element.style.outline = '3px solid #10b981';

      // Remove highlights after 3 seconds
      setTimeout(() => {
        if (testElement.parentNode) {
          testElement.parentNode.removeChild(testElement);
        }
        // Restore original outline
        element.style.outline = originalOutline;
        element.style.transition = originalTransition;
      }, 3000);

      debug('Selector test successful', { 
        selector: message.selector, 
        elementCount: elements.length,
        placement: message.placement 
      });

      return { 
        success: true, 
        elementCount: elements.length 
      };

    } catch (err) {
      const errorMsg = `Selector test failed: ${err instanceof Error ? err.message : String(err)}`;
      error('Selector test failed', err as Error, { selector: message.selector });
      return { success: false, error: errorMsg };
    }
  }

  /** Calls `look` each second, in place of the look before it. Every clean-up stops it */
  private lookEachSecond(look: () => void): void {
    if (this.state.spaMonitoringInterval) {
      clearInterval(this.state.spaMonitoringInterval as unknown as NodeJS.Timeout);
    }
    this.state.spaMonitoringInterval = setInterval(look, 1000);
  }

  /**
   * Sets up SPA monitoring for navigation detection
   */
  private setupSPAMonitoring(): void {
    // The page's address as the site starts; a cleanup forgets it
    this.spaState.lastUrl = window.location.href;
    // Monitor URL changes for SPA navigation
    const checkUrlChange = () => {
      if (this.standDownIfOrphaned()) {return;}
      const currentUrl = window.location.href;
      if (currentUrl !== this.spaState.lastUrl) {
        this.spaState.lastUrl = currentUrl;
        this.spaState.navigationDetected = true;
        
        // Re-initialize after navigation, unless a cleanup comes first: a start after it reads the
        // page's address itself, and a page that was left starts nothing
        this.later(() => { this.startOver(); }, 1000);
      }
    };

    // Check for URL changes periodically
    this.lookEachSecond(checkUrlChange);

    // Also listen for popstate events
    this.eventManager.addTrackedEventListener(window, 'popstate', checkUrlChange);
  }

  /**
   * Cleans up and starts again after an in-page navigation, once the user is done in the Prompt
   * selector: the clean-up takes it away, with the `//` already out of the field and the Undo of an
   * Insertion (My-Prompt-Manager-0t9z). Until then the injector runs on as it is: it places the
   * Prompts button in a composer the page put in meanwhile.
   */
  private startOver(): void {
    if (this.typedOpenings > 0 || this.selector.isInUse) {
      this.later(() => { this.startOver(); }, 250);
      return;
    }
    this.cleanup();
    this.initialize().catch((err: unknown) => {
      error('Failed to re-initialize after navigation', err as Error);
    });
  }

  /**
   * Detects text areas and injects icons
   */
  private detectAndInjectIcon(): void {
    try {
      if (!this.state.isSiteEnabled) {
        return;
      }

      debug('Starting icon detection');

      const selectors = this.platformManager.getAllSelectors();
      debug('Using selectors for detection', { totalSelectors: selectors.length });

      const textarea = this.findTextareaWithCaching(selectors);

      if (textarea) {
        debug('Textarea found', { tagName: textarea.tagName, id: textarea.id });

        // A new editor, or the same editor whose icon the Platform removed when it re-rendered its
        // composer; while the controller already waits to place it again, this pass stands down
        const needsIcon = textarea !== this.state.currentTextarea || this.placement.isLost(textarea);
        if (needsIcon && !this.placement.isReplacementPending()) {
          this.state.currentTextarea = textarea;
          this.injectIcon(textarea).catch((err: unknown) => {
            error('Icon injection failed', err instanceof Error ? err : new Error(String(err)), {
              component: 'PromptLibraryInjector',
              textareaId: textarea.id,
              textareaTag: textarea.tagName
            });
          });
        }
      } else {
        debug('No textarea found', { selectorsChecked: selectors.length });
      }
    } catch (err) {
      error('Error during icon detection and injection', err as Error);
    }
  }

  /**
   * Finds textarea with caching for performance
   */
  private findTextareaWithCaching(selectors: string[]): HTMLElement | null {
    const now = Date.now();
    const cacheKey = selectors.join(',');

    // Use cache if it's still valid
    if (now - this.lastCacheTime < this.cacheTimeout && this.selectorCache.has(cacheKey)) {
      const cached = this.selectorCache.get(cacheKey);
      if (cached && cached.length > 0) {
        // Return the first visible element
        for (const element of cached) {
          if (this.isElementVisible(element)) {
            return element;
          }
        }
      }
    }

    // Find elements and cache them
    const elements: HTMLElement[] = [];
    for (const selector of selectors) {
      try {
        const found = Array.from(document.querySelectorAll(selector));
        // Elements found, continuing search
        elements.push(...(found as HTMLElement[]));
      } catch (error) {
        warn(`Invalid selector: ${selector}`, { error });
      }
    }

    debug('DOM search completed', {
      selectorsChecked: selectors.length,
      elementsFound: elements.length
    });

    this.selectorCache.set(cacheKey, elements);
    this.lastCacheTime = now;

    // Return the first visible element
    for (const element of elements) {
      if (this.isElementVisible(element)) {
        debug('Found visible textarea element', { tagName: element.tagName });
        return element;
      }
    }

    debug('No visible textarea elements found', { totalElementsFound: elements.length });

    return null;
  }

  /**
   * Checks if an element is visible
   */
  private isElementVisible(element: HTMLElement): boolean {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
           window.getComputedStyle(element).display !== 'none';
  }

  /**
   * Removes all existing prompt library icons from the DOM
   * This prevents duplicate icons after extension reloads
   */
  /** Runs what each icon registered to release (its resize observer), whether or not the icon is still in the page. */
  private runIconCleanups(): void {
    for (const cleanup of this.iconCleanups.values()) {
      try {
        cleanup();
      } catch (err) {
        warn('Icon cleanup failed', { error: err instanceof Error ? err.message : String(err) });
      }
    }
    this.iconCleanups.clear();
  }

  /**
   * Removes every Prompts button from the page, those of earlier instances of the content script
   * included, after releasing what each registered (overlay, resize observer).
   */
  private removeAllExistingIcons(): void {
    try {
      this.runIconCleanups();
      // Remove icons by cleanup class selector (covers all instances). Every icon carries this class,
      // so an icon Floating UI follows is released here, before it leaves the DOM: a later pass would not
      // find it any more and its autoUpdate would keep running on a detached node
      let floatingUICleanedUp = 0;
      const existingIcons = document.querySelectorAll('.prompt-library-cleanup-target');
      existingIcons.forEach(icon => {
        try {
          if (this.overlay.release(icon as HTMLElement)) {
            floatingUICleanedUp++;
          }
          icon.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException && 
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing existing icon', { error: String(error) });
          }
        }
      });

      // Remove icons by data attribute (additional safety)
      const dataIcons = document.querySelectorAll('[data-prompt-library-icon]');
      dataIcons.forEach(icon => {
        try {
          icon.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException && 
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing data icon', { error: String(error) });
          }
        }
      });

      // Remove any floating icons (absolute positioned ones)
      const floatingIcons = document.querySelectorAll('[data-prompt-library-floating]');
      floatingIcons.forEach(icon => {
        try {
          icon.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException && 
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing floating icon', { error: String(error) });
          }
        }
      });

      // Clean up CSS Anchor elements and anchor attributes
      const cssAnchorIcons = document.querySelectorAll('[data-positioning-method="css-anchor"]');
      let cssAnchorCleanedUp = 0;
      cssAnchorIcons.forEach(icon => {
        try {
          // Clean up anchor attributes from reference elements
          const anchors = document.querySelectorAll('[data-mpm-anchor-name]');
          anchors.forEach(anchor => {
            try {
              const anchorName = anchor.getAttribute('data-mpm-anchor-name');
              if (anchorName) {
                // Remove CSS anchor styles
                (anchor as HTMLElement).style.anchorName = '';
                anchor.removeAttribute('data-mpm-anchor-name');
              }
              cssAnchorCleanedUp++;
            } catch (anchorErr) {
              // Silently continue if anchor cleanup fails
              debug('Failed to clean up anchor attributes', { error: String(anchorErr) });
            }
          });
          icon.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException &&
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing CSS Anchor icon', { error: String(error) });
          }
        }
      });

      // Clean up Copilot icon MutationObservers
      const copilotIcons = document.querySelectorAll('.prompt-library-copilot-icon');
      let copilotIconsCleanedUp = 0;
      copilotIcons.forEach(icon => {
        try {
          // Call cleanup function if it exists (disconnects MutationObserver)
          const cleanup = this.iconCleanups.get(icon as HTMLElement);
          if (cleanup && typeof cleanup === 'function') {
            cleanup();
            this.iconCleanups.delete(icon as HTMLElement);
            copilotIconsCleanedUp++;
          }
        } catch (error) {
          // Log unexpected errors during cleanup
          debug('Failed to clean up Copilot icon observer', { error: String(error) });
        }
      });

      // Clean up Floating UI elements and subscriptions (icons without the cleanup class)
      const floatingUIIcons = document.querySelectorAll('[data-positioning-method="floating-ui"]');
      floatingUIIcons.forEach(icon => {
        try {
          // Stop the autoUpdate subscription before the icon goes
          if (this.overlay.release(icon as HTMLElement)) {
            floatingUICleanedUp++;
          }
          icon.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException &&
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing Floating UI icon', { error: String(error) });
          }
        }
      });

      // Also remove any prompt selectors that might be open
      const existingSelectors = document.querySelectorAll('.prompt-library-selector');
      existingSelectors.forEach(selector => {
        try {
          selector.remove();
        } catch (error) {
          // Expected errors: InvalidStateError (already removed), NotFoundError (parent changed)
          if (error instanceof DOMException && 
              (error.name === 'InvalidStateError' || error.name === 'NotFoundError')) {
            // Element was already removed or parent structure changed - continue silently
          } else {
            warn('Unexpected error removing selector', { error: String(error) });
          }
        }
      });

      debug('Removed all existing extension elements from DOM', {
        iconsRemoved: existingIcons.length,
        dataIconsRemoved: dataIcons.length,
        floatingIconsRemoved: floatingIcons.length,
        cssAnchorIconsRemoved: cssAnchorIcons.length,
        cssAnchorCleanedUp,
        copilotIconsCleanedUp,
        floatingUIIconsRemoved: floatingUIIcons.length,
        floatingUICleanedUp,
        selectorsRemoved: existingSelectors.length
      });
    } catch (error) {
      warn('Error during global icon cleanup', { error: String(error) });
    }
  }

  /**
   * Injects the icon near the textarea
   */
  private async injectIcon(textarea: HTMLElement): Promise<void> {
    if (this.standDownIfOrphaned()) {return;}
    try {
      debug('Starting icon injection', { textareaTag: textarea.tagName });

      // Forget the icon being replaced before it leaves the DOM, so its removal is not taken for a loss
      this.placement.reset();
      this.repair.placing();
      this.pickCounts = !this.pickShowed;
      this.pickShowed = false;

      // The icon being replaced may already be out of the DOM (the Platform removed it), where the
      // queries below cannot find it: dispose of it first, with its observer and click listener
      if (this.state.icon) {
        this.disposeIcon(this.state.icon);
      }

      // Remove ALL existing icons from the DOM (not just current instance)
      // This prevents duplicates after extension reloads
      this.removeAllExistingIcons();

      // Clear current instance icon reference
      this.state.icon = null;

      // Create platform-specific icon
      const icon = this.platformManager.createIcon(this.uiFactory);
      if (!icon) {
        warn('Failed to create platform icon');
        return;
      }

      this.state.icon = icon;
      // The selector may be open over the button this one replaces
      this.selector.setTrigger(icon);
      debug('Icon created successfully');

      // Store cleanup function if present (for Copilot icons with MutationObserver)
      const iconWithCleanup = icon as HTMLElement & { __cleanup?: () => void };
      if (iconWithCleanup.__cleanup) {
        this.iconCleanups.set(icon, iconWithCleanup.__cleanup);
        delete iconWithCleanup.__cleanup; // Clean up the property reference
      }

      // Mark icon with identifying attributes for cleanup (using non-conflicting class)
      icon.classList.add('prompt-library-cleanup-target');
      icon.setAttribute('data-prompt-library-icon', 'true');
      icon.setAttribute('data-instance-id', this.state.instanceId);

      // Once it is in the page: the label goes when the Platform's bar has no room for it
      this.fitIconWhenPlaced(icon);

      // Add click handler
      this.eventManager.addTrackedEventListener(icon, 'click', (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.showPromptSelector(textarea);
      });

      // Into the Platform's composer, at the first anchor of its chain that is found there
      const iconPlacement = this.platformManager.getIconPlacement();
      // The element the user picked comes before the chain's later anchors: one of them may show
      // only at times (a send button while the field holds text), and placing the icon there
      // would drop the pick, then leave the icon on the overlay once it goes. Only the anchor the
      // chain was written for takes the icon from a pick on the page
      const resolution = resolveIconPlacement(textarea, iconPlacement);
      if (iconPlacement && (resolution === null || resolution.index > 0) && this.placeAtOverride(icon, textarea)) {
        // A toolbar rendered after its editor: if it shows within the grace period, the icon goes into it
        this.placement.awaitToolbar(() => resolveIconPlacement(textarea, iconPlacement)?.index === 0);
        return;
      }
      const injected = resolution !== null;
      if (resolution) {
        placeAtAnchor(icon, resolution);
        this.placement.track(icon, textarea, 'toolbar', resolution.index);
        if (resolution.index > 0 && this.repair.positioning !== null) {
          // At a later anchor while the picked element is not on the page: it may render late, or
          // come back after a re-render. The pick ends only once the grace period is over without
          // it (or without the chain's first anchor). Meanwhile this tab may still need the pick
          this.repair.report('waiting');
          this.placement.awaitToolbar(
            () => resolveIconPlacement(textarea, iconPlacement)?.index === 0 || this.pickShowsBeside(icon),
            () => { this.repair.report('toolbar', true); }
          );
        } else {
          this.repair.report('toolbar', resolution.index > 0);
        }
      }

      // Check if we have custom positioning configuration (declare outside if block for scope)
      const customConfig = this.platformManager.getCustomSiteConfig();

      // If not injected into container, handle custom positioning or fallback to floating
      if (!injected) {
        let customPositioned = false;

        const positioning = customConfig?.positioning;
        if (positioning) {
          try {
            const referenceElement = this.picked.onStart(positioning, textarea);
            if (referenceElement) {this.picked.standsBy(referenceElement);}
            // In a part of the page that is hidden: the icon waits for it on the text field
            if (referenceElement && !isShown(referenceElement)) {
              await this.placeOnEditor(icon, textarea, iconPlacement);
              return;
            }

            // If we have a reference element, try 4-tier fallback positioning (hybrid approach)
            if (referenceElement) {
              // TIER 0: Try CSS Anchor Positioning (best - native browser API, 71% support)
              // Native CSS positioning for Chrome 125+, Edge 125+, Safari 26+, Opera 111+
              // Zero JavaScript overhead, GPU-accelerated, best performance
              const supportsCSSAnchor = DOMUtils.supportsCSSAnchorPositioning();

              if (supportsCSSAnchor) {
                customPositioned = this.overlay.placeWithCSSAnchor(icon, referenceElement, positioning);
                if (customPositioned) {
                  debug('Icon positioned successfully with CSS Anchor (Tier 0 - Native)', {
                    browser: 'chrome-125+',
                    bundleSaved: '14KB (Floating UI not loaded)'
                  });
                  this.standByPicked(icon, textarea, referenceElement);
                  return; // Exit here - positioning is complete
                } else {
                  debug('CSS Anchor positioning failed, trying Floating UI');
                  // Telemetry: Track fallback from CSS Anchor to Floating UI
                   
                  info('[Telemetry] Positioning fallback', {
                    from: 'css-anchor',
                    fromTier: 0,
                    to: 'floating-ui',
                    toTier: 1,
                    reason: 'css-anchor-failed',
                    url: window.location.hostname
                  });
                }
              }

              // TIER 1: Try Floating UI positioning (fallback for older browsers)
              // Production-grade JS positioning for browsers without CSS Anchor support
              // Works on Chrome 114+, Firefox, older Safari
              // OPTIMIZATION: Only load Floating UI (14KB) when CSS Anchor API is unavailable
              try {
                customPositioned = await this.overlay.placeWithFloatingUI(icon, referenceElement, positioning);
                if (this.dropIfStale(icon, textarea)) {
                  return;
                }
                if (customPositioned) {
                  debug('Icon positioned successfully with Floating UI (Tier 1)', {
                    browser: 'chrome-114-124 or firefox/safari',
                    bundleLoaded: '14KB (Floating UI lazy loaded)'
                  });
                  this.standByPicked(icon, textarea, referenceElement);
                  return; // Exit here - positioning is complete
                }
              } catch (floatingErr) {
                debug('Floating UI positioning failed, trying DOM insertion', { error: String(floatingErr) });
              }

              // TIER 2: Try DOM insertion (fallback for Floating UI failures)
              if (!customPositioned) {
                // Telemetry: Track fallback from Floating UI to DOM insertion
                 
                info('[Telemetry] Positioning fallback', {
                  from: 'floating-ui',
                  fromTier: 1,
                  to: 'dom-insertion',
                  toTier: 2,
                  reason: 'floating-ui-failed',
                  url: window.location.hostname
                });

                customPositioned = customConfig ? this.positionCustomIcon(icon, referenceElement, customConfig) : false;
                if (customPositioned) {
                  debug('Icon positioned successfully with DOM insertion (Tier 2)');
                  this.placement.track(icon, textarea, 'custom');
                  return; // Exit here - positioning is complete
                } else {
                  debug('DOM insertion failed, will try absolute positioning (Tier 3)');
                  // Telemetry: Track fallback from DOM insertion to absolute positioning
                   
                  info('[Telemetry] Positioning fallback', {
                    from: 'dom-insertion',
                    fromTier: 2,
                    to: 'absolute',
                    toTier: 3,
                    reason: 'dom-insertion-failed',
                    url: window.location.hostname
                  });
                }
              }
            }
          } catch (selectorError) {
            warn('Invalid custom selector', { selector: positioning.selector, error: selectorError });
          }
        }

        // If custom positioning failed or wasn't used, try absolute positioning fallback for custom configs
        if (customConfig?.positioning && customConfig.positioning.selector && !customPositioned) {
          warn('DOM insertion failed, using absolute positioning fallback', { 
            placement: customConfig.positioning.placement,
            selector: customConfig.positioning.selector
          });
          
          // Try to find the reference element again for absolute positioning fallback
          const fallbackSelector = customConfig.positioning.selector;
          try {
            const referenceElement = textarea.matches(fallbackSelector) ? 
              textarea : document.querySelector(fallbackSelector);
            
            if (referenceElement) {
              this.positionIconAbsolute(icon, referenceElement as HTMLElement, customConfig);
              document.body.appendChild(icon);
              debug('Icon positioned with absolute fallback');
              this.placement.track(icon, textarea, 'custom');
              return; // Exit here - positioning is complete
            }
          } catch (fallbackError) {
            warn('Absolute positioning fallback also failed', { error: fallbackError });
          }
        }

        // No toolbar and no custom positioning: the icon is anchored on the editor itself
        await this.placeOnEditor(icon, textarea, iconPlacement);
      }

      debug('Icon injection completed', { 
        injected, 
        hasCustomConfig: !!(customConfig?.positioning)
      });

    } catch (err) {
      error('Failed to inject icon', err as Error);
    }
  }

  /**
   * Places the icon on the editor when the Platform's toolbar was not found: anchored inside its
   * bottom-end corner, following scroll and resize. On a built-in Platform (`iconPlacement`, the
   * chain that found nothing) the icon waits there for the toolbar, which a Platform may render
   * after its editor, and goes into it if it shows within the grace period. Still not found after
   * the grace period of IconPlacementController, the toolbar is taken as changed: that is logged as a warning and
   * reported, so Settings offers to place the icon. The icon still goes into the chain's toolbar, or
   * to the element the user picked, if it shows later, and that is reported in place of the overlay.
   */
  private async placeOnEditor(icon: HTMLElement, textarea: HTMLElement, iconPlacement: IconPlacement | undefined): Promise<void> {
    if (!iconPlacement) {
      debug('No anchor chain for this site, the icon is anchored on the editor');
    }

    // Alone on the editor, the Prompts button is its badge only (the stylesheet reads
    // data-prompt-library-floating): a corner of the editor has no room for the label
    UIElementFactory.convertToAbsolutePositioning(icon);
    const button = icon.matches('button') ? icon : icon.querySelector('button');
    button?.classList.add('prompt-library-icon-base');
    icon.setAttribute('data-prompt-library-floating', 'true');

    if (iconPlacement) {
      // Before the overlay is placed, which may wait for Floating UI to load: meanwhile this tab may
      // need the repair, and a Toolbar in another tab must not drop it
      this.repair.report('waiting');
    }
    const method = await this.overlay.place(icon, textarea, { placement: 'inside-bottom-end' });
    if (this.dropIfStale(icon, textarea)) {
      return;
    }
    if (!method) {
      this.placeStatically(icon, textarea);
    }
    this.placement.track(icon, textarea, 'overlay');
    if (iconPlacement) {
      // The element the user picked may render late too: if it shows within the grace period, the
      // icon goes there. While the user has a pick, a later anchor of the chain waits for the end
      // of the grace period: the pick may still render, and comes before it. Once the page has
      // settled without the pick, any anchor of the chain takes the icon
      const toolbarShows = (settled: boolean): boolean => {
        const resolution = resolveIconPlacement(textarea, iconPlacement);
        return resolution !== null && (resolution.index === 0 || settled || this.repair.positioning === null);
      };
      this.placement.awaitToolbar(
        (settled) => toolbarShows(settled) || this.pickShowsBeside(icon),
        () => {
          warn('No anchor of this Platform found in its composer, the icon is anchored on the editor instead', {
            hostname: this.state.hostname
          });
          this.repair.report('overlay');
        },
        // A composer that gets its toolbar, or the element the user picked, later still takes the
        // icon, and the overlay report goes. Only the chain's first anchor counts then: a later one
        // may show only once the draft holds text (a send button), and would move the icon as the
        // user types, then report the Toolbar and drop the repair. So a composer whose usual
        // anchor is a later one (Fluent's actions on m365.cloud.microsoft) is not moved late. The
        // pick is looked for by its selector only: its fingerprint scores every element of its
        // tag, too much to do once a second. A pick whose selector no longer matches is not found
        // late
        { keepWatching: () => resolveIconPlacement(textarea, iconPlacement)?.index === 0 || this.pickShowsBeside(icon, true) }
      );
    } else if (this.platformManager.getCustomSiteConfig()?.positioning) {
      this.placement.awaitToolbar(this.pickedIsBack, undefined, { keepWatching: this.pickedIsBack });
    }
    debug('Icon anchored on the editor', { method: method ?? 'static' });
  }

  /** The icon of a Custom site was just placed by the picked element */
  private standByPicked(icon: HTMLElement, textarea: HTMLElement, element: HTMLElement): void {
    this.placement.track(icon, textarea, 'custom');
    this.placement.standOn(element, this.pickedIsBack, (changes) => {
      this.picked.lost(changes);
      this.overlay.lift(icon);
    });
  }

  /**
   * On a Custom site, whether the page shows the picked element again, or for the first time. An icon the user is
   * using on the text field stays there until they are done: the pointer on it, or its Prompt selector open.
   */
  private readonly pickedIsBack = (): boolean => {
    const { icon, currentTextarea } = this.state;
    const positioning = this.platformManager.getCustomSiteConfig()?.positioning;
    const element = icon && currentTextarea && positioning ? this.picked.again(positioning, currentTextarea) : null;
    if (!icon || !element) {
      return false;
    }
    if (!isShown(element)) {
      this.placement.watchBox(element);
      return false;
    }
    if (this.placement.current?.kind === 'overlay' && icon.matches(':hover')) {
      icon.addEventListener('pointerleave', this.lookForPicked, { once: true });
      return false;
    }
    return !(this.placement.current?.kind === 'overlay' && this.selector.isOpen);
  };

  private readonly lookForPicked = (): void => { this.placement.check(); };

  /**
   * On a Custom site, moves the icon already in the page: by the picked element when the page shows it, else on the
   * text field, shown or not: the icon is there once it shows. It is the same button, so it keeps the focus, the
   * pointer and the Prompt selector it opened.
   */
  private async moveIcon(icon: HTMLElement, textarea: HTMLElement): Promise<void> {
    if (this.standDownIfOrphaned()) {return;}
    this.overlay.lift(icon);
    const positioning = this.platformManager.getCustomSiteConfig()?.positioning;
    const element = positioning ? this.picked.again(positioning, textarea) : null;
    if (positioning && element && isShown(element)) {
      icon.removeAttribute('data-prompt-library-floating');
      this.picked.standsBy(element);
      const method = await this.overlay.place(icon, element, positioning);
      if (this.dropIfStale(icon, textarea)) {return;}
      if (method) {
        this.standByPicked(icon, textarea, element);
        return;
      }
      this.picked.refuse(element);
    }
    await this.placeOnEditor(icon, textarea, undefined);
  }

  /**
   * Places the icon at the element the user picked for this Platform in Settings, when the
   * chain's first anchor is not found. False when there is no such element, or it is not on the page: the icon
   * then goes on the Anchored overlay, and Settings keeps offering to place it.
   */
  private placeAtOverride(icon: HTMLElement, textarea: HTMLElement): boolean {
    const positioning = this.repair.positioning;
    if (!positioning) {
      return false;
    }
    const anchor = this.repair.findAnchor();
    if (!anchor || anchor === icon || icon.contains(anchor)) {
      debug('The element picked for the icon is not on the page');
      return false;
    }
    placeAtAnchor(icon, { index: -1, anchor, relation: positioning.placement });
    this.placement.track(icon, textarea, 'override');
    this.repair.report('override');
    debug('Icon placed at the element picked for this Platform', { relation: positioning.placement });
    return true;
  }

  /**
   * True when the element the user picked is on the page: not the icon itself, nor an element
   * inside it, that the pick's selector may find there
   */
  private pickShowsBeside(icon: HTMLElement, bySelectorOnly = false): boolean {
    if (!this.pickCounts) {
      return false;
    }
    const anchor = this.repair.findAnchor({ bySelectorOnly });
    this.pickShowed = anchor !== null && !icon.contains(anchor);
    return this.pickShowed;
  }

  /** The user picked an element for this Platform, or the pick was dropped: the icon is placed again */
  private handleOverrideChange(): void {
    const editor = this.state.currentTextarea;
    if (!this.state.isSiteEnabled || !editor?.isConnected) {
      return;
    }
    // The chain's first anchor is found in this tab, and comes before the pick: placing again would
    // only put the icon back there. Not at a later anchor of the chain: a pick on the page comes first
    const current = this.placement.current;
    if (current?.kind === 'toolbar' && current.icon.isConnected && current.anchorIndex === 0) {
      return;
    }
    this.injectIcon(editor).catch((err: unknown) => {
      error('Icon placement after a new pick failed', err instanceof Error ? err : new Error(String(err)));
    });
  }

  /**
   * After an await in a placement: the site was disabled, the icon replaced or the editor changed
   * while Floating UI loaded. The stale icon is then disposed of instead of tracked, and true is
   * returned so the caller stops.
   */
  private dropIfStale(icon: HTMLElement, textarea: HTMLElement): boolean {
    const stale = !this.state.isSiteEnabled
      || this.state.icon !== icon
      || this.state.currentTextarea !== textarea;
    if (stale) {
      debug('Placement outdated while it awaited, the icon is dropped');
      this.disposeIcon(icon);
      if (this.state.icon === icon) {
        this.state.icon = null;
      }
    }
    return stale;
  }

  /**
   * Throws one icon away whether or not it is still in the DOM: its Copilot observer, its
   * Anchored overlay, its click listener, then the element itself.
   */
  private disposeIcon(icon: HTMLElement): void {
    const cleanup = this.iconCleanups.get(icon);
    if (cleanup) {
      try {
        cleanup();
      } catch (err) {
        warn('Icon cleanup failed', { error: err instanceof Error ? err.message : String(err) });
      }
      this.iconCleanups.delete(icon);
    }
    this.overlay.release(icon);
    this.eventManager.removeTrackedListeners(icon);
    icon.remove();
  }

  /**
   * Last resort when neither overlay tier could run: the icon is put once at the editor's
   * bottom-end corner and does not follow it afterwards.
   */
  private placeStatically(icon: HTMLElement, textarea: HTMLElement): void {
    warn('Anchored overlay unavailable, the icon is placed once at the editor corner', {
      hostname: this.state.hostname
    });
    if (!icon.parentNode) {
      document.body.appendChild(icon);
    }
    const rect = textarea.getBoundingClientRect();
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
    const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
    icon.style.position = 'absolute';
    icon.style.top = `${String(rect.bottom + scrollTop - icon.offsetHeight - INSIDE_CORNER_INSET)}px`;
    icon.style.left = `${String(rect.right + scrollLeft - icon.offsetWidth - INSIDE_CORNER_INSET)}px`;
    icon.style.zIndex = '999999';
  }

  /**
   * The Platform removed the icon placed for this editor (its composer re-rendered): place it
   * again on the same editor, or look for the editor anew when it went with the icon. On a Custom
   * site the icon is still in the page, and what it stood by is gone, or is back.
   */
  private handleIconLost(editor: HTMLElement): void {
    if (!this.state.isSiteEnabled) {
      return;
    }
    if (editor.isConnected) {
      this.state.currentTextarea = editor;
      const { icon } = this.state;
      const placed = icon?.isConnected && !this.platformManager.getIconPlacement() ? this.moveIcon(icon, editor) : this.injectIcon(editor);
      placed.catch((err: unknown) => {
        error('Icon re-placement failed', err instanceof Error ? err : new Error(String(err)));
      });
      return;
    }
    if (this.state.icon?.isConnected) {
      this.disposeIcon(this.state.icon);
      this.state.icon = null;
    }
    this.state.currentTextarea = null;
    this.selectorCache.clear();
    this.lastCacheTime = 0;
    this.detectAndInjectIcon();
  }

  /**
   * Positions icon using absolute positioning as fallback for custom configs
   */
  private positionIconAbsolute(icon: HTMLElement, referenceElement: HTMLElement, customConfig: CustomSite): void {
    try {
      if (!customConfig.positioning) {
        return;
      }
      
      const { placement, offset = { x: 0, y: 0 }, zIndex = 999999 } = customConfig.positioning;
      
      // Convert icon to use absolute positioning for fallback
      UIElementFactory.convertToAbsolutePositioning(icon);
      
      const rect = referenceElement.getBoundingClientRect();
      const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
      const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;

      icon.style.position = 'absolute';
      icon.style.zIndex = String(zIndex);

      // Calculate position based on placement (original absolute positioning logic)
      let top = rect.top + scrollTop + offset.y;
      let left = rect.left + scrollLeft + offset.x;

      switch (placement) {
        case 'before':
          // Position before (left of) the reference element
          left = rect.left + scrollLeft - icon.offsetWidth + offset.x;
          top = rect.top + scrollTop + offset.y;
          break;
        case 'after':
          // Position after (right of) the reference element
          left = rect.right + scrollLeft + offset.x;
          top = rect.top + scrollTop + offset.y;
          break;
        case 'inside-start':
          // Position at the start (left side) inside the reference element
          left = rect.left + scrollLeft + offset.x;
          top = rect.top + scrollTop + offset.y;
          break;
        case 'inside-end':
          // Position at the end (right side) inside the reference element
          left = rect.right + scrollLeft - icon.offsetWidth + offset.x;
          top = rect.top + scrollTop + offset.y;
          break;
        default:
          warn('Invalid placement value for absolute positioning fallback', { placement });
          return;
      }

      icon.style.top = `${String(top)}px`;
      icon.style.left = `${String(left)}px`;

      debug('Absolute positioning fallback applied', {
        placement,
        offset,
        zIndex,
        calculatedPosition: { top, left }
      });

      // Telemetry: Track positioning method usage
       
      info('[Telemetry] Positioning method used', {
        method: 'absolute',
        tier: 3,
        success: true,
        placement,
        hasOffset: offset.x !== 0 || offset.y !== 0,
        referenceType: referenceElement.tagName.toLowerCase(),
        url: window.location.hostname
      });

    } catch (err) {
      error('Failed to apply absolute positioning fallback', err as Error);

      // Telemetry: Track absolute positioning failure
       
      info('[Telemetry] Positioning method used', {
        method: 'absolute',
        tier: 3,
        success: false,
        error: err instanceof Error ? err.message : String(err),
        url: window.location.hostname
      });
    }
  }

  /**
   * Positions icon using custom positioning configuration with DOM insertion (Tier 2 fallback)
   * Inserts icon directly into DOM based on placement (before, after, inside-start, inside-end)
   */
  private positionCustomIcon(icon: HTMLElement, referenceElement: HTMLElement, customConfig: CustomSite): boolean {
    try {
      if (!customConfig.positioning) {
        return false;
      }
      
      const { placement, offset = { x: 0, y: 0 }, zIndex = 999999 } = customConfig.positioning;
      
      // Convert icon to use relative positioning for DOM insertion
      UIElementFactory.convertToRelativePositioning(icon);
      
      // Apply z-index if needed for layering
      icon.style.zIndex = String(zIndex);
      
      // Apply offset styles if specified
      if (offset.x !== 0 || offset.y !== 0) {
        // Add margin-based offset for DOM-inserted elements
        const marginLeft = offset.x !== 0 ? `${String(offset.x)}px` : '';
        const marginTop = offset.y !== 0 ? `${String(offset.y)}px` : '';
        
        if (marginLeft) {
          icon.style.marginLeft = marginLeft;
        }
        if (marginTop) {
          icon.style.marginTop = marginTop;
        }
      }

      // Insert the icon into the DOM based on placement
      let inserted = false;
      
      switch (placement) {
        case 'before':
          // Insert element before the reference element in the DOM
          inserted = DOMUtils.insertBefore(icon, referenceElement);
          break;
          
        case 'after':
          // Insert element after the reference element in the DOM
          inserted = DOMUtils.insertAfter(icon, referenceElement);
          break;
          
        case 'inside-start':
          // Insert element inside the reference element at the beginning
          inserted = DOMUtils.prependChild(referenceElement, icon);
          break;
          
        case 'inside-end':
          // Insert element inside the reference element at the end
          inserted = DOMUtils.appendChild(referenceElement, icon);
          break;
          
        default:
          warn('Invalid placement value for DOM insertion', { placement });
          return false;
      }

      if (!inserted) {
        warn('Failed to insert icon into DOM with custom positioning', { 
          placement, 
          referenceTag: referenceElement.tagName,
          referenceId: referenceElement.id,
          referenceClass: referenceElement.className
        });
        return false;
      }

      debug('Custom DOM insertion completed successfully', {
        placement,
        offset,
        zIndex,
        referenceElement: {
          tag: referenceElement.tagName,
          id: referenceElement.id,
          class: referenceElement.className
        }
      });

      // Telemetry: Track positioning method usage
       
      info('[Telemetry] Positioning method used', {
        method: 'dom-insertion',
        tier: 2,
        success: true,
        placement,
        hasOffset: offset.x !== 0 || offset.y !== 0,
        referenceType: referenceElement.tagName.toLowerCase(),
        url: window.location.hostname
      });

      return true;
    } catch (err) {
      error('Failed to apply custom DOM insertion', err as Error);
      return false;
    }
  }

  /** Waits for the Prompts button to be in the page (some placements are asynchronous), then themes and fits it. */
  private fitIconWhenPlaced(icon: HTMLElement, attempts = PLACEMENT_FRAMES): void {
    window.requestAnimationFrame(() => {
      if (icon.isConnected) {
        syncPromptsPillTheme(icon);
        fitPromptsPill(icon);
        this.refitIconOnResize(icon);
      } else if (attempts > 0 && this.state.icon === icon) {
        this.fitIconWhenPlaced(icon, attempts - 1);
      }
    });
  }

  /**
   * Fits the Prompts button again when the bar it sits in changes size (the window is resized, a
   * sidebar opens): the label goes when the bar narrows and comes back when there is room again.
   * Fitting ends in the same state for the same bar, so its own class change starts no loop.
   */
  private refitIconOnResize(icon: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      frame ??= window.requestAnimationFrame(() => {
        frame = null;
        if (icon.isConnected) {
          fitPromptsPill(icon);
        }
      });
    });
    // The bar is one of the button's nearest ancestors (fitPromptsPill looks at the same ones)
    let ancestor = icon.parentElement;
    for (let level = 0; ancestor && ancestor !== document.body && level < BAR_SEARCH_DEPTH; level++) {
      observer.observe(ancestor);
      ancestor = ancestor.parentElement;
    }

    const earlier = this.iconCleanups.get(icon);
    this.iconCleanups.set(icon, () => {
      earlier?.();
      observer.disconnect();
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
    });
  }

  /**
   * Opens the Prompt selector over the input field, or closes it when it is open (a second click
   * on the Prompts button).
   */
  showPromptSelector(targetElement: HTMLElement): void {
    debug('Toggling prompt selector', { textareaTag: targetElement.tagName, isOpen: this.selector.isOpen });
    this.selector.toggle(targetElement, this.state.icon);
  }

  /** What the Prompt selector lists: the Prompts and the Categories, read each time it opens. */
  private async loadSelectorLibrary(): Promise<SelectorLibrary> {
    const [prompts, categories] = await Promise.all([getPrompts(), getCategories()]);
    debug('Retrieved prompts for selector', { count: prompts.length });
    return { prompts, categories };
  }

  /** The Prompts button shows whether the selector it opens is open. */
  private markIconOpen(open: boolean, icon: HTMLElement | null): void {
    const button = icon?.matches('button') ? icon : icon?.querySelector('button');
    button?.setAttribute('aria-expanded', String(open));
  }

  /**
   * Inserts the Prompt the user chose, once the selector has closed, and reports the use.
   * Resolves to whether the text arrived: a failed Insertion counts no use.
   */
  private async insertSelectedPrompt(prompt: Prompt, content: string, targetElement: HTMLElement, asRead: PromptIdAsRead): Promise<boolean> {
    try {
      const result = await this.insertPrompt(targetElement, content);

      if (!result.success) {
        warn('[CONTENT] Prompt insertion reported failure', { promptId: prompt.id, error: result.error });
        return false;
      }

      // A field the Platform replaced or removed while it took the text holds no Prompt, whatever
      // the strategy reported: the Insertion failed, and a failed Insertion counts no use
      if (!targetElement.isConnected) {
        warn('[CONTENT] The input field was gone once the prompt was inserted', { promptId: prompt.id });
        return false;
      }

      // The use is reported without being waited for: the confirmation, and the Undo it offers,
      // must not come after the user has gone on typing
      this.reportUse(prompt, asRead);
      return true;
    } catch (err) {
      error('[CONTENT] Error handling prompt selection', err instanceof Error ? err : new Error(String(err)), {
        promptId: prompt.id
      });
      return false;
    }
  }

  /**
   * Tells the background that the Prompt was inserted here: its id, and what the selector's read said of
   * it (`asRead`), as two Prompts can share an id. Never throws, and is not waited for.
   */
  private reportUse(prompt: Prompt, asRead: PromptIdAsRead): void {
    const failed = (reason: unknown): void => {
      debug('[CONTENT] Failed to report prompt usage', {
        promptId: prompt.id,
        error: reason instanceof Error ? reason.message : String(reason)
      });
    };
    try {
      // Get platform name from hostname lookup for accurate analytics
      // Falls back to hostname for custom sites to enable per-site analytics
      const platform = getPlatformByHostname(window.location.hostname)?.id ?? window.location.hostname;

      void Promise.resolve(chrome.runtime.sendMessage({
        type: 'PROMPT_USAGE_INCREMENT',
        data: {
          promptId: prompt.id,
          platform,
          categoryId: prompt.category || null,
          asRead
        }
      })).catch(failed);
    } catch (sendMessageError) {
      failed(sendMessageError);
    }
  }

  /**
   * Undo after an Insertion: the input field takes back the plain text it held before, through the
   * Platform's strategy. The use of the Prompt stays counted.
   */
  private async restoreInputText(text: string, targetElement: HTMLElement): Promise<boolean> {
    try {
      const result = await this.platformManager.restoreText(targetElement, text);
      if (!result.success) {
        warn('[CONTENT] Undo of the insertion reported failure', { error: result.error });
      }
      return result.success;
    } catch (err) {
      error('[CONTENT] Error undoing the insertion', err instanceof Error ? err : new Error(String(err)));
      return false;
    }
  }

  /**
   * Inserts a prompt into the target element
   */
  private async insertPrompt(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      const result = await this.platformManager.insertPrompt(element, content);
      
      if (result.success) {
        debug('Prompt inserted successfully', {
          method: result.method,
          contentLength: content.length
        });
      } else {
        warn('Prompt insertion failed', { error: result.error });
      }
      
      return result;
    } catch (err) {
      error('Error inserting prompt', err instanceof Error ? err : new Error(String(err)));
      return {
        success: false,
        error: 'Insertion failed due to error'
      };
    }
  }

  /**
   * Partial cleanup - removes UI elements on a site turned off, or whose host's grant was revoked,
   * and keeps following the Site settings, the grant and the selector test messages, so a change
   * that turns the site on again starts it
   */
  private partialCleanup(): void {
    this.teardowns++;
    debug('Starting partial cleanup (still following the Site settings)', { instanceId: this.state.instanceId });

    // Clear timeouts and intervals
    this.stopPending();
    if (this.state.detectionTimeout) {
      clearTimeout(this.state.detectionTimeout);
      this.state.detectionTimeout = null;
    }

    if (this.state.spaMonitoringInterval) {
      clearInterval(this.state.spaMonitoringInterval as unknown as NodeJS.Timeout);
      this.state.spaMonitoringInterval = null;
    }
    // The address is no longer followed: its last reading goes
    this.spaState.lastUrl = '';

    if (this.customSelectorRetry.timeoutId) {
      clearTimeout(this.customSelectorRetry.timeoutId as unknown as NodeJS.Timeout);
      this.customSelectorRetry.timeoutId = null;
    }

    if (this.spaState.routeChangeTimeout) {
      clearTimeout(this.spaState.routeChangeTimeout);
      this.spaState.routeChangeTimeout = null;
    }

    // Disconnect mutation observer
    if (this.state.mutationObserver) {
      this.state.mutationObserver.disconnect();
      this.state.mutationObserver = null;
    }

    // Clean up UI elements
    this.placement.reset();
    this.picked.forget();
    this.runIconCleanups();
    ThemeManager.getInstance().removeObserver(this.onThemeChange);
    if (this.state.icon) {
      this.overlay.release(this.state.icon);
      this.state.icon.remove();
      this.state.icon = null;
    }

    this.selector.destroy();

    // Clean up managers (the storage subscription, the grant's listener and the message listener stay)
    this.eventManager.cleanup();
    // A site turned off: an Insertion that waits for the Platform's editor writes nothing. A start over
    // on the site lets it end, as the user asked for it
    this.platformManager.cleanup({ stopWriting: !this.state.isSiteEnabled });

    // Clear caches
    this.selectorCache.clear();

    // Reset state but keep isInitialized true: the injector still follows the Site settings
    this.state.currentTextarea = null;

    debug('Partial cleanup completed (still following the Site settings)', { instanceId: this.state.instanceId });
  }

  /**
   * Cleans up when the extension is gone from under this script (`isOrphaned`), and tells whether it
   * did. The script would not hear its site turned off any more, and would answer `//` and place a
   * Prompts button beside the script of the extension's next version. Asked where the injector acts on
   * the page anyway: at each look at the address, each key heard and each placement of the button. So
   * the listeners go within a second, and no timer runs for it (My-Prompt-Manager-j2vd). A start that
   * reads storage does not look at the address yet: it looks for this alone, each second.
   */
  private standDownIfOrphaned(): boolean {
    if (!isOrphaned()) {return false;}
    debug('The extension is gone from this page, standing down', { instanceId: this.state.instanceId });
    this.cleanup();
    return true;
  }

  /**
   * Cleans up all resources
   */
  cleanup(): void {
    this.teardowns++;
    debug('Starting full cleanup', { instanceId: this.state.instanceId });

    // Clear timeouts and intervals
    this.stopPending();
    if (this.state.detectionTimeout) {
      clearTimeout(this.state.detectionTimeout);
      this.state.detectionTimeout = null;
    }

    if (this.state.spaMonitoringInterval) {
      clearInterval(this.state.spaMonitoringInterval as unknown as NodeJS.Timeout);
      this.state.spaMonitoringInterval = null;
    }
    // The address is no longer followed: its last reading goes
    this.spaState.lastUrl = '';

    if (this.customSelectorRetry.timeoutId) {
      clearTimeout(this.customSelectorRetry.timeoutId as unknown as NodeJS.Timeout);
      this.customSelectorRetry.timeoutId = null;
    }

    if (this.spaState.routeChangeTimeout) {
      clearTimeout(this.spaState.routeChangeTimeout);
      this.spaState.routeChangeTimeout = null;
    }

    // Disconnect mutation observer
    if (this.state.mutationObserver) {
      this.state.mutationObserver.disconnect();
      this.state.mutationObserver = null;
    }

    // Clean up UI elements (including all Floating UI icons with cleanup functions). An orphaned script
    // takes its own button only, below: another one is of the script that replaced it
    this.placement.reset();
    this.picked.startOver();
    if (!isOrphaned()) {
      this.removeAllExistingIcons();
    }

    this.runIconCleanups();
    ThemeManager.getInstance().removeObserver(this.onThemeChange);
    if (this.state.icon) {
      this.overlay.release(this.state.icon);
      this.state.icon.remove();
      this.state.icon = null;
    }

    this.selector.destroy();

    // Clean up managers
    this.eventManager.cleanup();
    // The page is left: shown again from the back/forward cache, it gets no Prompt that waited to be
    // written. An in-page navigation waits for that Prompt before it cleans up (startOver)
    this.platformManager.cleanup({ stopWriting: true });

    // Clear caches
    this.selectorCache.clear();

    this.repair.dispose();
    // The next start sets both up again: a page the injector left answers no selector test. In an
    // orphaned script they went with the extension, and `chrome.runtime` and `chrome.storage` with them
    if (!isOrphaned()) {
      this.stopListeningForSelectorTests?.();
      this.stopFollowingSiteSettings?.();
    }
    this.stopListeningForSelectorTests = null;
    this.stopFollowingSiteSettings = null;
    this.hostGrant.stop();

    // Reset state
    this.state.isInitialized = false;
    this.state.currentTextarea = null;

    debug('Full cleanup completed', { instanceId: this.state.instanceId });
  }
}
