/**
 * Default Platform Strategy module
 * 
 * Fallback strategy for unknown platforms or generic input elements
 * Provides basic insertion functionality that works with most standard inputs
 */

import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';

import { PlatformStrategy } from './base-strategy';

export class DefaultStrategy extends PlatformStrategy {
  constructor(hostname?: string) {
    super('default', 0, {
      selectors: [
        'textarea',
        'input[type="text"]',
        'div[contenteditable="true"]',
        '[role="textbox"]'
      ],
      priority: 0
    }, hostname);
  }

  /**
   * Always returns true as this is the fallback strategy
   */
  canHandle(_element: HTMLElement): boolean {
    return true; // Always can handle as fallback
  }

  /**
   * Inserts content where the caret of the input field is: into a textarea or an input through
   * its value, into any editable element through the editing command. An element that is neither
   * takes no text, and the Insertion fails: a success there would count a use for nothing inserted
   */
  insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      element.focus();

      // Handle different element types with basic insertion
      if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') {
        // A page whose own handler rewrote the value did not take the text
        if (!this.insertIntoTextControl(element as HTMLInputElement | HTMLTextAreaElement, content)) {
          return Promise.resolve({ success: false, error: 'The input field did not keep the text' });
        }
      } else if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
        // Every editable element, contenteditable="plaintext-only" included, whose contentEditable
        // reads 'plaintext-only', not 'true': the test of the base restore() and of the
        // add-platform skill. Through the editing command, so an editor behind the field keeps the
        // line breaks
        const result = this.insertEditableText(element, content, 'default');
        if (!result.success) {
          return Promise.resolve(result);
        }
      } else {
        this._warn('The element holds no editable text', { tagName: element.tagName });
        return Promise.resolve({ success: false, error: 'The input field holds no editable text' });
      }

      this._debug('Default insertion successful');
      return Promise.resolve({ success: true, method: 'default' });
    } catch (error) {
      this._error('Default insertion failed', error as Error);
      return Promise.resolve({ success: false, error: (error as Error).message });
    }
  }

  /**
   * Gets generic selectors for finding input elements
   */
  getSelectors(): string[] {
    return this.config?.selectors || [];
  }

  /**
   * Uses default floating icon
   */
  createIcon(uiFactory: UIElementFactory): HTMLElement | null {
    return uiFactory.createFloatingIcon();
  }
}