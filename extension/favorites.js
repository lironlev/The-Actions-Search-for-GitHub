'use strict';

// Favorite workflows, kept in this browser. Each repository has its own list of
// { id, name }, where the id is the workflow's file name.
const FavoriteWorkflows = (() => {
  // GitHub ignores the case of owner and repository names.
  const keyOf = (repo) => `favorites:${repo.toLowerCase()}`;

  const read = (value) =>
    (Array.isArray(value) ? value : []).filter((f) => typeof f?.id === 'string' && typeof f.name === 'string');

  const has = (favorites, id) => favorites.some((f) => f.id === id);

  function toggle(favorites, { id, name }) {
    return has(favorites, id) ? favorites.filter((f) => f.id !== id) : [...favorites, { id, name }];
  }

  // Favorites first. Otherwise keeps the order the items came in.
  function pinned(items, favorites) {
    const isFavorite = (item) => has(favorites, item.details);
    return [...items.filter(isFavorite), ...items.filter((item) => !isFavorite(item))];
  }

  async function load(repo) {
    const key = keyOf(repo);
    return read((await browser.storage.local.get(key))[key]);
  }

  // Reads the saved list first, because another tab may have changed it.
  async function flip(repo, workflow) {
    const favorites = toggle(await load(repo), workflow);
    await browser.storage.local.set({ [keyOf(repo)]: favorites });
    return favorites;
  }

  return { keyOf, read, has, toggle, pinned, load, flip };
})();

if (typeof module !== 'undefined') module.exports = FavoriteWorkflows;
