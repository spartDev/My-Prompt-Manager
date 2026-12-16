import { describe, expect, it } from 'vitest';

import { listKeys } from '../listKeys';

describe('listKeys: a React key for each item, unique where items share an id (My-Prompt-Manager-ejjq)', () => {
  it('ids that differ: the ids themselves, so the keys of an ordinary list do not change', () => {
    expect(listKeys(['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('two items that share an id: the first keeps it, the second takes it with its rank', () => {
    expect(listKeys(['x', 'old', 'x'])).toEqual(['x', 'old', 'x#2']);
  });

  it('three that share an id: each its own rank', () => {
    expect(listKeys(['x', 'x', 'x'])).toEqual(['x', 'x#2', 'x#3']);
  });

  it('an item whose id is the key a rank would make: the next rank, every key unique', () => {
    const keys = listKeys(['x', 'x#2', 'x', 'x#3', 'x']);

    expect(keys).toEqual(['x', 'x#2', 'x#4', 'x#3', 'x#5']);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('the empty list', () => {
    expect(listKeys([])).toEqual([]);
  });
});
