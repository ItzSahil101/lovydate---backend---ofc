const BLOCKED = new Set([
  'fuck', 'fucking', 'fucker', 'motherfucker',
  'shit', 'bullshit', 'bitch', 'bastard',
  'asshole', 'dickhead', 'dick', 'cunt',
  'whore', 'slut', 'piss',
  'idiot', 'moron', 'loser', 'retard',
  'killyourself', 'goawayanddie',
  'sex', 'muji', 'mugi', 'machikney', 'machikne',
  'mug', 'lado', 'puti', 'pussy', 'randi', 'radi'
]);

function normalize(value) {
  return value.toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-z0-9]/g, '');
}

function containsBlockedLanguage(message) {
  const words = message.toLowerCase().split(/\s+/).map(normalize).filter(Boolean);

  for (let i = 0; i < words.length; i++) {
    let combined = '';
    for (let j = i; j < Math.min(words.length, i + 5); j++) {
      combined += words[j];
      if (BLOCKED.has(combined)) return true;
    }
  }

  return false;
}

module.exports = { containsBlockedLanguage };