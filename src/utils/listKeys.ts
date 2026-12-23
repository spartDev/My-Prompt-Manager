/**
 * A React key for each item of a list, in its order, unique even where items share an id: an item's id for the
 * first item that bears it, so a list where no two share one keeps its keys, and for each later one the id with
 * its rank among those that bear it (`id#2`), the next rank taken when an item of the list bears that key as its
 * id. Two Prompts can share a stored id while storage refuses the read's new one (My-Prompt-Manager-3dh7): keyed
 * by id alone, React kept one element for the two, and the Library showed a card twice once a Prompt listed
 * before them was deleted (My-Prompt-Manager-ejjq).
 */
export const listKeys = (ids: readonly string[]): string[] => {
  const taken = new Set(ids);
  const ranks = new Map<string, number>();
  return ids.map(id => {
    const rank = (ranks.get(id) ?? 0) + 1;
    ranks.set(id, rank);
    if (rank === 1) {
      return id;
    }
    let attempt = rank;
    let key = `${id}#${String(attempt)}`;
    while (taken.has(key)) {
      attempt += 1;
      key = `${id}#${String(attempt)}`;
    }
    taken.add(key);
    return key;
  });
};
