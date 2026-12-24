/**
 * Platform Insertion Manager module
 * 
 * Provides a backward compatibility layer for the platform insertion system.
 * This class wraps the PlatformManager and provides the interface expected
 * by the legacy code while using the improved modular architecture.
 */

import type { IconPlacement } from '../../config/platforms';
import type { CustomSite } from '../../types/index';
import { PlatformManager } from '../platforms/platform-manager';
import type { InsertionResult } from '../types/index';
import type { UIElementFactory } from '../ui/element-factory';
import { debug, warn } from '../utils/logger';

export class PlatformInsertionManager {
  private options: Required<Record<string, unknown>>;
  private platformManager: PlatformManager;

  constructor(options: Record<string, unknown> = {}) {
    const debugMode = typeof options.debug === 'boolean' ? options.debug : false;
    const timeout = typeof options.timeout === 'number' ? options.timeout : 5000;
    const retries = typeof options.retries === 'number' ? options.retries : 3;
    
    this.options = {
      debug: debugMode,
      timeout,
      retries,
      ...options
    };
    
    // Initialize the platform manager with compatible options
    this.platformManager = new PlatformManager({
      enableDebugLogging: Boolean(this.options.debug),
      maxRetries: Number(this.options.retries),
      timeout: Number(this.options.timeout)
    });
    
    debug('PlatformInsertionManager initialized with strategy pattern');
  }

  /**
   * Inserts content using the strategy pattern
   * @param content - Content to insert
   * @param options - Insertion options (legacy parameter for backward compatibility)
   * @returns Promise<InsertionResult> Result of insertion attempt
   */
  insertContent(content: string, options: { element?: HTMLElement } = {}): Promise<InsertionResult> {
    if (!options.element) {
      return Promise.resolve({
        success: false,
        error: 'No target element provided'
      });
    }

    return this.platformManager.insertContent(options.element, content);
  }

  /**
   * Inserts prompt content into the specified element
   * @param element - Target element for insertion
   * @param content - Content to insert
   * @returns Promise<InsertionResult> Result of insertion attempt
   */
  insertPrompt(element: HTMLElement, content: string): Promise<InsertionResult> {
    return this.platformManager.insertContent(element, content);
  }

  /**
   * Puts `text` back as the whole content of the input field: Undo after an Insertion
   * @param element - The input field
   * @param text - The plain text the field held before the Insertion
   * @returns Promise<InsertionResult> Result of the attempt
   */
  restoreText(element: HTMLElement, text: string): Promise<InsertionResult> {
    return this.platformManager.restoreContent(element, text);
  }

  /**
   * Gets all available selectors from the platform manager
   * @returns string[] Array of CSS selectors
   */
  getAllSelectors(): string[] {
    return this.platformManager.getAllSelectors();
  }

  /**
   * Where the icon goes in the active Platform's composer
   * @returns The anchor chain, or undefined on a custom site or a disabled one
   */
  getIconPlacement(): IconPlacement | undefined {
    return this.platformManager.getIconPlacement();
  }

  /**
   * Creates platform-specific icon using the platform manager
   * @param uiFactory - UI factory instance
   * @returns HTMLElement Platform icon
   */
  createIcon(uiFactory: UIElementFactory): HTMLElement | null {
    return this.platformManager.createIcon(uiFactory);
  }

  /**
   * Gets the active strategy from the platform manager
   * @returns PlatformStrategy|null Active strategy
   */
  getActiveStrategy() {
    return this.platformManager.getActiveStrategy();
  }

  /**
   * Gets all loaded strategies from the platform manager
   * @returns Array of loaded strategies
   */
  getStrategies() {
    return this.platformManager.getStrategies();
  }

  /**
   * Initialize platform strategies (lazy loading)
   */
  async initializeStrategies(): Promise<void> {
    await this.platformManager.initializeStrategies();
  }

  /**
   * Re-initializes the platform manager (useful when re-enabling a site)
   */
  async reinitialize(): Promise<void> {
    try {
      await this.platformManager.reinitialize();
      debug('PlatformInsertionManager re-initialization completed');
    } catch (error) {
      warn('Error during platform manager re-initialization', { error });
    }
  }

  /**
   * Gets the custom site configuration from platform manager
   * @returns Custom site configuration or null if not found
   */
  getCustomSiteConfig(): CustomSite | null {
    return this.platformManager.getCustomSiteConfig();
  }

  /**
   * Cleans up resources and platform manager
   * @param stopWriting - An Insertion still waiting for the Platform's editor writes nothing
   */
  cleanup({ stopWriting = false }: { stopWriting?: boolean } = {}): void {
    try {
      this.platformManager.cleanup({ stopWriting });
    } catch (error) {
      warn('Error during platform manager cleanup', { error });
    }
    
    debug('PlatformInsertionManager cleanup completed');
  }
}