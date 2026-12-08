'use strict';
/* Interest and overdue calculations. All money is integer paise; dates are 'YYYY-MM-DD'. No I/O here.
 - Monthly / yearly loans: interest falls due on every monthly anniversary of the start date.
   Reducing: charged on principal outstanding on that date (before that day's payments).
   Flat: charged on the original principal until the principal is fully repaid.
 - One-time loans: a single charge falls due on the maturity date.
 - Private ledger: monthly / yearly loans have no end date, so principal is never auto-marked overdue.
   Only one-time loans have a due date (start + tenure).
 - "auto" payments clear unpaid interest first (oldest first), then principal. */

class LoanError extends Error {}

function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

// Exact half-up rounding to the paisa (ROI supports up to 4 decimals).
function charge(base, roi, period) {
  const num = BigInt(base) * BigInt(Math.round(roi * 10000));
  const den = 1000000n * (period === 'year' ? 12n : 1n);
  return Number((2n * num + den) / (2n * den));
}
const bucket = d => d <= 0 ? 'Current' : d <= 30 ? 'SMA-0' : d <= 60 ? 'SMA-1' : d <= 90 ? 'SMA-2' : 'NPA';
const sum = (list, key) => list.reduce((t, x) => t + x[key], 0);
const pct = (a, b) => Math.round(a * 10000 / b) / 100;

