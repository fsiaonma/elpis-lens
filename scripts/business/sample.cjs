const assert = require('node:assert/strict');
const sample = 'session-01';

async function run(target) {
  assert.equal(target, sample);
  const { redactText } = require('../../dist/lens/security/redact');
  assert.equal(redactText('GET /demo?page=2'), 'GET /demo?page=2');
  const text = redactText('GET /demo?token=exampleValue&page=2 user=sampleUser', ['sampleUser']);
  assert.doesNotMatch(text, /exampleValue|sampleUser/);
  return { text };
}

module.exports = { run, sample };
