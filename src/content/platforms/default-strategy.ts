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
   * Inserts content where the caret of the input field is: into a textarea or an input that takes
   * a Prompt (takesPrompt) through its value, into any editable element through the editing
   * command. Any other element takes no text, and the Insertion fails, the element left as it
   * was, its focus included: a success there would count a use for nothing inserted
   */
  insert(element: HTMLElement, content: string): Promise<InsertionResult> {
    try {
      // Handle different element types with basic insertion. By instance, as the base restore()
      // tells them apart on the same element when Undo puts the text back
      if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
        // On a Custom site the input field can be the element the user picked, a Send button too.
        // A button, a checkbox or a hidden value holds no text the user typed, a password field
        // holds a masked credential, and a disabled or read-only field takes no typing
        // (PROMPT_INPUT_TYPES and takesPrompt in base-strategy.ts)
        if (!PlatformStrategy.takesPrompt(element)) {
          this._warn('The input field takes no Prompt: not a text type, a password, disabled or read-only', {
            type: element.type,
            disabled: element.matches(':disabled'),
            readOnly: element.readOnly
          });
          return Promise.resolve({ success: false, error: 'The input field holds no editable text' });
        }
        element.focus();
        // Asked again: the page's own focus handler can make the field read-only or disable it
        if (!PlatformStrategy.takesPrompt(element)) {
          this._warn('The page locked the input field when it took the focus');
          return Promise.resolve({ success: false, error: 'The input field holds no editable text' });
        }
        // An <input> takes no Prompt it would not keep as it is (a line break in it), and a page
        // whose own handler rewrote the value did not take the text
        if (!this.insertIntoTextControl(element, content)) {
          return Promise.resolve({ success: false, error: 'The input field did not keep the text' });
        }
      } else if (element.isContentEditable || element.getAttribute('contenteditable') === 'true') {
        element.focus();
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