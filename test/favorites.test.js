const test = require('node:test');
const assert = require('node:assert/strict');
const { keyOf, read, toggle, pinned } = require('../extension/favorites.js');

const deploy = { id: 'deploy.yml', name: 'Deploy' };
const nightly = { id: 'nightly.yml', name: 'Nightly' };

test('adds a workflow at the end', () => assert.deepEqual(toggle([deploy], nightly), [deploy, nightly]));
test('removes a workflow that is already a favorite, even if it was renamed', () =>
  assert.deepEqual(toggle([deploy, nightly], { id: 'deploy.yml', name: 'Ship it' }), [nightly]));
test('each repository has its own key, whatever the case of the address', () => {
  assert.equal(keyOf('Octo/Repo'), keyOf('octo/repo'));
  assert.notEqual(keyOf('octo/repo'), keyOf('octo/other'));
});
test('reads nothing from a missing or damaged value', () => {
  assert.deepEqual(read(undefined), []);
  assert.deepEqual(read('deploy.yml'), []);
  assert.deepEqual(read([null, { id: 5 }, deploy]), [deploy]);
});
test('puts favorites first and otherwise keeps the order', () => {
  const items = ['a.yml', 'b.yml', 'c.yml', 'd.yml'].map((id) => ({ details: id }));
  const favorites = [{ id: 'd.yml', name: 'D' }, { id: 'b.yml', name: 'B' }];
  assert.deepEqual(pinned(items, favorites).map((i) => i.details), ['b.yml', 'd.yml', 'a.yml', 'c.yml']);
});
