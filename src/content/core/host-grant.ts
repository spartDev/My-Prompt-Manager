/**
 * Whether Chrome holds the grant of this page's host, at a host to grant of a Platform: copilot.com
 * for Copilot, copilot.cloud.microsoft for Microsoft 365 Copilot (hostsToGrant of
 * src/config/platforms.ts). The user grants each from the Site settings, through the optional host
 * permission, and the service worker gives this content script to those hosts only once granted
 * (src/services/hostGrants.ts, tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b).
 *
 * Chrome leaves the content script in a page when the grant is revoked, so the service worker tells
 * it (HostGrantChangedMessage) after every change of the permissions, and it stops as when the Site
 * settings turn its site off, until the host is granted again. A revoke that came between the
 * injection and the listener reached no one: the content script asks once it listens
 * (HostGrantQuestion).
 *
 * At any other host the grant is held: the manifest's host_permissions, or the grant of a Custom
 * site, which its own switch follows.
 *
 * Types only from services/hostGrants: a value imported from it would add a chunk to the content
 * script that `web_accessible_resources` does not list, and the content script would load on no
 * Custom site.
 */

import { isHostToGrant } from '../../config/platforms';
import type { HostGrantAnswer, HostGrantChangedMessage, HostGrantQuestion } from '../../services/hostGrants';
import { debug, warn } from '../utils/logger';
import { isOrphaned } from '../utils/orphan';

/** Whether a runtime message is the service worker's HostGrantChangedMessage */
function isHostGrantChanged(message: unknown): message is HostGrantChangedMessage {
  return typeof message === 'object' && message !== null
    && (message as { type?: unknown }).type === 'HOST_GRANT_CHANGED'
    && typeof (message as { granted?: unknown }).granted === 'boolean';
}

/** Whether an answer to HostGrantQuestion says whether the host is granted: not an error, not nothing */
function tellsGrant(answer: unknown): answer is Extract<HostGrantAnswer, { granted: boolean }> {
  return typeof answer === 'object' && answer !== null && typeof (answer as { granted?: unknown }).granted === 'boolean';
}

export class HostGrant {
  private readonly hostname: string;
  /** Whether Chrome holds the grant, as last heard. Held at first: the service worker injects only then */
  private held = true;
  /** How many HostGrantChangedMessage this page heard: an answer to a question asked before one is older than it */
  private heard = 0;
  /** How many questions were asked: only the answer to the last one counts */
  private asked = 0;
  private listener: ((message: unknown) => undefined) | null = null;

  constructor(hostname: string) {
    this.hostname = hostname;
  }

  /** Whether the extension may run at this host: Chrome holds its grant, as last heard */
  get granted(): boolean {
    return this.held;
  }

  /**
   * At a host to grant, listens for HostGrantChangedMessage, then asks the service worker whether
   * the host is granted (HostGrantQuestion). `onChange` is called each time the grant heard turns,
   * after `granted` has changed. A message heard after the question was asked is newer than its
   * answer, which then changes nothing; an error, or no answer, keeps the grant as it is. Nothing at
   * another host, and nothing more while it follows already.
   */
  follow(onChange: () => void): void {
    if (this.listener || !isHostToGrant(this.hostname)) {
      return;
    }
    const listener = (message: unknown): undefined => {
      if (isHostGrantChanged(message)) {
        this.heard += 1;
        debug('Host grant changed', { hostname: this.hostname, granted: message.granted });
        this.hear(message.granted, onChange);
      }
      // No answer: the service worker waits for none
      return undefined;
    };
    // Registered before the question is sent, as the contract of HostGrantQuestion says
    chrome.runtime.onMessage.addListener(listener);
    this.listener = listener;
    this.ask(onChange);
  }

  /**
   * Stops following: no message and no answer reach `onChange` after it. The grant heard last stays. In an
   * orphaned script the listener went with the extension, and `chrome.runtime` with it
   */
  stop(): void {
    if (this.listener && !isOrphaned()) {
      chrome.runtime.onMessage.removeListener(this.listener);
    }
    this.listener = null;
  }

  private ask(onChange: () => void): void {
    this.asked += 1;
    const question = this.asked;
    const heardBefore = this.heard;
    const message: HostGrantQuestion = { type: 'GET_HOST_GRANT' };
    chrome.runtime.sendMessage(message).then(
      (answer: unknown) => {
        if (!this.listener || question !== this.asked || heardBefore !== this.heard) {
          return;
        }
        if (tellsGrant(answer)) {
          this.hear(answer.granted, onChange);
        } else {
          warn('The service worker could not tell whether this host is granted', { hostname: this.hostname, answer });
        }
      },
      (err: unknown) => {
        warn('Could not ask the service worker whether this host is granted', {
          hostname: this.hostname,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    );
  }

  private hear(granted: boolean, onChange: () => void): void {
    if (granted === this.held) {
      return;
    }
    this.held = granted;
    onChange();
  }
}
