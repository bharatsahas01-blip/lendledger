'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const storage = new AsyncLocalStorage();
const databaseUrl = String(process.env.DATABASE_URL || '').trim();
const usePg = !!databaseUrl;
let pool, sqlite;
let sqliteQueue = Promise.resolve();

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL, business TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, loan_seq INTEGER NOT NULL DEFAULT 0,
 totp_secret TEXT NOT NULL DEFAULT '', totp_pending_secret TEXT NOT NULL DEFAULT '', totp_pending_expires INTEGER NOT NULL DEFAULT 0, totp_enabled INTEGER NOT NULL DEFAULT 0,
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_challenges(
 token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS loans(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 code TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
 principal INTEGER NOT NULL CHECK(principal > 0), roi REAL NOT NULL, period TEXT NOT NULL,
 method TEXT NOT NULL, start TEXT NOT NULL, tenure INTEGER NOT NULL,
 collateral_type TEXT NOT NULL DEFAULT 'None', collateral_desc TEXT NOT NULL DEFAULT '',
 collateral_value INTEGER NOT NULL DEFAULT 0, guarantor_name TEXT NOT NULL DEFAULT '',
 guarantor_phone TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
 followup TEXT NOT NULL DEFAULT '', daily_interest_enabled INTEGER NOT NULL DEFAULT 1,
 bank_name TEXT NOT NULL DEFAULT 'CASH', money_type TEXT NOT NULL DEFAULT 'Lend', UNIQUE(user_id, code));
CREATE TABLE IF NOT EXISTS payments(
 id INTEGER PRIMARY KEY AUTOINCREMENT, loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
 date TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), kind TEXT NOT NULL,
 mode TEXT NOT NULL DEFAULT 'Cash', bank_name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS audit(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS daily_transactions(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 date TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
 amount INTEGER NOT NULL CHECK(amount > 0), type TEXT NOT NULL CHECK(type IN ('credit','debit')),
 bank_id INTEGER, category TEXT NOT NULL DEFAULT 'Others',
 note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS finance_banks(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 bank_name TEXT NOT NULL, saving_type TEXT NOT NULL DEFAULT '', baseline_balance INTEGER NOT NULL DEFAULT 0, total_disbursed INTEGER NOT NULL DEFAULT 0, total_recovered INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS finance_inflows(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 date TEXT NOT NULL, source TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
 lend INTEGER NOT NULL DEFAULT 0, interest INTEGER NOT NULL DEFAULT 0, expenses INTEGER NOT NULL DEFAULT 0,
 investment INTEGER NOT NULL DEFAULT 0, savings INTEGER NOT NULL DEFAULT 0, personal INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_daily_tx_user_date ON daily_transactions(user_id,date,id);
CREATE INDEX IF NOT EXISTS ix_loans_user ON loans(user_id);
CREATE INDEX IF NOT EXISTS ix_pay_loan ON payments(loan_id);
CREATE TABLE IF NOT EXISTS money_allocations(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL CHECK(amount > 0),
 date TEXT NOT NULL, bank_name TEXT NOT NULL, money_type TEXT NOT NULL CHECK(money_type IN ('Lend','Saving')), transaction_type TEXT NOT NULL DEFAULT 'debit' CHECK(transaction_type IN ('credit','debit')));
CREATE INDEX IF NOT EXISTS ix_money_allocations_user ON money_allocations(user_id,date,id);
 CREATE TABLE IF NOT EXISTS bank_reconciliations(
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name TEXT NOT NULL, date TEXT NOT NULL, statement_balance INTEGER NOT NULL,
  ledger_balance INTEGER NOT NULL, difference INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS money_allocation_payments(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 allocation_id INTEGER NOT NULL REFERENCES money_allocations(id) ON DELETE CASCADE,
 amount INTEGER NOT NULL CHECK(amount > 0), date TEXT NOT NULL, bank_name TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_money_allocation_payments_alloc ON money_allocation_payments(user_id,allocation_id,date,id);
CREATE TABLE IF NOT EXISTS joint_account_entries(
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 bank_name TEXT NOT NULL DEFAULT 'ICICI' CHECK(bank_name IN ('ICICI','SBI')), date TEXT NOT NULL, name TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('credit','debit')),
 amount INTEGER NOT NULL CHECK(amount > 0), entry_type TEXT NOT NULL CHECK(entry_type IN ('EMI','Interest','Principal')),
 created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS ix_joint_account_user_date ON joint_account_entries(user_id,date,id);
CREATE INDEX IF NOT EXISTS ix_joint_account_user_bank_date ON joint_account_entries(user_id,bank_name,date,id);`;

const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
 id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, business TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, loan_seq BIGINT NOT NULL DEFAULT 0,
 totp_secret TEXT NOT NULL DEFAULT '', totp_pending_secret TEXT NOT NULL DEFAULT '', totp_pending_expires BIGINT NOT NULL DEFAULT 0, totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
 created TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text));
CREATE TABLE IF NOT EXISTS sessions(
 token TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS login_challenges(
 token TEXT PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS loans(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 code TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
 principal BIGINT NOT NULL CHECK(principal > 0), roi DOUBLE PRECISION NOT NULL, period TEXT NOT NULL,
 method TEXT NOT NULL, start TEXT NOT NULL, tenure INTEGER NOT NULL,
 collateral_type TEXT NOT NULL DEFAULT 'None', collateral_desc TEXT NOT NULL DEFAULT '',
 collateral_value BIGINT NOT NULL DEFAULT 0, guarantor_name TEXT NOT NULL DEFAULT '',
 guarantor_phone TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
 followup TEXT NOT NULL DEFAULT '', daily_interest_enabled INTEGER NOT NULL DEFAULT 1,
 bank_name TEXT NOT NULL DEFAULT 'CASH', money_type TEXT NOT NULL DEFAULT 'Lend', UNIQUE(user_id, code));
CREATE TABLE IF NOT EXISTS payments(
 id BIGSERIAL PRIMARY KEY, loan_id BIGINT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
 date TEXT NOT NULL, amount BIGINT NOT NULL CHECK(amount > 0), kind TEXT NOT NULL,
 mode TEXT NOT NULL DEFAULT 'Cash', bank_name TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS audit(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text), action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS daily_transactions(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 date TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
 amount BIGINT NOT NULL CHECK(amount > 0), type TEXT NOT NULL CHECK(type IN ('credit','debit')),
 bank_id BIGINT, category TEXT NOT NULL DEFAULT 'Others',
 note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text));
CREATE TABLE IF NOT EXISTS finance_banks(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 bank_name TEXT NOT NULL, saving_type TEXT NOT NULL DEFAULT '', baseline_balance BIGINT NOT NULL DEFAULT 0, total_disbursed BIGINT NOT NULL DEFAULT 0, total_recovered BIGINT NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS finance_inflows(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 date TEXT NOT NULL, source TEXT NOT NULL, amount BIGINT NOT NULL CHECK(amount > 0),
 lend BIGINT NOT NULL DEFAULT 0, interest BIGINT NOT NULL DEFAULT 0, expenses BIGINT NOT NULL DEFAULT 0,
 investment BIGINT NOT NULL DEFAULT 0, savings BIGINT NOT NULL DEFAULT 0, personal BIGINT NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_daily_tx_user_date ON daily_transactions(user_id,date,id);
CREATE INDEX IF NOT EXISTS ix_loans_user ON loans(user_id);
CREATE INDEX IF NOT EXISTS ix_pay_loan ON payments(loan_id);
CREATE TABLE IF NOT EXISTS money_allocations(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', amount BIGINT NOT NULL CHECK(amount > 0),
 date TEXT NOT NULL, bank_name TEXT NOT NULL, money_type TEXT NOT NULL CHECK(money_type IN ('Lend','Saving')));
CREATE INDEX IF NOT EXISTS ix_money_allocations_user ON money_allocations(user_id,date,id);
 CREATE TABLE IF NOT EXISTS bank_reconciliations(
  id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name TEXT NOT NULL, date TEXT NOT NULL, statement_balance BIGINT NOT NULL,
  ledger_balance BIGINT NOT NULL, difference BIGINT NOT NULL, note TEXT NOT NULL DEFAULT '',
  created TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text));
CREATE TABLE IF NOT EXISTS money_allocation_payments(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 allocation_id BIGINT NOT NULL REFERENCES money_allocations(id) ON DELETE CASCADE,
 amount BIGINT NOT NULL CHECK(amount > 0), date TEXT NOT NULL, bank_name TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_money_allocation_payments_alloc ON money_allocation_payments(user_id,allocation_id,date,id);
CREATE TABLE IF NOT EXISTS joint_account_entries(
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 date TEXT NOT NULL, name TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('credit','debit')),
 amount BIGINT NOT NULL CHECK(amount > 0), entry_type TEXT NOT NULL CHECK(entry_type IN ('EMI','Interest','Principal')),
 created TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text));
CREATE INDEX IF NOT EXISTS ix_joint_account_user_date ON joint_account_entries(user_id,date,id);`;

function open() {
  // On Render, never fall back to a local file: records saved there would be lost.
  if (!usePg && process.env.RENDER) {
    throw new Error('DATABASE_URL is missing. In Render open your web service > Environment, add DATABASE_URL with your Neon connection string, then redeploy.');
  }
  if (usePg) {
    const pg = require('pg');
    pg.types.setTypeParser(20, value => Number(value)); // BIGINT / BIGSERIAL fit the app's safe integer range
    const { Pool } = pg;
    pool = new Pool({ connectionString: databaseUrl, ssl: { rejectUnauthorized: true }, max: 5,
      idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
  } else {
    let DatabaseSync;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch {
      throw new Error('Set DATABASE_URL to your Neon PostgreSQL connection string, or use Node.js 22.13+ for local SQLite.');
    }
    const file = process.env.DB_PATH || path.join(__dirname, 'data', 'lendledger.db');
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    sqlite = new DatabaseSync(file);
    sqlite.exec('PRAGMA busy_timeout=15000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  }

  async function init() {
    if (usePg) {
      await pool.query(PG_SCHEMA);
      await pool.query("ALTER TABLE money_allocations ADD COLUMN IF NOT EXISTS transaction_type TEXT NOT NULL DEFAULT 'debit'");
      await pool.query("ALTER TABLE money_allocations ADD COLUMN IF NOT EXISTS saving_type TEXT NOT NULL DEFAULT ''");
      // Entry time (UTC ISO) so history can be ordered by date and time. Older rows stay ''.
      for (const t of ['loans', 'payments', 'money_allocations', 'money_allocation_payments']) await pool.query(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS created TEXT NOT NULL DEFAULT ''`);
       await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS followup TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS daily_interest_enabled INTEGER NOT NULL DEFAULT 1");
      await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT 'CASH'");
      await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS money_type TEXT NOT NULL DEFAULT 'Lend'");
      await pool.query("ALTER TABLE payments ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE money_allocation_payments ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE daily_transactions ADD COLUMN IF NOT EXISTS bank_id BIGINT");
      await pool.query("ALTER TABLE daily_transactions ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Others'");
      await pool.query("ALTER TABLE daily_transactions ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE daily_transactions ADD COLUMN IF NOT EXISTS baseline_balance BIGINT NOT NULL DEFAULT 0");
      await pool.query("ALTER TABLE finance_banks ADD COLUMN IF NOT EXISTS saving_type TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_secret TEXT NOT NULL DEFAULT ''");
      await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_expires BIGINT NOT NULL DEFAULT 0");
      await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE");
      await pool.query("CREATE TABLE IF NOT EXISTS login_challenges(token TEXT PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0)");
      await pool.query("CREATE TABLE IF NOT EXISTS joint_account_entries(id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,bank_name TEXT NOT NULL DEFAULT 'ICICI' CHECK(bank_name IN ('ICICI','SBI')),date TEXT NOT NULL,name TEXT NOT NULL,direction TEXT NOT NULL CHECK(direction IN ('credit','debit')),amount BIGINT NOT NULL CHECK(amount>0),entry_type TEXT NOT NULL CHECK(entry_type IN ('EMI','Interest','Principal')),created TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text))");
      await pool.query("ALTER TABLE joint_account_entries ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT 'ICICI'");
      await pool.query("CREATE INDEX IF NOT EXISTS ix_joint_account_user_date ON joint_account_entries(user_id,date,id)");
      await pool.query("CREATE INDEX IF NOT EXISTS ix_joint_account_user_bank_date ON joint_account_entries(user_id,bank_name,date,id)");
    } else {
      sqlite.exec(SQLITE_SCHEMA);
      const loanCols = sqlite.prepare('PRAGMA table_info(loans)').all().map(c => c.name);
      if (!loanCols.includes('followup')) sqlite.exec("ALTER TABLE loans ADD COLUMN followup TEXT NOT NULL DEFAULT ''");
      if (!loanCols.includes('daily_interest_enabled')) sqlite.exec('ALTER TABLE loans ADD COLUMN daily_interest_enabled INTEGER NOT NULL DEFAULT 1');
      if (!loanCols.includes('bank_name')) sqlite.exec("ALTER TABLE loans ADD COLUMN bank_name TEXT NOT NULL DEFAULT 'CASH'");
      if (!loanCols.includes('money_type')) sqlite.exec("ALTER TABLE loans ADD COLUMN money_type TEXT NOT NULL DEFAULT 'Lend'");
      const allocationCols = sqlite.prepare('PRAGMA table_info(money_allocations)').all().map(c => c.name);
       if (!allocationCols.includes('transaction_type')) sqlite.exec("ALTER TABLE money_allocations ADD COLUMN transaction_type TEXT NOT NULL DEFAULT 'debit'");
       if (!allocationCols.includes('saving_type')) sqlite.exec("ALTER TABLE money_allocations ADD COLUMN saving_type TEXT NOT NULL DEFAULT ''");
       for (const t of ['loans', 'payments', 'money_allocations', 'money_allocation_payments']) {
         if (!sqlite.prepare(`PRAGMA table_info(${t})`).all().some(c => c.name === 'created')) sqlite.exec(`ALTER TABLE ${t} ADD COLUMN created TEXT NOT NULL DEFAULT ''`);
       }
       const dailyCols = sqlite.prepare('PRAGMA table_info(daily_transactions)').all().map(c => c.name);
      if (!dailyCols.includes('bank_id')) sqlite.exec('ALTER TABLE daily_transactions ADD COLUMN bank_id INTEGER');
      if (!dailyCols.includes('category')) sqlite.exec("ALTER TABLE daily_transactions ADD COLUMN category TEXT NOT NULL DEFAULT 'Others'");
      if (!dailyCols.includes('bank_name')) sqlite.exec("ALTER TABLE daily_transactions ADD COLUMN bank_name TEXT NOT NULL DEFAULT ''");
      if (!dailyCols.includes('baseline_balance')) sqlite.exec('ALTER TABLE daily_transactions ADD COLUMN baseline_balance INTEGER NOT NULL DEFAULT 0');
      const paymentCols = sqlite.prepare('PRAGMA table_info(payments)').all().map(c => c.name);
      if (!paymentCols.includes('bank_name')) sqlite.exec("ALTER TABLE payments ADD COLUMN bank_name TEXT NOT NULL DEFAULT ''");
      const allocationPaymentCols = sqlite.prepare('PRAGMA table_info(money_allocation_payments)').all().map(c => c.name);
      if (!allocationPaymentCols.includes('bank_name')) sqlite.exec("ALTER TABLE money_allocation_payments ADD COLUMN bank_name TEXT NOT NULL DEFAULT ''");
      const bankCols = sqlite.prepare('PRAGMA table_info(finance_banks)').all().map(c => c.name);
      if (!bankCols.includes('saving_type')) sqlite.exec("ALTER TABLE finance_banks ADD COLUMN saving_type TEXT NOT NULL DEFAULT ''");
      const userCols = sqlite.prepare('PRAGMA table_info(users)').all().map(c => c.name);
      if (!userCols.includes('totp_secret')) sqlite.exec("ALTER TABLE users ADD COLUMN totp_secret TEXT NOT NULL DEFAULT ''");
      if (!userCols.includes('totp_pending_secret')) sqlite.exec("ALTER TABLE users ADD COLUMN totp_pending_secret TEXT NOT NULL DEFAULT ''");
      if (!userCols.includes('totp_pending_expires')) sqlite.exec("ALTER TABLE users ADD COLUMN totp_pending_expires INTEGER NOT NULL DEFAULT 0");
      if (!userCols.includes('totp_enabled')) sqlite.exec("ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
      sqlite.exec("CREATE TABLE IF NOT EXISTS login_challenges(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0)");
      sqlite.exec("CREATE TABLE IF NOT EXISTS joint_account_entries(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,bank_name TEXT NOT NULL DEFAULT 'ICICI' CHECK(bank_name IN ('ICICI','SBI')),date TEXT NOT NULL,name TEXT NOT NULL,direction TEXT NOT NULL CHECK(direction IN ('credit','debit')),amount INTEGER NOT NULL CHECK(amount>0),entry_type TEXT NOT NULL CHECK(entry_type IN ('EMI','Interest','Principal')),created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
      const jointCols = sqlite.prepare('PRAGMA table_info(joint_account_entries)').all().map(c => c.name);
      if (!jointCols.includes('bank_name')) sqlite.exec("ALTER TABLE joint_account_entries ADD COLUMN bank_name TEXT NOT NULL DEFAULT 'ICICI'");
      sqlite.exec("CREATE INDEX IF NOT EXISTS ix_joint_account_user_date ON joint_account_entries(user_id,date,id)");
      sqlite.exec("CREATE INDEX IF NOT EXISTS ix_joint_account_user_bank_date ON joint_account_entries(user_id,bank_name,date,id)");
    }
  }
  function convert(sql) {
    let i = 0;
    return sql.replace(/\?/g, () => '$' + (++i));
  }
  async function query(sql, params = []) {
    const client = storage.getStore();
    if (usePg) {
      const result = await (client || pool).query(convert(sql), params);
      return { rows: result.rows, rowCount: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    }
    const target = client || sqlite;
    const stmt = target.prepare(sql);
    if (/^\s*SELECT\b/i.test(sql) || /^\s*PRAGMA\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
      const rows = stmt.all(...params);
      return { rows, rowCount: rows.length, lastInsertRowid: rows[0]?.id };
    }
    const result = stmt.run(...params);
    return { rows: [], rowCount: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }
  async function transaction(fn) {
    if (usePg) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const value = await storage.run(client, fn);
        await client.query('COMMIT');
        return value;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally { client.release(); }
    }
    let release;
    const previous = sqliteQueue;
    sqliteQueue = new Promise(resolve => { release = resolve; });
    await previous;
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const value = await storage.run(sqlite, fn);
      sqlite.exec('COMMIT');
      return value;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    } finally { release(); }
  }
  function close() {
    if (usePg) return pool.end();
    sqlite.close();
  }
  return { init, query, transaction, close, get isPostgres() { return usePg; } };
}
module.exports = { open };
