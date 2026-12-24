/**
 * Microsoft Copilot Platform Strategy module
 *
 * Microsoft Copilot, at copilot.microsoft.com, and at copilot.com, where copilot.microsoft.com now
 * redirects (HTTP 301, seen on 2026-11-25) and where the extension runs once the user grants the
 * host (ticket My-Prompt-Manager-1c88, COPILOT_REDIRECT_HOSTNAME). Handles its textarea, with
 * React-specific events so that React's state follows.
 */

import { getPlatformByHostname, getPlatformById } from '../../config/platforms';
import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';

import { ReactPlatformStrategy } from './react-platform-strategy';

export class CopilotStrategy extends ReactPlatformStrategy {
  constructor(hostname?: string) {
    const platform = getPlatformById('copilot');

    super('copilot', 80, {
      selectors: platform?.selectors || [
        'textarea[data-testid="composer-input"]',
        'textarea#userInput',
        'textarea[placeholder*="Message"]',
        'textarea[placeholder*="Copilot"]'
      ],
      priority: 80
    }, hostname);
  }

  /**
   * Determines if this strategy can handle the element
   * Handles textarea elements on every host of Copilot
   */
  canHandle(element: HTMLElement): boolean {
    return getPlatformByHostname(this.hostname)?.id === 'copilot' && element.tagName === 'TEXTAREA';
  }

  /**
   * Inserts content using React-compatible methods
   * Uses native property setter to trigger React state updates
   */
  async insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      const validation = this.validateContent(content);
      if (!validation.valid) {
        return await Promise.resolve({
          success: false,
          error: validation.error
        });
      }

      // Insert using shared React textarea method
      // We use "Copilot React" for success logs but catch errors for custom error logging
      return await this.insertIntoReactTextarea(
        element as HTMLTextAreaElement,
        content,
        'Copilot React',
        'copilot-react'
      );
    } catch (error) {
      // Custom error logging to match expected test format
      this._warn('React insertion failed', error as Error);
      return await Promise.resolve({ success: false, error: (error as Error).message });
    }
  }

  /**
   * Gets selectors for finding Copilot input elements
   */
  getSelectors(): string[] {
    return this.config?.selectors || [];
  }

  /**
   * Creates Copilot-specific icon using the UI factory
   */
  createIcon(uiFactory: UIElementFactory): HTMLElement | null {
    const { element, cleanup } = uiFactory.createCopilotIcon();
    // Store cleanup function on element for later retrieval by injector
    (element as HTMLElement & { __cleanup?: () => void }).__cleanup = cleanup;
    return element;
  }
}
