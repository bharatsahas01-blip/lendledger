# LendLedger: private loan tracker for lenders

## Run on your computer
1. You need Node.js 22.13 or newer (check with `node -v`).
2. Unzip, open the folder in VS Code, and run `npm install`.
3. Run `node app.js`.
4. Open http://127.0.0.1:8000, create an account, and click "Load sample data" to try it.
5. Local mode uses SQLite. To use Neon locally, set `DATABASE_URL` to your Neon connection string before starting.

The `pg` package is used for Neon PostgreSQL. Without `DATABASE_URL`, local development uses SQLite at `data/lendledger.db`.

## Features
- Separate account per lender. Each sees only their own borrowers, payments, exports and activity.
- Loan ID, name, phone, principal, ROI, start date, overdue status, days overdue, next follow-up date, collateral, guarantor
- Monthly interest on the principal left
- Payment split into interest and principal; statement printing; WhatsApp reminder
- Interest cover against principal, break-even tracking, net cash position
- Days-late summary, follow-up list, 12-month chart, CSV export, activity log

## Interest rules (confirm these match how you lend)
| Rule | Behaviour |
|---|---|
| Billing | Monthly and yearly loans bill on each monthly anniversary. One-time loans bill at maturity. |
| Reducing | Principal left on the due date x rate. Payments made on the due date itself apply after billing. No daily pro-rating. |
| Flat | Original principal x rate until fully repaid. |
| Allocation | "Interest first" clears billed unpaid interest, then principal; extra is held as early interest. "Interest only" payments are accepted at any time and count as interest collected. |
| Overdue | Days since the oldest unpaid due date. Only one-time loans have a principal due date. |
| Break-even | Interest collected / principal given. 100% = break-even. |

Example: 10,000 at 10% per month, reducing; 5,000 principal repaid before the due date; interest billed = 500.

Monthly and yearly loans have no end date. Set a next follow-up date on each loan.

## Not included
EMI schedules, penalty interest, waivers/write-offs, staff roles, KYC document upload, SMS/payment
gateway integration, email password reset.

## Payments and revenue
- Every payment has a compulsory Interest field. Billed unpaid interest must be collected with any principal.
- Closing a loan also needs the current month's interest (full month, no day-wise calculation).
- Revenue is interest actually received. Principal returned and unpaid interest are not revenue.
- Quarters follow the April-March financial year.

## Admin
    node manage.js users
    node manage.js reset-password someone@example.com NewPassword123
    node manage.js backup
The person who runs the server can read the database file and reset passwords. State this in your
customer terms.

## Settings (environment variables)
| Name | Default | Meaning |
|---|---|---|
| ALLOW_SIGNUP | 1 | Set 0 after creating your customers' accounts |
| COOKIE_SECURE | 0 | Set 1 when served over HTTPS |
| DB_PATH | data/lendledger.db | Local SQLite database path (only when DATABASE_URL is not set) |\n| DATABASE_URL | unset | Neon PostgreSQL connection string; set this on Render |
| HOST, PORT | 127.0.0.1, 8000 | Local server address |

## Tests
    node --test
