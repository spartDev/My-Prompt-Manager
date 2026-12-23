// @vitest-environment node
/**
 * The files Tailwind scans for src/popup.css, the stylesheet of the popup, the side panel and Analytics.
 * Tailwind writes a rule for every class name it finds in them, so each file it scanned outside src/ put
 * the classes it names into the extension: a utility named in docs/DESIGN_GUIDELINES.md added a rule
 * outside forced colors (My-Prompt-Manager-7uyq). The test runs on popup.css the PostCSS plugin the build
 * uses (`@tailwindcss/postcss`, which postcss.config.js names), from the repository root as the build
 * runs, and reads the files the plugin reports it read. It names no class itself: under src/, it is
 * scanned too.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import tailwindcss from '@tailwindcss/postcss';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../..');
const POPUP_CSS = path.join(ROOT, 'src/popup.css');

/** The files `@tailwindcss/postcss` reads for popup.css, relative to the repository */
async function filesReadForPopupCss(): Promise<string[]> {
  // `base` is where Tailwind's automatic detection starts unless popup.css says otherwise: the build
  // runs from the repository root. `optimize`, on in the build, minifies the output and reads no file
  const result = await postcss([tailwindcss({ base: ROOT, optimize: false })]).process(readFileSync(POPUP_CSS, 'utf8'), {
    from: POPUP_CSS
  });
  return result.messages.flatMap((message) =>
    message.type === 'dependency' && typeof message.file === 'string' ? [path.relative(ROOT, message.file)] : []
  );
}

/** Not a file of the repository to scan: the config popup.css names, or Tailwind's own stylesheet */
const isBuildInput = (file: string): boolean =>
  file === 'tailwind.config.js' || file.split(path.sep).includes('node_modules');

describe('the files Tailwind scans for popup.css', () => {
  it('are files of src/: no doc, test, script or store asset of the repository', async () => {
    const files = await filesReadForPopupCss();

    expect(files).toContain(path.join('src', 'App.tsx'));
    expect(files.filter((file) => !file.startsWith(`src${path.sep}`) && !isBuildInput(file))).toEqual([]);
  });

  it('leave out the Markdown of src/', async () => {
    const files = await filesReadForPopupCss();

    expect(files.filter((file) => file.endsWith('.md'))).toEqual([]);
  });
});
