import { useCallback, useEffect, useRef, useState } from 'react';

import { PromptManager } from '../services/promptManager';
import { StorageManager } from '../services/storage';
import type { AppError, Prompt, PromptIdAsRead } from '../types';
import type { UsePromptsReturn } from '../types/hooks';
import { findAsRead } from '../utils/promptIdAsRead';

import { useNewestRead } from './useNewestRead';

/**
 * `prompts` once a write has stored `written` in place of the Prompt it found by `id` and `asRead`, or, for `null`,
 * deleted it: that Prompt alone, found as the writer finds it (findAsRead), so the card of the other Prompt that
 * shares the id keeps its own title and text, and stays shown, while storage refuses their new ids
 * (My-Prompt-Manager-idcm). Before, every Prompt under the id took the written one, or left with it, until the
 * next read. A list where the writer's Prompt is not found is left as it is: the next read shows the write
 */
const withWritten = (prompts: Prompt[], id: string, asRead: PromptIdAsRead | undefined, written: Prompt | null): Prompt[] => {
  const found = findAsRead(prompts, id, asRead);
  if (found.kind !== 'found') {
    return prompts;
  }
  return written === null
    ? prompts.filter((_prompt, index) => index !== found.index)
    : prompts.map((prompt, index) => (index === found.index ? written : prompt));
};

// The services are singletons, read where they are used, so no callback depends on them
export const usePrompts = (): UsePromptsReturn => {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<AppError | null>(null);
  const readNewest = useNewestRead();
  // How many writes have put what they wrote in `prompts`: createPrompt, updatePrompt, deletePrompt and togglePin
  // each count one as they do
  const writesShown = useRef(0);

  // Never rejects: resolves to true once the Prompts are read, to false when the read failed, its
  // error then in `error` (Try again says which, My-Prompt-Manager-p4y9). Only the newest read counts:
  // one that ends after a newer one has started changes neither the Prompts, the error nor `loading`,
  // and resolves to the newer read's outcome (useNewestRead, My-Prompt-Manager-7v5k). Nor does a read that
  // ends after a write shown since it started: it may have read the Prompts before that write, and its Prompts
  // would put back on screen what the write replaced, for the next edit to write back over it. The Prompts are
  // read again instead, as part of the same read, until a read sees no write shown since it started, and that
  // read lands (Copilot 4957046348 on PR #887): a read it overtook resolves only once that last read has ended,
  // to its outcome (Copilot 4957573535, CodeRabbit 4957585971 on PR #887)
  const refreshPrompts = useCallback((): Promise<boolean> => {
    setLoading(true);
    setError(null);
    let writesBefore = writesShown.current;
    return readNewest(
      () => {
        writesBefore = writesShown.current;
        return StorageManager.getInstance().getPrompts();
      },
      (outcome) => {
        if (outcome.ok) {
          setPrompts(outcome.value);
        } else {
          setError(outcome.error as AppError);
        }
        setLoading(false);
      },
      (outcome) => outcome.ok && writesShown.current !== writesBefore
    );
  }, [readNewest]);

  // A failed create, update or delete is not stored as `error`: App treats that as a load
  // failure and replaces the Library. The rejection reaches the caller, which shows it.
  const createPrompt = useCallback(async (prompt: Omit<Prompt, 'id' | 'createdAt' | 'updatedAt' | 'usageCount' | 'lastUsedAt'>) => {
    try {
      setLoading(true);

      const newPrompt = await PromptManager.getInstance().createPrompt(
        prompt.title,
        prompt.content,
        prompt.category
      );

      setPrompts(prev => [...prev, newPrompt]);
      writesShown.current += 1;
    } finally {
      setLoading(false);
    }
  }, []);

  // `asRead`: what the read the id came from said of it, for update, delete and pin; StorageManager writes the
  // Prompt of the card's rank among those that share the id, and refuses an id given since to another Prompt than
  // the one chosen (PromptChangedError, My-Prompt-Manager-2jk9, My-Prompt-Manager-idcm)
  const updatePrompt = useCallback(async (id: string, updates: Partial<Prompt>, asRead?: PromptIdAsRead) => {
    try {
      setLoading(true);

      const updatedPrompt = await PromptManager.getInstance().updatePrompt(id, updates, asRead);

      setPrompts(prev => withWritten(prev, id, asRead, updatedPrompt));
      writesShown.current += 1;
      return updatedPrompt;
    } finally {
      setLoading(false);
    }
  }, []);

  const deletePrompt = useCallback(async (id: string, asRead?: PromptIdAsRead) => {
    try {
      setLoading(true);

      await StorageManager.getInstance().deletePrompt(id, asRead);

      setPrompts(prev => withWritten(prev, id, asRead, null));
      writesShown.current += 1;
    } finally {
      setLoading(false);
    }
  }, []);

  // No loading state: pinning is instant and must not flash the Library
  // Errors are not stored as `error`: App treats that as a load failure and
  // replaces the Library. The rejection reaches the caller, which shows a toast.
  const togglePin = useCallback(async (id: string, asRead?: PromptIdAsRead) => {
    const updatedPrompt = await StorageManager.getInstance().togglePinned(id, asRead);

    setPrompts(prev => withWritten(prev, id, asRead, updatedPrompt));
    writesShown.current += 1;
  }, []);

  // Initial load
  useEffect(() => {
    void refreshPrompts();
  }, [refreshPrompts]);

  return {
    prompts,
    loading,
    error,
    createPrompt,
    updatePrompt,
    deletePrompt,
    togglePin,
    refreshPrompts
  };
};
