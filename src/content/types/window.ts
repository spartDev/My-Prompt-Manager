/**
 * Globals the content script puts on `window`
 *
 * Declared here, not in the content entry (src/content/index.ts), so every
 * module that reads them sees the declaration through ./index, including the
 * modules tsconfig.node.json checks without the entry.
 */

import type { debug, error, info, warn } from '../utils/logger';

export interface PromptLibraryDebugApi {
  /**
   * The running PromptLibraryInjector, typed as object: naming the class here
   * would pull the injector's whole module tree into tsconfig.node.json's check.
   */
  getInstance: () => object | null;
  isInitialized: () => boolean;
  reinitialize: () => void;
  cleanup: () => void;
  getLogger: () => {
    error: typeof error;
    warn: typeof warn;
    info: typeof info;
    debug: typeof debug;
  };
}

declare global {
  interface Window {
    __promptLibraryInjected?: boolean;
    __promptLibraryDebug?: PromptLibraryDebugApi;
  }
}
