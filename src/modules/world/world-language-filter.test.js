const { test } = require('node:test');
const assert = require('node:assert/strict');
const { containsBlockedLanguage } = require('./world-language-filter');

test('blocks configured World terms', () => {
  for (const word of ['muji', 'mugi', 'machikney', 'machikne', 'lado', 'puti', 'pussy', 'randi', 'radi']) {
    assert.equal(containsBlockedLanguage(word), true, word);
  }
});

test('blocks punctuation substitutions', () => {
  assert.equal(containsBlockedLanguage('p.u.s.s.y'), true);
});

test('allows ordinary messages', () => {
  for (const message of ['Hello everyone', 'How are you?', 'I disagree with that']) {
    assert.equal(containsBlockedLanguage(message), false, message);
  }
});