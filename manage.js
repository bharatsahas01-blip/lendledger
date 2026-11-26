'use strict';
/* Admin tool: node manage.js users | reset-password EMAIL NEWPASSWORD | backup [FILE] */
const fs = require('node:fs');
const { open } = require('./db');
const { hashPassword } = require('./auth');

const [cmd, a, b] = process.argv.slice(2);
const fail = m => { throw new Error(m); };
async function main() {
  const db = open();
  try {
    await db.init();
    if (cmd === 'users') {
      const rows = (await db.query('SELECT email,name,created FROM users')).rows;
      for (const u of rows) console.log(u.email, '|', u.name, '|', u.created);
    } else if (cmd === 'reset-password' && a && b) {
      if (b.length < 8 || b.length > 128) fail('Password must be 8 to 128 characters.');
      const u = (await db.query('SELECT id FROM users WHERE email=?', [a.toLowerCase()])).rows[0];
      if (!u) fail('No such user.');
      await db.transaction(async () => {
        await db.query('UPDATE users SET password=? WHERE id=?', [hashPassword(b), u.id]);
        await db.query('DELETE FROM sessions WHERE user_id=?', [u.id]);
      });
      console.log('Password updated. Ask the user to change it after signing in.');
    } else if (cmd === 'backup') {
      if (db.isPostgres) fail('For Neon PostgreSQL, use Neon Console > Backup/Restore or pg_dump. SQLite VACUUM backup is not available.');
      const target = a || `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
      if (fs.existsSync(target)) fail('File already exists.');
      await db.query('VACUUM INTO ?', [target]);
      console.log('Saved', target);
    } else {
      console.log('node manage.js users | reset-password EMAIL NEWPASSWORD | backup [FILE]');
    }
  } finally { await db.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
