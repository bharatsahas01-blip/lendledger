'use strict';
const crypto = require('node:crypto');

function hashPassword(pw, salt = crypto.randomBytes(16)) {
  return salt.toString('hex') + '$' + crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}
function checkPassword(pw, stored) {
  const again = hashPassword(pw, Buffer.from(stored.split('$')[0], 'hex'));
  return again.length === stored.length && crypto.timingSafeEqual(Buffer.from(again), Buffer.from(stored));
}
module.exports = { hashPassword, checkPassword };
