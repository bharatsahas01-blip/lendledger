'use strict';
/* Fictional sample borrowers so a buyer can see the dashboard working. */
const { addMonths } = require('./engine');
const MARK = 'Sample record';

function build(today) {
  // name, principal, roi, period, method, months ago, tenure, payments made, amount each, collateral, value
  const rows = [
    ['Sample Ravi', 10000, 10, 'month', 'reducing', 4, 12, 3, 1000, 'Gold', 18000],
    ['Sample Priya', 100000, 2, 'month', 'flat', 11, 24, 11, 2000, 'Property', 400000],
    ['Sample Imran', 50000, 3, 'month', 'reducing', 6, 12, 2, 1500, 'Vehicle', 70000],
    ['Sample Lakshmi', 25000, 18, 'year', 'reducing', 9, 12, 9, 2500, 'None', 0],
    ['Sample Joseph', 75000, 2.5, 'month', 'flat', 8, 6, 3, 1875, 'Gold', 90000],
    ['Sample Meena', 10000, 10, 'month', 'flat', 11, 24, 11, 1000, 'None', 0],
    ['Sample Arjun', 200000, 14, 'year', 'reducing', 5, 36, 5, 9000, 'Property', 650000],
    ['Sample Farah', 15000, 3, 'month', 'reducing', 1, 6, 0, 0, 'Document', 0],
  ];
  const base = today.slice(0, 8) + String(Math.min(Number(today.slice(8)), 20)).padStart(2, '0');
  return rows.map(([name, principal, roi, period, method, ago, tenure, paid, each, col, value], n) => {
    const start = addMonths(base, -ago), g = n % 2 === 0;
    const loan = { name, phone: `90000 0000${n}`, principal, roi, period, method, start, tenure,
      bank_name: ['SBI', 'KOTAK', 'ICICI', 'AXIS', 'CASH'][n % 5], money_type: 'Interest',
      collateral_type: col, collateral_value: value, collateral_desc: col === 'None' ? '' : 'Sample ' + col.toLowerCase(),
      guarantor_name: g ? `Sample Guarantor ${n + 1}` : '', guarantor_phone: g ? `80000 0000${n}` : '', notes: MARK,
      followup: new Date(Date.parse(today) + (n - 2) * 864e5).toISOString().slice(0, 10) };
    const pays = Array.from({ length: paid }, (_, k) => [addMonths(start, k + 1), each]);
    return [loan, pays];
  });
}
module.exports = { build, MARK };
