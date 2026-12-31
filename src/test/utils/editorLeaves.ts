import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * The longest a wait for the Prompt editor to leave lasts. From "Saved" it holds two timers, MOTION.savedPause
 * (620 ms) until the editor closes, then MOTION.sheetOut (340 ms) until its sheet unmounts: 925 to 1,027 ms
 * measured at loads of 3 to 200 on 10 cores, so Testing Library's default of 1 s could give up 8 to 11 ms before
 * the sheet left (My-Prompt-Manager-sq2i). A wait that holds one of the two, Error Loading Data after Save (up to
 * 650 ms) or the sheet once the editor has closed (up to 362 ms), gave up as it left too once the worker was
 * stopped for 1.2 s (My-Prompt-Manager-ed9v). 3 s still fails an editor that never leaves before Vitest's 5 s for
 * the test.
 */
export const EDITOR_LEAVES = { timeout: 3000 };

/** Waits, on real timers, for the editor's sheet to unmount; at once when it is not there */
export const waitForEditorToLeave = (): Promise<void> =>
  waitFor(() => { expect(screen.queryByTestId('editor-sheet')).not.toBeInTheDocument(); }, EDITOR_LEAVES);