function evaluate(loan, payments, today, accrueThrough = today) {
  const { principal, roi, period, method, start, tenure } = loan;
  const maturity = period === 'once' ? addMonths(start, tenure) : null;
  const pays = [...payments].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const horizon = pays.reduce((h, p) => p.date > h ? p.date : h, today);
  let outstanding = principal, credit = 0, cycle = 1, i = 0, chosen = 0; // chosen: early "Interest only" money
  const charges = [], ledger = [];
  const nextChargeDate = () => period === 'once' ? (cycle === 1 ? maturity : null) : addMonths(start, cycle);
  const daysInDueMonth = due => {
    const [y, m] = due.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  };
  // Simple daily overdue interest on unpaid monthly interest: monthly charge / actual
  // calendar days in its due month. Accrued late interest does not itself compound.
  const accrueLate = (c, until) => {
    if (!until || until <= c.lateLastDate) return;
    if (loan.daily_interest_enabled === false || loan.daily_interest_enabled === 0 || loan.daily_interest_enabled === '0') {
      // Exception mode means monthly interest only. Waive any unpaid daily
      // overdue interest already accrued, while preserving the billed monthly
      // interest balance and any daily interest that was already paid.
      c.unpaid = Math.max(0, c.unpaid - c.lateUnpaid);
      c.lateCharged = Math.max(0, c.lateCharged - c.lateUnpaid);
      c.lateUnpaid = 0;
      c.lateBase = 0;
      c.dailyActive = false;
      // Move the checkpoint forward so re-enabling later never back-charges
      // the period during which daily overdue interest was disabled.
      c.lateLastDate = until;
      return;
    }
    if (!c.dailyActive || !c.baseUnpaid || !c.lateBase) return;
    const days = Math.max(0, daysBetween(c.lateLastDate, until));
    if (!days) return;
    const den = daysInDueMonth(c.due);
    const accrued = Math.floor((c.lateBase * days + Math.floor(den / 2)) / den);
    c.lateCharged += accrued;
    c.lateUnpaid += accrued;
    c.unpaid = c.baseUnpaid + c.lateUnpaid;
    c.lateLastDate = until;
  };

  for (;;) {
    const cd = nextChargeDate();
    const p = pays[i];
    // On the same day the charge is raised before the payment is applied.
    if (cd !== null && cd <= horizon && (!p || cd <= p.date)) {
      const base = method === 'flat' ? (outstanding > 0 || period === 'once' ? principal : 0) : outstanding;
      const amount = charge(base, roi, period);
      if (amount) {
        // Daily overdue interest is only for the current monthly billing cycle.
        // When the next monthly interest is billed, waive any unpaid daily accrual
        // from the previous cycle; older monthly principal-interest bills remain due.
        for (const prior of charges) {
          if (prior.lateUnpaid > 0) {
            prior.unpaid = Math.max(0, prior.unpaid - prior.lateUnpaid);
            prior.lateCharged = Math.max(0, prior.lateCharged - prior.lateUnpaid);
            prior.lateUnpaid = 0;
          }
          prior.lateBase = 0;
          prior.dailyActive = false;
          prior.lateLastDate = cd;
        }
        const used = Math.min(credit, amount);
        credit -= used;
        const baseUnpaid = amount - used;
        charges.push({ due: cd, base, amount, unpaid: baseUnpaid, baseUnpaid,
          daily_interest_per_day: amount / daysInDueMonth(cd) / 100,
          lateBase: baseUnpaid, lateUnpaid: 0, lateCharged: 0, lateLastDate: cd, dailyActive: true });
      }
      cycle++;
      continue;
    }
    if (!p) break;
    i++;
    // Bring all earlier unpaid interest forward to this payment date before allocating it.
    for (const c of charges) if (c.due < p.date) accrueLate(c, p.date);
    const unpaid = sum(charges, 'unpaid');
    let toInt = 0, toPri = 0;
    if (p.kind === 'principal') toPri = p.amount;
    else if (p.kind === 'interest') toInt = p.amount;
    else {
      toInt = Math.min(p.amount, unpaid);
      toPri = Math.min(p.amount - toInt, outstanding);
      toInt = p.amount - toPri; // anything extra is interest paid early
    }
    if (toPri > outstanding) {
      throw new LoanError(`Payment on ${p.date} is more than the amount payable. Principal left: Rs ${(outstanding / 100).toFixed(2)}, interest due: Rs ${(unpaid / 100).toFixed(2)}.`);
    }
    outstanding -= toPri;
    let rest = toInt;
    for (const c of charges) {
      const used = Math.min(c.unpaid, rest);
      // Allocate to accrued late interest first, then the original unpaid charge.
      const lateUsed = Math.min(c.lateUnpaid, used);
      c.lateUnpaid -= lateUsed;
      const baseUsed = Math.min(c.baseUnpaid, used - lateUsed);
      c.baseUnpaid -= baseUsed;
      c.lateBase = c.baseUnpaid;
      c.unpaid = c.baseUnpaid + c.lateUnpaid;
      rest -= used;
    }
    credit += rest; // interest paid in advance
    if (p.kind === 'interest') chosen += rest;
    ledger.push({ ...p, to_interest: toInt, to_principal: toPri, balance: outstanding });
  }

  // "Interest only" payments are always accepted. Extra money from an "Interest first" payment
  // can never be more than the interest that can still be charged (guards against typing mistakes).
  if (credit > chosen) {
    const finished = (period === 'once' && cycle > 1) || (outstanding === 0 && period !== 'once');
    let limit = finished ? 0 : charge(method === 'flat' ? principal : outstanding, roi, period);
    if (credit - chosen > limit) throw new LoanError('Payment is more than the amount payable on this loan.');
  }

  // Accrue through the requested actual date. Dashboard month-end projections may
  // include charges due later in the month, but must not accrue late fees into future days.
  for (const c of charges) if (c.due < accrueThrough) accrueLate(c, accrueThrough);
  const interestPaid = sum(ledger, 'to_interest');
  const principalPaid = principal - outstanding;
  const interestDue = sum(charges, 'unpaid');
  const lateInterestCharged = sum(charges, 'lateCharged');
  // A one-time charge still to come.
  const pendingOnce = period === 'once' && cycle === 1
    ? Math.max(charge(method === 'flat' ? principal : outstanding, roi, period) - credit, 0) : 0;

  const late = charges.filter(c => c.unpaid && c.due < today);
  const overdueInterest = sum(late, 'unpaid');
  const overduePrincipal = maturity && maturity < today ? outstanding : 0;
  const dates = late.map(c => c.due).concat(overduePrincipal ? [maturity] : []).sort();
  const dpd = dates.length ? daysBetween(dates[0], today) : 0;
  const closed = outstanding === 0 && interestDue === 0 && pendingOnce === 0;

  let nextDate = null, nextAmount = 0;
  if (!closed) {
    // If interest was paid early, carry that credit forward across the upcoming
    // anniversary dates. A fully prepaid cycle is no longer the next due date.
    let projectedCycle = cycle;
    let projectedCredit = credit;
    let cd = period === 'once' ? (projectedCycle === 1 ? maturity : null) : addMonths(start, projectedCycle);
    if (period !== 'once') {
      while (cd !== null && cd > today) {
        const projectedBase = method === 'flat' ? (outstanding > 0 ? principal : 0) : outstanding;
        const projectedCharge = charge(projectedBase, roi, period);
        if (!projectedCharge || projectedCredit < projectedCharge) break;
        projectedCredit -= projectedCharge;
        projectedCycle++;
        cd = addMonths(start, projectedCycle);
      }
    }
    if (cd !== null && outstanding + pendingOnce > 0) {
      nextDate = cd;
      nextAmount = period === 'once' ? pendingOnce
        : Math.max(charge(method === 'flat' && outstanding ? principal : outstanding, roi, period) - projectedCredit, 0);
      if (cd === maturity) nextAmount += outstanding;
    } else if (outstanding && maturity && maturity >= today) {
      nextDate = maturity;
      nextAmount = outstanding;
    }
  }

  // Interest on the principal left now, and what must be collected to close the loan today.
  const monthInterest = outstanding > 0 ? charge(method === 'flat' ? principal : outstanding, roi, period) : 0;
  // Do not demand the next monthly cycle early when a borrower closes a loan.
  // Monthly/yearly interest becomes payable only on its anniversary and is already
  // represented in interestDue when that date has arrived. One-time loans retain
  // their maturity charge through pendingOnce.
  const currentUnbilled = period === 'once' ? pendingOnce : 0;

  // Dues that have fallen due so far (today included), for collection efficiency.
  const due = charges.filter(c => c.due <= today);
  let fallen = sum(due, 'amount'), fallenUnpaid = sum(due, 'unpaid');
  if (maturity && maturity <= today) { fallen += principal; fallenUnpaid += outstanding; }

  return {
    maturity, outstanding, principal_paid: principalPaid, interest_paid: interestPaid,
    interest_charged: sum(charges, 'amount') + lateInterestCharged, late_interest_charged: lateInterestCharged, interest_due: interestDue, advance_interest: credit,
    total_received: principalPaid + interestPaid, overdue_interest: overdueInterest,
    overdue_principal: overduePrincipal, overdue_amount: overdueInterest + overduePrincipal, dpd,
    bucket: closed ? 'Closed' : bucket(dpd), status: closed ? 'Closed' : dpd ? 'Overdue' : 'Active',
    // Break-even: interest collected compared with the principal given.
    cover_pct: pct(interestPaid, principal), to_breakeven: Math.max(principal - interestPaid, 0),
    beyond_breakeven: Math.max(interestPaid - principal, 0), net_cash: principalPaid + interestPaid - principal,
    next_date: nextDate, next_amount: nextAmount,
    month_interest: monthInterest,
    daily_interest_rate: monthInterest / daysInDueMonth(today) / 100,
    daily_interest_enabled: loan.daily_interest_enabled !== false && loan.daily_interest_enabled !== 0 && loan.daily_interest_enabled !== '0',
    current_unbilled: currentUnbilled, fallen, fallen_paid: fallen - fallenUnpaid, charges, ledger,
  };
}

module.exports = { LoanError, addMonths, evaluate, pct };
