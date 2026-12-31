import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * The longest a wait on the Prompt editor's way out lasts. From "Saved" that way holds two timers:
 * MOTION.savedPause (620 ms) until the editor closes, which calls PromptEditor's onClose and shows the save's
 * Notification or Error Loading Data (up to 667 ms measured), then MOTION.sheetOut (340 ms) until its sheet unmounts
 * (up to 387 ms on its own). A wait for the sheet that holds both took 925 to 1,027 ms at loads of 3 to 200 on 10
 * cores, so Testing Library's default of 1 s could give up 8 to 11 ms before the sheet left
 * (My-Prompt-Manager-sq2i). One that holds either gave up just before its end too once the worker was stopped for
 * 1.2 s (My-Prompt-Manager-ed9v). 3 s still fails an editor that never leaves before Vitest's 5 s for the test,
 * unless the test has spent 2 s before the wait: give that one a longer limit of its own.
 *
 * These waits do not hold how long either timer lasts: the tests of PromptEditor.test.tsx and
 * App.navigation.test.tsx on a fake clock do.
 */
export const EDITOR_LEAVES = { timeout: 3000 };

/** Waits, on real timers, for the editor's sheet to unmount; at once when it is not there */
export const waitForEditorToLeave = (): Promise<void> =>
  waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, EDITOR_LEAVES);
