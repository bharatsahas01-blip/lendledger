# Hosting

LendLedger supports Neon PostgreSQL for hosted deployment and SQLite for local development.

## Render + Neon
1. Create a Neon PostgreSQL project and copy its connection string privately.
2. In Render, open the LendLedger web service → Environment.
3. Add `DATABASE_URL` with the Neon connection string. Never commit it to GitHub or paste it into chat.
4. Deploy the updated repository. The app creates/updates its tables automatically at startup.
5. Keep `COOKIE_SECURE=1` for HTTPS. Set `ALLOW_SIGNUP=0` after account creation if you want to close public registration.

**Important:** Setting `DATABASE_URL` switches the app to Neon; it does not copy records from an existing SQLite database. The Neon tables start empty. Create your account again in the Neon-backed app, and only migrate existing records using a separately verified export/import. Do not delete the old deployment or SQLite files until you have confirmed what data you need.

No Render persistent disk is needed when `DATABASE_URL` points to Neon. The app uses Neon PostgreSQL for users, sessions, loans, payments and audit records.

## Local development
Run `npm install` then `node app.js`. Without `DATABASE_URL`, the app uses SQLite at `data/lendledger.db`. To use Neon locally, set `DATABASE_URL` before starting.

## Backups
For Neon, use Neon Console's backup/restore features or `pg_dump` with your private connection string. The `node manage.js backup` SQLite command is only for local SQLite mode.

## Before taking paying customers
- HTTPS on, `COOKIE_SECURE=1`, sign-up closed or controlled
- Independent security review
- Privacy policy and terms (India: Digital Personal Data Protection Act)
- Customers hold whatever money-lending registration their state or RBI rules require
