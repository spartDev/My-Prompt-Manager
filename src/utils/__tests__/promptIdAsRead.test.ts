import { describe, expect, it } from 'vitest';

import { buildPrompt } from '../../test/builders';
import type { Prompt } from '../../types';
import { findAsRead, promptIdAsRead, readPromptIdAsRead } from '../promptIdAsRead';

// Two Prompts stored under one id, storage too full for the read to give the later one an id of its own
// (My-Prompt-Manager-3dh7, My-Prompt-Manager-idcm)
const weekly = buildPrompt({ id: 'shared', title: 'Weekly report', createdAt: 1_700_000_000_000 });
const standup = buildPrompt({ id: 'shared', title: 'Standup notes', createdAt: 1_700_000_010_000 });
const review = buildPrompt({ id: 'review', title: 'Code review', createdAt: 1_700_000_020_000 });
const read: Prompt[] = [weekly, review, standup];

describe('promptIdAsRead: what a read says of a card\'s id (My-Prompt-Manager-idcm)', () => {
  it('an id of its own: one Prompt bears it, the card first among them', () => {
    expect(promptIdAsRead(read, review)).toEqual({ bearers: 1, rank: 0, createdAt: review.createdAt });
  });

  it('a shared id: two bear it, each card of its rank in the stored order', () => {
    expect(promptIdAsRead(read, weekly)).toEqual({ bearers: 2, rank: 0, createdAt: weekly.createdAt });
    expect(promptIdAsRead(read, standup)).toEqual({ bearers: 2, rank: 1, createdAt: standup.createdAt });
  });

  it('a copy of the card with other usage fields, as Analytics shows it: found by its other fields', () => {
    expect(promptIdAsRead(read, { ...standup, usageCount: 7, lastUsedAt: 1_700_000_900_000 })).toMatchObject({ bearers: 2, rank: 1 });
  });

  it('a copy that two Prompts under the id match, copies of one Prompt apart in their pin or use alone: no rank, so no writer writes the first for it', () => {
    const twin = { ...standup, pinned: true };

    expect(promptIdAsRead([standup, twin], { ...twin, usageCount: 7 })).toMatchObject({ bearers: 2, rank: -1 });
    // The read's own object keeps its rank
    expect(promptIdAsRead([standup, twin], twin)).toMatchObject({ bearers: 2, rank: 1 });
  });

  it('a Prompt not in the read: no rank', () => {
    expect(promptIdAsRead(read, { ...standup, title: 'Edited since' })).toMatchObject({ bearers: 2, rank: -1 });
  });
});

describe('findAsRead: the Prompt a caller means, as every writer finds it (My-Prompt-Manager-idcm)', () => {
  it('an id its read held once: the first Prompt under it, as an id always named', () => {
    expect(findAsRead(read, 'review', promptIdAsRead(read, review))).toEqual({ kind: 'found', index: 1 });
    // Shared since that read: still the first, the read knowing of no other
    expect(findAsRead(read, 'shared', { bearers: 1, rank: 0, createdAt: weekly.createdAt })).toEqual({ kind: 'found', index: 0 });
    // A copy of the card out of date, which takes no rank: the same Prompt
    expect(findAsRead(read, 'review', promptIdAsRead(read, { ...review, title: 'Edited since' }))).toEqual({ kind: 'found', index: 1 });
  });

  it('an id its read held once, another Prompt under it since, alone or first of two: changed (CodeRabbit 5021044588 on PR #920)', () => {
    const asRead = promptIdAsRead([weekly], weekly);

    expect(findAsRead([standup], 'shared', asRead)).toEqual({ kind: 'changed' });
    expect(findAsRead([standup, weekly], 'shared', asRead)).toEqual({ kind: 'changed' });
  });

  it('without what the read said: the first', () => {
    expect(findAsRead(read, 'shared', undefined)).toEqual({ kind: 'found', index: 0 });
  });

  it('a shared id: the Prompt of the card\'s rank, never the first for the second card', () => {
    expect(findAsRead(read, 'shared', promptIdAsRead(read, weekly))).toEqual({ kind: 'found', index: 0 });
    expect(findAsRead(read, 'shared', promptIdAsRead(read, standup))).toEqual({ kind: 'found', index: 2 });
  });

  it('a read since gave the later one an id of its own: changed, for either card', () => {
    const split = [weekly, review, { ...standup, id: 'standup-own' }];

    expect(findAsRead(split, 'shared', promptIdAsRead(read, weekly))).toEqual({ kind: 'changed' });
    expect(findAsRead(split, 'shared', promptIdAsRead(read, standup))).toEqual({ kind: 'changed' });
  });

  it('as many under the id as the read held, another in the card\'s place: changed', () => {
    const restored = buildPrompt({ id: 'shared', title: 'Restored', createdAt: 1_700_000_050_000 });
    const replaced = [standup, review, restored];

    expect(findAsRead(replaced, 'shared', promptIdAsRead(read, weekly))).toEqual({ kind: 'changed' });
    expect(findAsRead(replaced, 'shared', promptIdAsRead(read, standup))).toEqual({ kind: 'changed' });
  });

  it('a card that was not in the read: changed', () => {
    expect(findAsRead(read, 'shared', { bearers: 2, rank: -1, createdAt: standup.createdAt })).toEqual({ kind: 'changed' });
  });

  it('no Prompt under the id: missing', () => {
    expect(findAsRead(read, 'gone', { bearers: 2, rank: 1, createdAt: 1 })).toEqual({ kind: 'missing' });
  });
});

describe('readPromptIdAsRead: what a message says of an id, checked', () => {
  it('a well-formed one, as the Prompt selector sends it', () => {
    expect(readPromptIdAsRead({ bearers: 2, rank: 1, createdAt: 1_700_000_010_000 })).toEqual({ bearers: 2, rank: 1, createdAt: 1_700_000_010_000 });
  });

  it('none, as a sender of an earlier Release sends', () => {
    expect(readPromptIdAsRead(undefined)).toBeUndefined();
  });

  it.each([
    ['not an object', 'rank 1'],
    ['null', null],
    ['a rank past the bearers', { bearers: 2, rank: 2, createdAt: 1 }],
    ['a rank below 0', { bearers: 2, rank: -1, createdAt: 1 }],
    ['no bearer', { bearers: 0, rank: 0, createdAt: 1 }],
    ['a count that is not an integer', { bearers: 2.5, rank: 0, createdAt: 1 }],
    ['a time that is not a number', { bearers: 2, rank: 1, createdAt: '1700000010000' }],
    ['a time that is not finite', { bearers: 2, rank: 1, createdAt: Number.POSITIVE_INFINITY }]
  ])('%s: none', (_case, raw) => {
    expect(readPromptIdAsRead(raw)).toBeUndefined();
  });
});
