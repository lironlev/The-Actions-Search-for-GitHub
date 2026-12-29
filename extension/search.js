'use strict';

// Matching and ranking. No DOM access, so it can be tested on its own.
// An item has a `name`, which counts most, and `details`, which also match.
const ActionsSearch = (() => {
  const isWordStart = (text, at) => at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]);

  // Best position of `word`: the first one that starts a word, else the first one.
  function locate(text, word) {
    const first = text.indexOf(word);
    for (let at = first; at !== -1; at = text.indexOf(word, at + 1)) {
      if (isWordStart(text, at)) return { at, wordStart: true };
    }
    return first === -1 ? null : { at: first, wordStart: false };
  }

  // Every word must appear in the name or the details.
  // Lower scores are better; null means no match.
  function score(item, words) {
    const name = item.name.toLowerCase();
    const details = item.details.toLowerCase();
    let total = 0;
    for (const word of words) {
      const inName = locate(name, word);
      if (inName) {
        total += inName.at === 0 ? 0 : inName.wordStart ? 1 : 10;
      } else if (details.includes(word)) {
        total += 100;
      } else {
        return null;
      }
    }
    return total;
  }

  const wordsOf = (query) => query.toLowerCase().split(/\s+/).filter(Boolean);

  // Best match first.
  function rank(items, query) {
    const words = wordsOf(query);
    if (!words.length) return [];
    return items
      .map((item) => ({ item, score: score(item, words) }))
      .filter((hit) => hit.score !== null)
      .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name))
      .map((hit) => hit.item);
  }

  // Keeps the order the items came in.
  function filter(items, query) {
    const words = wordsOf(query);
    return words.length ? items.filter((item) => score(item, words) !== null) : [];
  }

  return { rank, filter };
})();

if (typeof module !== 'undefined') module.exports = ActionsSearch;
