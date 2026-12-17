// Service plans: a service billed for a period (SEO, social media, maintenance…)
// rather than once. A plan line on an invoice carries its period: plan, start, end.
import { formatShortDate } from './fy.js';
import { periodEnd } from './handover.js';

export const PLANS = [
  { value: 'monthly', months: 1, label: 'Monthly', period: '1 month' },
  { value: 'quarterly', months: 3, label: 'Quarterly', period: '3 months' },
  { value: 'half_yearly', months: 6, label: 'Half-yearly', period: '6 months' },
  { value: 'yearly', months: 12, label: 'Yearly', period: '12 months' },
];
export const PLAN_VALUES = PLANS.map((p) => p.value);

export const planFor = (value) => PLANS.find((p) => p.value === value) || null;

/** Price of a plan for a saved service: its own plan price, else the monthly rate × months. */
export function planPrice(service, plan) {
  const p = planFor(plan);
  if (!p) return service?.rate || 0;
  return service?.planRates?.[plan] || (service?.rate || 0) * p.months;
}

/** Same day `months` later: 1 Jan + 3 months → 1 Apr. Clamped to the month's last day. */
export function addMonths(date, months) {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay)));
}

/** { plan, months, start, end } for a line, or null when it isn't a plan line. */
export function linePeriod(period) {
  const p = planFor(period?.plan);
  if (!p || !period.start) return null;
  return { plan: p.value, months: p.months, start: new Date(period.start), end: periodEnd(period.start, p.months) };
}

/** "Half-yearly plan · 6 months · 1 Jan 2027 – 30 Jun 2027" */
export function periodText(period) {
  const lp = linePeriod(period);
  if (!lp) return '';
  const p = planFor(lp.plan);
  return `${p.label} plan · ${p.period} · ${formatShortDate(lp.start)} – ${formatShortDate(lp.end)}`;
}

/**
 * Handy balance due dates for an invoice with plan lines: the start of each
 * later quarter (or month, for a quarterly plan) of the longest plan.
 */
export function planDueDates(items = []) {
  const periods = items.map((i) => linePeriod(i.period)).filter(Boolean);
  if (!periods.length) return [];
  const longest = periods.reduce((a, b) => (b.months > a.months ? b : a));
  const step = longest.months >= 6 ? 3 : 1;
  const unit = step === 3 ? 'quarter' : 'month';
  const out = [];
  for (let k = 1; k * step < longest.months && out.length < 3; k += 1) {
    out.push({ label: `Start of ${unit} ${k + 1}`, date: addMonths(longest.start, k * step) });
  }
  return out;
}
