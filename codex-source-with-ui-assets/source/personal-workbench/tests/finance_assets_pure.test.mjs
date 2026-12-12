
import assert from 'node:assert/strict';
import {
  dateTimestamp,
  normalizeInterest,
  normalizeData,
  interestDays,
  accruedInterest,
} from '../modules/finance-assets/module.js';

assert.equal(dateTimestamp('2026-02-30'), Date.UTC(2026, 2, 2));
assert.equal(dateTimestamp('not-a-date'), null);

const fixed = {
  mode: 'cash',
  amount: 1000,
  interest: {
    enabled: true,
    type: 'fixed',
    rate: 2.15,
    start: '2026-01-01',
    maturity: '2026-06-30',
    compound: true,
  },
};
assert.equal(interestDays(fixed, '2026-12-10'), 180);
assert.equal(interestDays(fixed, '2026-03-01'), 59);
const expected = 1000 * ((1 + 0.0215 / 365) ** 180 - 1);
assert.ok(Math.abs(accruedInterest(fixed, '2026-12-10') - expected) < 1e-9);

const demand = {
  mode: 'cash',
  amount: 1000,
  interest: { enabled: true, type: 'demand', rate: 2.15, start: '2026-01-01' },
};
assert.equal(interestDays(demand, '2026-12-10'), 343);
assert.ok(Math.abs(accruedInterest(demand, '2026-12-10') - 1000 * 0.0215 * 343 / 365) < 1e-9);
assert.equal(interestDays({ ...demand, mode: 'market' }, '2026-12-10'), 0);
assert.equal(interestDays({ ...demand, amount: 0 }, '2026-12-10'), 0);
assert.equal(interestDays({ ...demand, interest: { enabled: false } }, '2026-12-10'), 0);

const normalized = normalizeInterest({ enabled: true, type: 'weird', rate: 200, start: '2026-01-01', maturity: 'x', compound: 1 });
assert.equal(normalized.type, 'demand');
assert.equal(normalized.rate, 100);
assert.equal(normalized.compound, false);
assert.equal(normalized.maturity, 'x');

const data = normalizeData({
  onboarded: true,
  base: 'usd',
  accounts: [],
  plan: {},
  history: [
    { date: '2026-12-08', total: 1000, base: 'USD' },
    { date: 'bad', total: 2000, base: 'USD' },
    { date: '2026-12-09', total: 0, base: 'USD' },
    { date: '2026-12-10', total: '1200.50', base: 'cny' },
  ],
});
assert.equal(data.base, 'USD');
assert.deepEqual(data.history, [
  { date: '2026-12-08', total: 1000, base: 'USD' },
  { date: '2026-12-10', total: 1200.5, base: 'CNY' },
]);

const sameDay = normalizeData({
  history: [
    { date: '2026-12-10', total: 1200, base: 'CNY', updated_at: 'old' },
    { date: '2026-12-10', total: 1234.56, base: 'CNY', updated_at: 'new' },
  ],
});
assert.deepEqual(sameDay.history, [
  { date: '2026-12-10', total: 1234.56, base: 'CNY', updated_at: 'new' },
]);
console.log('finance-assets pure tests ok');
