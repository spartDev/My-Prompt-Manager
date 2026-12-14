import { Profiler, type ReactElement, type ReactNode } from 'react';

/**
 * Where the keyboard is at the end of each commit of a tree (My-Prompt-Manager-ou48). React calls a
 * Profiler's onRender in the layout phase of every commit in its tree, once the layout effects of the
 * components under it have run and before any passive effect. A focus moved by a layout effect is in
 * place there; one moved by a passive effect is not yet, so the keyboard is still on the document: its
 * body, or an element the commit removed. No timing involved, so happy-dom sees it as Chrome would.
 *
 * An element inside an inert subtree is noted apart, in onInert (My-Prompt-Manager-dfai): Chrome takes
 * the keyboard off it at its next rendering update, onto the body (the focus fixup rule of HTML), where
 * happy-dom leaves it on the element. The editor's controls are there for the 340 ms its sheet leaves.
 * A dialog that opens makes what lies beneath inert a commit before its passive effect moves the keyboard
 * in, which Chrome runs before its next rendering update after a press, so onDocument leaves it out.
 *
 * A disabled element with the keyboard is noted apart too, in onDisabled, by the same rule: Chrome takes
 * the keyboard off it onto the body at its next rendering update, and happy-dom leaves it on the element.
 * Settings' switches were disabled while a change saved, and Space on one left the keyboard on the
 * document in Chrome (My-Prompt-Manager-6bvn).
 */
export interface KeyboardAtCommits {
  /** The tree to watch, under the Profiler */
  wrap: (tree: ReactNode) => ReactElement;
  /** Starts reading the keyboard at each commit, from now on */
  start: () => void;
  /** The commits read since start() */
  commits: () => number;
  /** The commits since start() that ended with the keyboard on the document */
  onDocument: () => string[];
  /** The commits since start() that ended with the keyboard on an element inside an inert subtree */
  onInert: () => string[];
  /** The commits since start() that ended with the keyboard on a disabled element */
  onDisabled: () => string[];
}

export const keyboardAtCommits = (): KeyboardAtCommits => {
  let watching = false;
  let commits = 0;
  const onDocument: string[] = [];
  const onInert: string[] = [];
  const onDisabled: string[] = [];
  const onRender = (): void => {
    if (!watching) { return; }
    commits += 1;
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected) {
      onDocument.push(`commit ${String(commits)}: ${active === null ? 'no element' : active === document.body ? 'the body' : `a removed <${active.tagName.toLowerCase()}>`}`);
    } else if (active.closest('[inert]') !== null) {
      onInert.push(`commit ${String(commits)}: an inert <${active.tagName.toLowerCase()}>`);
    } else if (active.matches(':disabled')) {
      onDisabled.push(`commit ${String(commits)}: a disabled <${active.tagName.toLowerCase()}>`);
    }
  };
  return {
    wrap: (tree) => <Profiler id="keyboard-at-commits" onRender={onRender}>{tree}</Profiler>,
    start: () => { watching = true; },
    commits: () => commits,
    onDocument: () => [...onDocument],
    onInert: () => [...onInert],
    onDisabled: () => [...onDisabled]
  };
};
