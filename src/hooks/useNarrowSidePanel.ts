import { useSyncExternalStore } from 'react';

/**
 * Under 360px, which only a side panel is (the popup is 400px wide, src/popup.css). There every
 * Notification is laid out whole, as one line would cut it (ToastContainer, My-Prompt-Manager-2dqm), and
 * so grows past the band of a Section's header: the Section gives it a room under its header instead
 * (App, My-Prompt-Manager-dmoc)
 */
export const NARROW_SIDE_PANEL = '(width < 360px)';

const subscribe = (onChange: () => void): (() => void) => {
  const query = window.matchMedia(NARROW_SIDE_PANEL);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
};

const isNarrow = (): boolean => window.matchMedia(NARROW_SIDE_PANEL).matches;

/** A side panel under 360px wide: read as it renders, and again whenever the side panel is resized across 360px */
export const useNarrowSidePanel = (): boolean => useSyncExternalStore(subscribe, isNarrow);
