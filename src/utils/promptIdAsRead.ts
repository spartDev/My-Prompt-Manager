import type { Prompt, PromptIdAsRead } from '../types';

/**
 * Which Prompt of a list a card means, beside its id: two Prompts or more can bear one id while storage refuses
 * the read's new ids (My-Prompt-Manager-3dh7), and the id alone names the first of them. A card is found by its
 * id and its rank among the Prompts that bear it, in the stored order, which no writer changes (My-Prompt-Manager-idcm).
 */

/**
 * What the read `prompts` says of `prompt`'s id: how many of its Prompts bear it, and `prompt`'s rank among them.
 * `prompt` is one of `prompts` itself, the object a card of that read shows; a copy of it with other usage fields is
 * found by its other fields, when they are those of one Prompt only: two copies of one Prompt under the id cannot be
 * told apart by them, and the first was written for the second (My-Prompt-Manager-4vkx). Such a copy, and a Prompt not
 * in `prompts`, takes no rank (-1), which the writers refuse while two Prompts or more share the id (findAsRead).
 */
export const promptIdAsRead = (prompts: readonly Prompt[], prompt: Prompt): PromptIdAsRead => {
  const bearers = prompts.filter(candidate => candidate.id === prompt.id);
  const own = bearers.indexOf(prompt);
  const ranks = own !== -1 ? [own] : bearers.flatMap((candidate, rank) => (
    candidate.createdAt === prompt.createdAt
    && candidate.updatedAt === prompt.updatedAt
    && candidate.title === prompt.title
    && candidate.content === prompt.content
    && candidate.category === prompt.category ? [rank] : []));
  return { bearers: bearers.length, rank: ranks.length === 1 ? ranks[0] : -1, createdAt: prompt.createdAt };
};

/** Where `findAsRead` found the Prompt meant: its index in the list, or why there is none */
export type FoundAsRead =
  | { readonly kind: 'found'; readonly index: number }
  /** The Prompts under the id are no longer those of the read: the id names another Prompt, or none of them */
  | { readonly kind: 'changed' }
  /** No Prompt bears the id */
  | { readonly kind: 'missing' };

/**
 * The Prompt of `prompts` that a caller means by `id`, with what the read the id came from said of it (`asRead`).
 * An id that was its Prompt's own in that read names the first Prompt that bears it, as long as it was created when
 * the card's was (createdAt), whatever its rank says. An id that two Prompts or more bore names the one of its rank,
 * as long as the Prompts under it are those of the read: as many, and the one of that rank created when the card's
 * was. Otherwise the read is out of date: another read gave the later ones ids of their own, a deletion took one, or
 * one took another's place under the id (the Undo of a deleted Category written again under the ids it shared, or a
 * Backup taken while two shared it, restored once the first was deleted), and the Prompt meant cannot be told:
 * `changed`. Without `asRead`, the first.
 */
export const findAsRead = (prompts: readonly Prompt[], id: string, asRead: PromptIdAsRead | undefined): FoundAsRead => {
  const bearers = prompts.flatMap((prompt, index) => (prompt.id === id ? [index] : []));
  if (bearers.length === 0) {
    return { kind: 'missing' };
  }
  if (asRead === undefined || (asRead.bearers < 2 && prompts[bearers[0]].createdAt === asRead.createdAt)) {
    return { kind: 'found', index: bearers[0] };
  }
  const index = bearers.length === asRead.bearers ? bearers.at(asRead.rank) : undefined;
  if (asRead.rank < 0 || index === undefined || prompts[index].createdAt !== asRead.createdAt) {
    return { kind: 'changed' };
  }
  return { kind: 'found', index };
};

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * What a message says of a Prompt's id (PROMPT_USAGE_INCREMENT's `asRead`), checked: a PromptIdAsRead, or undefined
 * when `raw` is not one, a rank of -1 (a Prompt not in the read, promptIdAsRead) included. A message with no `asRead`,
 * of an earlier Release, gives undefined too: the caller tells the two apart
 */
export const readPromptIdAsRead = (raw: unknown): PromptIdAsRead | undefined => {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const { bearers, rank, createdAt } = raw as Record<string, unknown>;
  if (!isCount(bearers) || bearers < 1 || !isCount(rank) || rank >= bearers || typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    return undefined;
  }
  return { bearers, rank, createdAt };
};
