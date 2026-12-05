const assert = require('node:assert/strict');
const test = require('node:test');
const {
  generateInvitationCode,
  hashInvitationCode,
  matchesInvitationCode,
} = require('../src/services/invitationCodeService');

process.env.JWT_SECRET = 'test-secret';

test('invitation codes are six digits and their stored hash verifies the code', () => {
  const code = generateInvitationCode();
  const hash = hashInvitationCode(code);

  assert.match(code, /^\d{6}$/);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(matchesInvitationCode(code, hash), true);
  assert.equal(matchesInvitationCode('000000', hash), false);
});
