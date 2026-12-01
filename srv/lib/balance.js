import { eachDay, endOfMonth, endOfWeek, maxDate, minDate, startOfMonth, startOfWeek, addDays } from './dates.js'

/**
 * Overtime balance: actual (all Kimai entries, incl. carry-over and absences)
 * minus target (calendar), counted from the cutoff date on.
 * All durations are in seconds.
 */

/** Sums Kimai entries per date. */
export function actualByDate(entries) {
  const map = new Map()
  for (const e of entries) map.set(e.date, (map.get(e.date) ?? 0) + e.duration)
  return map
}

/** Target, actual and difference for a date range (inclusive). */
export function periodTotals({ actual, calendar, from, to }) {
  let target = 0
  let act = 0
  for (const d of eachDay(from, to)) {
    target += calendar.target(d)
    act += actual.get(d) ?? 0
  }
  return { from, to, target, actual: act, diff: act - target }
}

/**
 * Balance from the cutoff date up to and including `date`.
 * @returns {{ cutoff: string, asOf: string, target: number, actual: number, balance: number }}
 */
export function balanceAsOf({ entries, calendar, cutoff, date }) {
  if (date < cutoff) return { cutoff, asOf: date, target: 0, actual: 0, balance: 0 }
  const t = periodTotals({ actual: actualByDate(entries), calendar, from: cutoff, to: date })
  return { cutoff, asOf: date, target: t.target, actual: t.actual, balance: t.diff }
}

/**
 * Monthly overview from the cutoff month up to and including `until`.
 * The last month is cut at `until`, the first one starts at the cutoff.
 */
export function monthlyOverview({ entries, calendar, cutoff, until }) {
  const actual = actualByDate(entries)
  const rows = []
  let cumulative = 0
  for (let month = startOfMonth(cutoff); month <= until; month = addDays(endOfMonth(month), 1)) {
    const from = maxDate(month, cutoff)
    const to = minDate(endOfMonth(month), until)
    const t = periodTotals({ actual, calendar, from, to })
    cumulative += t.diff
    rows.push({ month: month.slice(0, 7), ...t, cumulative })
  }
  return rows
}

/**
 * Week (Mon–Sun) containing `date`. Every day is listed; the totals cover the
 * days up to and including `date` (so future days of the week don't count yet).
 */
export function weekOverview({ entries, calendar, date }) {
  const actual = actualByDate(entries)
  const from = startOfWeek(date)
  const to = endOfWeek(date)
  const days = eachDay(from, to).map(d => {
    const target = calendar.target(d)
    const act = actual.get(d) ?? 0
    return { date: d, target, actual: act, diff: act - target, ...dayFlags(calendar, d) }
  })
  const counted = days.filter(d => d.date <= date)
  const sum = key => counted.reduce((s, d) => s + d[key], 0)
  return {
    from,
    to,
    asOf: date,
    target: sum('target'),
    actual: sum('actual'),
    diff: sum('diff'),
    targetFullWeek: days.reduce((s, d) => s + d.target, 0),
    days
  }
}

function dayFlags(calendar, date) {
  const { holiday, customDayOff } = calendar.dayInfo(date)
  return { holiday, customDayOff }
}
