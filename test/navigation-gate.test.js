const {test} = require('node:test');
const assert = require('node:assert/strict');
const {NavigationGate} = require('../navigation-gate');
test('only the latest pending search runs when routing becomes ready', () => {
  const gate = new NavigationGate();
  gate.defer('first'); gate.defer('second');
  assert.equal(gate.take(), 'second'); assert.equal(gate.take(), null);
});
test('cancelling a pending search prevents a later navigation', () => {
  const gate = new NavigationGate(); gate.defer('search'); gate.clear();
  assert.equal(gate.take(), null);
});
