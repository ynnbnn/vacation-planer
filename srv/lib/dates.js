/**
 * Date helpers working on plain ISO date strings (YYYY-MM-DD).
 * All arithmetic is done in UTC so that timezones and DST never shift a day.
 */

const DAY_MS = 24 * 60 * 60 * 1000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function assertDate(date, name = 'date') {
  if (typeof date !== 'string' || !ISO_DATE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00Z'))) {
    throw new TypeError(`${name} must be an ISO date (YYYY-MM-DD), got ${date}`)
  }
  return date
}

function toUtc(date) {
  return Date.parse(assertDate(date) + 'T00:00:00Z')
}

function fromUtc(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addDays(date, days) {
  return fromUtc(toUtc(date) + days * DAY_MS)
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date) {
  return new Date(toUtc(date)).getUTCDay()
}

export function isWeekend(date) {
  const d = weekday(date)
  return d === 0 || d === 6
}

/** All dates from `from` to `to` (both inclusive). Empty if from > to. */
export function eachDay(from, to) {
  const days = []
  for (let ms = toUtc(from), end = toUtc(to); ms <= end; ms += DAY_MS) days.push(fromUtc(ms))
  return days
}

/** Monday of the ISO week containing `date`. */
export function startOfWeek(date) {
  return addDays(date, -((weekday(date) + 6) % 7))
}

export function endOfWeek(date) {
  return addDays(startOfWeek(date), 6)
}

export function startOfMonth(date) {
  return date.slice(0, 8) + '01'
}

export function endOfMonth(date) {
  const [y, m] = date.split('-').map(Number)
  return fromUtc(Date.UTC(y, m, 0)) // day 0 of next month = last day of this month
}

export function yearOf(date) {
  return Number(date.slice(0, 4))
}

export const minDate = (a, b) => (a <= b ? a : b)
export const maxDate = (a, b) => (a >= b ? a : b)

/** Today's date in Swiss local time. */
export function todayLocal(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' })
}

/**
 * Formats seconds as h:mm, rounded to whole minutes.
 * @param {number} seconds
 * @param {{ sign?: boolean }} [options] sign: always prefix + or − (for balances)
 */
export function formatDuration(seconds, { sign = false } = {}) {
  const minutes = Math.round(Math.abs(seconds) / 60)
  const text = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
  if (minutes === 0) return sign ? '±0:00' : '0:00'
  if (seconds < 0) return `−${text}`
  return sign ? `+${text}` : text
}
