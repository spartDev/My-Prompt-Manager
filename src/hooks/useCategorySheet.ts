import { useCallback, useEffect, useRef, useState } from 'react';

import { DEFAULT_CATEGORY_COLOR } from '../constants/colors';
import { MOTION, motionDuration } from '../theme/motion';
import type { Category } from '../types';

export type CategorySheetMode = 'create' | 'edit';

type Phase = 'closed' | 'open' | 'closing';

/**
 * The mode, with the Category being edited (null when creating) and the draft color: a create starts with
 * the color it is given; an edit with the Category's own, none for a Category with no color, drawn grey with
 * no preset chosen, which Save keeps without one until a swatch is picked (My-Prompt-Manager-pvb5)
 */
export type CategorySheetDraft =
  | { mode: 'create'; category: null; color: string }
  | { mode: 'edit'; category: Category; color: string | undefined };

interface SheetState {
  phase: Phase;
  draft: CategorySheetDraft;
  /** What the Category will be called */
  name: string;
  /** Counts the openings: each one is a new sheet, with its own form state */
  session: number;
}

export interface UseCategorySheetOptions {
  /** Called once the sheet has left the page after closing */
  onClosed?: () => void;
  /**
   * Called in the call that opens the sheet (true) or starts its exit (false), so what follows it
   * outside changes in the same update: App's Notification goes to the Section's room in the commit
   * that shows "Category saved", never floating first (My-Prompt-Manager-dmoc)
   */
  onOpenChange?: (open: boolean) => void;
}

export type UseCategorySheetReturn = CategorySheetDraft & {
  /** On the page: open, or playing its exit */
  isMounted: boolean;
  /** Open and taking input; false while it plays its exit */
  isOpen: boolean;
  name: string;
  /** A new value at each opening, to key the sheet so each opening starts afresh */
  session: number;
  setName: (name: string) => void;
  setColor: (color: string) => void;
  /** Opens an empty sheet to create a Category, starting with this color */
  openCreate: (color: string) => void;
  /** Opens the sheet on a Category, its name and color filled in */
  openEdit: (category: Category) => void;
  /** Plays the exit, then takes the sheet off the page; saves nothing */
  close: () => void;
};

const CLOSED: SheetState = {
  phase: 'closed',
  draft: { mode: 'create', category: null, color: DEFAULT_CATEGORY_COLOR },
  name: '',
  session: 0
};

/**
 * The state of the Category sheet, apart from how it is drawn: whether it is open, closing or gone,
 * in which mode, and the draft name and color. Closing waits for the exit (MOTION.categorySheetOut;
 * nothing under prefers-reduced-motion) before taking the sheet off the page; opening again meanwhile
 * cancels that, so only one sheet is ever on the page.
 */
export function useCategorySheet({ onClosed, onOpenChange }: UseCategorySheetOptions = {}): UseCategorySheetReturn {
  const [state, setState] = useState<SheetState>(CLOSED);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The phase as of the last call, so close() acts once, and only on an open sheet
  const phaseRef = useRef<Phase>('closed');
  const onClosedRef = useRef(onClosed);
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onClosedRef.current = onClosed;
    onOpenChangeRef.current = onOpenChange;
  }, [onClosed, onOpenChange]);

  const cancelExit = useCallback(() => {
    if (exitTimerRef.current !== null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  // A sheet still playing its exit when the screen goes away leaves no timer behind
  useEffect(() => cancelExit, [cancelExit]);

  const openCreate = useCallback((color: string) => {
    cancelExit();
    phaseRef.current = 'open';
    setState(prev => ({ phase: 'open', draft: { mode: 'create', category: null, color }, name: '', session: prev.session + 1 }));
    onOpenChangeRef.current?.(true);
  }, [cancelExit]);

  const openEdit = useCallback((category: Category) => {
    cancelExit();
    phaseRef.current = 'open';
    setState(prev => ({
      phase: 'open',
      // '' is no color too
      draft: { mode: 'edit', category, color: category.color || undefined },
      name: category.name,
      session: prev.session + 1
    }));
    onOpenChangeRef.current?.(true);
  }, [cancelExit]);

  const close = useCallback(() => {
    if (phaseRef.current !== 'open') {return;}
    phaseRef.current = 'closing';
    setState(prev => ({ ...prev, phase: 'closing' }));
    onOpenChangeRef.current?.(false);
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      phaseRef.current = 'closed';
      setState(prev => ({ ...CLOSED, session: prev.session }));
      onClosedRef.current?.();
    }, motionDuration(MOTION.categorySheetOut));
  }, []);

  const setName = useCallback((name: string) => {
    setState(prev => ({ ...prev, name }));
  }, []);

  const setColor = useCallback((color: string) => {
    setState(prev => ({ ...prev, draft: { ...prev.draft, color } }));
  }, []);

  return {
    ...state.draft,
    isMounted: state.phase !== 'closed',
    isOpen: state.phase === 'open',
    name: state.name,
    session: state.session,
    setName,
    setColor,
    openCreate,
    openEdit,
    close
  };
}
