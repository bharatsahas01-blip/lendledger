'use strict';
/* Admin tool:  node manage.js users | reset-password EMAIL NEWPASSWORD | backup [FILE] */
const fs = require('node:fs');
const { open } = require('./db');
const { hashPassword } = require('./auth');

const [cmd, a, b] = process.argv.slice(2);
const fail = m => { console.error(m); process.exit(1); };
const db = open();
if (cmd === 'users') {
  for (const u of db.prepare('SELECT email,name,created FROM users').all()) console.log(u.email, '|', u.name, '|', u.created);
} else if (cmd === 'reset-password' && a && b) {
  if (b.length < 8 || b.length > 128) fail('Password must be 8 to 128 characters.');
  const u = db.prepare('SELECT id FROM users WHERE email=?').get(a.toLowerCase());
  if (!u) fail('No such user.');
  db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(b), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  console.log('Password updated. Ask the user to change it after signing in.');
} else if (cmd === 'backup') {
  const target = a || `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  if (fs.existsSync(target)) fail('File already exists.');
  db.prepare('VACUUM INTO ?').run(target);
  console.log('Saved', target);
} else {
  console.log('node manage.js users | reset-password EMAIL NEWPASSWORD | backup [FILE]');
}
