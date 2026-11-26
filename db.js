'use strict';
const fs = require('node:fs');
const path = require('node:path');
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {
  console.error(`LendLedger needs Node.js 22.13 or newer. You have ${process.version}. Install the LTS version from nodejs.org.`);
  process.exit(1);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, business TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, loan_seq INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS loans(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
  principal INTEGER NOT NULL CHECK(principal > 0), roi REAL NOT NULL, period TEXT NOT NULL,
  method TEXT NOT NULL, start TEXT NOT NULL, tenure INTEGER NOT NULL,
  collateral_type TEXT NOT NULL DEFAULT 'None', collateral_desc TEXT NOT NULL DEFAULT '',
  collateral_value INTEGER NOT NULL DEFAULT 0,
  guarantor_name TEXT NOT NULL DEFAULT '', guarantor_phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', UNIQUE(user_id, code));
CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY AUTOINCREMENT, loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  date TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), kind TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'Cash', note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_loans_user ON loans(user_id);
CREATE INDEX IF NOT EXISTS ix_pay_loan ON payments(loan_id);
`;

function open() {
  const file = process.env.DB_PATH || path.join(__dirname, 'data', 'lendledger.db');
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=15000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  db.exec(SCHEMA);
  // Upgrade older databases without losing records.
  if (!db.prepare('PRAGMA table_info(loans)').all().some(c => c.name === 'followup')) {
    db.exec("ALTER TABLE loans ADD COLUMN followup TEXT NOT NULL DEFAULT ''");
  }
  return db;
}
module.exports = { open };
