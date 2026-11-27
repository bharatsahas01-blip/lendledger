# Hosting

LendLedger supports Neon PostgreSQL for hosted deployment and SQLite for local development.

## Render + Neon
1. Create a Neon PostgreSQL project and copy its connection string privately.
2. In Render, open the LendLedger web service → Environment.
3. Add `DATABASE_URL` with the Neon connection string. Never commit it to GitHub or paste it into chat.
4. Deploy the updated repository. The app creates/updates its tables automatically at startup.
5. Keep `COOKIE_SECURE=1` for HTTPS. Set `ALLOW_SIGNUP=0` after account creation if you want to close public registration.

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

## Authenticator-app two-step verification
The Account page supports TOTP authenticator apps (Google Authenticator, Microsoft Authenticator, Authy, etc.). Existing accounts are not automatically enrolled; each user enables it from Account.

Before users enroll, add this Render environment variable:

- `TOTP_ENCRYPTION_KEY`: a private 64-character hexadecimal key (32 random bytes). Generate it locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and paste the output into Render → Environment. Do not commit it or share it. Keep a secure backup; changing or losing this key makes already-enrolled authenticator secrets unreadable.

The app encrypts stored TOTP secrets with AES-256-GCM. Existing PostgreSQL/SQLite databases are migrated in place with `ALTER TABLE`; loans, payments, users, and audit records are not dropped or recreated. Login challenges expire after five minutes and allow at most five OTP attempts. A full login session is issued only after successful OTP verification.
