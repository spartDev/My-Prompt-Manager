import { describe, expect, it } from 'vitest';

import { RELEASE_NOTES } from '../releaseNotes';
import type { ReleaseNotes } from '../types';

const notes201 = (): ReleaseNotes => {
  const notes = RELEASE_NOTES.find((entry) => entry.version === '2.0.1');
  if (notes === undefined) {
    throw new Error('RELEASE_NOTES has no 2.0.1 entry');
  }
  return notes;
};

describe('Release notes 2.0.1', () => {
  it('2.0.1 lists the four Critical fixes the owner approved, and no Feature', () => {
    expect(notes201().items.map((item) => ({ kind: item.kind, title: item.title }))).toEqual([
      { kind: 'critical-fix', title: 'Backups restored safely' },
      { kind: 'critical-fix', title: 'Undo puts it back in place' },
      { kind: 'critical-fix', title: "Buttons show they're working" },
      { kind: 'critical-fix', title: 'Usage history kept 30 days' }
    ]);
  });

  it('every description is one sentence of at most 110 characters', () => {
    for (const item of notes201().items) {
      expect(item.description.length, item.title).toBeLessThanOrEqual(110);
      // One sentence: a single final stop, none inside
      expect(item.description, item.title).toMatch(/^[^.!?]+[.!?]$/);
    }
  });
});
