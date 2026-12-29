const test = require('node:test');
const assert = require('node:assert/strict');
const { rank, filter } = require('../extension/search.js');

const w = (name, file) => ({ name, details: file, path: `/o/r/actions/workflows/${file}` });
const items = [
  w('Undeploy Production', 'undeploy.yml'),
  w('Deploy to Production', 'deploy-prod.yml'),
  w('Nightly tests', 'e2e.yml'),
  w('Release: deploy docs', 'docs.yaml'),
];
const names = (q) => rank(items, q).map((i) => i.name);

test('empty query finds nothing', () => assert.deepEqual(names('  '), []));
test('ignores case and ranks the start of the name, then word starts, first', () =>
  assert.deepEqual(names('DEPLOY'), ['Deploy to Production', 'Release: deploy docs', 'Undeploy Production']));
test('every word must match, in any order', () =>
  assert.deepEqual(names('prod deploy'), ['Deploy to Production', 'Undeploy Production']));
test('matches the file name too', () => assert.deepEqual(names('e2e'), ['Nightly tests']));
test('no match', () => assert.deepEqual(names('deploy zebra'), []));
test('filter keeps the given order', () =>
  assert.deepEqual(filter(items, 'deploy').map((i) => i.name), ['Undeploy Production', 'Deploy to Production', 'Release: deploy docs']));
test('filter with an empty query finds nothing', () => assert.deepEqual(filter(items, ''), []));
