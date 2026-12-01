import { eachDay, maxDate, minDate, addDays } from './dates.js'

/**
 * Vacation balance per calendar year.
 *  - taken:   Kimai entries "Abwesenheit / Ferien" of the year up to and including `asOf`
 *             (also before the balance cutoff date)
 *  - planned: future vacation days — Kimai vacation entries after `asOf` plus
 *             planned absences of type VACATION on workdays from `asOf` on that have
 *             no Kimai entry yet (so nothing is counted twice). "Today" counts as
 *             planned as long as nothing is recorded, matching the balance that
 *             runs up to yesterday.
 *  - open:    entitlement − taken − planned (unplanned days; the rest of a year stays
 *             valid until 31.01. of the following year, see vacationLedger)
 */

export const ABSENCE_TYPES = Object.freeze({ VACATION: 'VACATION', COMPENSATION: 'COMPENSATION', DAYOFF: 'DAYOFF' })

const round2 = n => Math.round(n * 100) / 100

/**
 * Workdays covered by planned absences, considering only days after `after`
 * and without any Kimai entry. Overlapping absences count each day once.
 * @param {object} p
 * @param {Array<{dateFrom: string, dateTo: string, type_code: string}>} p.absences
 * @param {import('./calendar.js').WorkCalendar} p.calendar
 * @param {string} p.after        only days strictly after this date count
 * @param {Set<string>} p.kimaiDates  dates that already have Kimai entries
 * @param {string} [p.type]       absence type filter
 * @param {string} [p.from]       optional range limit (inclusive)
 * @param {string} [p.to]         optional range limit (inclusive)
 * @returns {string[]} sorted dates
 */
export function plannedDays({ absences, calendar, after, kimaiDates, type, from, to }) {
  const days = new Set()
  for (const a of absences) {
    if (type && a.type_code !== type) continue
    if (!a.dateFrom || !a.dateTo) continue
    const start = maxDate(maxDate(a.dateFrom, addDays(after, 1)), from ?? a.dateFrom)
    const end = minDate(a.dateTo, to ?? a.dateTo)
    for (const d of eachDay(start, end)) {
      if (calendar.isWorkday(d) && !kimaiDates.has(d)) days.add(d)
    }
  }
  return [...days].sort()
}

/** Deadline (inclusive) until which the rest of `year` stays valid, e.g. 2027-01-31 for 2026. */
export function vacationDeadline(year, config) {
  return `${year + 1}-${config.vacationCarryOverUntil ?? '01-31'}`
}

/**
 * Vacation days in chronological order: Kimai vacation entries (taken up to `asOf`,
 * booked in advance after it) and planned VACATION absences from `asOf` on that have
 * no Kimai entry yet.
 * @returns {Array<{ date: string, days: number, kind: 'taken'|'planned' }>}
 */
export function vacationDays({ entries, absences, calendar, asOf, config }) {
  const perDay = config.targetSecondsPerDay
  const { absence } = config.kimai.projects
  const { vacation } = config.kimai.activities
  const list = entries
    .filter(e => e.project === absence && e.activity === vacation && e.duration)
    .map(e => ({ date: e.date, days: e.duration / perDay, kind: e.date <= asOf ? 'taken' : 'planned' }))
  const kimaiDates = new Set(entries.map(e => e.date))
  for (const date of plannedDays({ absences, calendar, after: addDays(asOf, -1), kimaiDates, type: ABSENCE_TYPES.VACATION })) {
    list.push({ date, days: 1, kind: 'planned' })
  }
  return list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * Vacation ledger per year, from `config.vacationStartYear` up to `untilYear`.
 *
 * Each year Y has two pools:
 *  - the rest of Y−1, valid until 31.01.Y (carry-over)
 *  - the entitlement of Y, valid until 31.01.Y+1
 * Vacation days are assigned chronologically: days in January first reduce the
 * carry-over, everything else the entitlement. A carry-over left on 1.2. expires.
 * If more days are used than available, the deficit is deducted from the next
 * year's entitlement.
 *
 * @returns {Map<number, object>} per year: carry-over and entitlement figures (days)
 */
export function vacationLedger({ days, config, untilYear }) {
  const startYear = config.vacationStartYear ?? untilYear
  const ledger = new Map()
  let rest = config.vacationOpeningBalance ?? 0 // rest of the previous year (may be negative)
  for (let year = startYear; year <= untilYear; year++) {
    const carryDeadline = vacationDeadline(year - 1, config)
    const carry = { days: Math.max(0, rest), taken: 0, planned: 0 }
    const deducted = Math.max(0, -rest)
    const own = { days: config.vacationDaysPerYear - deducted, taken: 0, planned: 0 }
    let carryLeft = carry.days
    let ownLeft = own.days
    for (const d of days) {
      if (d.date < `${year}-01-01` || d.date > `${year}-12-31`) continue
      let amount = d.days
      if (d.date <= carryDeadline && carryLeft > 0) {
        const use = Math.min(carryLeft, amount)
        carryLeft -= use
        carry[d.kind] += use
        amount -= use
      }
      ownLeft -= amount
      own[d.kind] += amount
    }
    // January days of the previous year's ledger entry reduced its rest → book them there too
    const prev = ledger.get(year - 1)
    if (prev) {
      prev.takenDays = round2(prev.takenDays + carry.taken)
      prev.plannedDays = round2(prev.plannedDays + carry.planned)
      prev.openDays = round2(prev.entitlementDays - prev.takenDays - prev.plannedDays)
    }
    ledger.set(year, {
      year,
      carryOverYear: year - 1,
      carryOverDays: round2(carry.days),
      carryOverTakenDays: round2(carry.taken),
      carryOverPlannedDays: round2(carry.planned),
      carryOverOpenDays: round2(carryLeft),
      carryOverDeadline: carryDeadline,
      deductedDays: round2(deducted),
      entitlementDays: round2(own.days),
      takenDays: round2(own.taken),
      plannedDays: round2(own.planned),
      openDays: round2(ownLeft),
      deadline: vacationDeadline(year, config)
    })
    rest = ownLeft
  }
  return ledger
}

/**
 * Vacation summary of one calendar year as of `asOf`.
 *  - entitlement / taken / planned / open refer to the year's own entitlement; days
 *    taken or planned in January of the following year that reduce its rest are included
 *  - carryOver* fields describe the rest of the previous year (valid until 31.01.)
 *
 * @param {object} p
 * @param {number} p.year
 * @param {Array<{date: string, duration: number, project: string, activity: string}>} p.entries
 *        Kimai entries from 1.1. of the start year up to 31.01. of the following year
 * @param {Array} p.absences       planned absences
 * @param {import('./calendar.js').WorkCalendar} p.calendar
 * @param {string} p.asOf          reference date ("today")
 * @param {object} p.config        planner configuration
 */
export function vacationSummary({ year, entries, absences, calendar, asOf, config }) {
  const days = vacationDays({ entries, absences, calendar, asOf, config })
  const cfg = { ...config, vacationStartYear: Math.min(config.vacationStartYear ?? year, year) }
  const row = vacationLedger({ days, config: cfg, untilYear: year + 1 }).get(year)

  // Free workdays (no Kimai entry, nothing planned) from asOf until a deadline
  const kimaiDates = new Set(entries.map(e => e.date))
  const blocked = new Set([...kimaiDates, ...plannedDays({ absences, calendar, after: addDays(asOf, -1), kimaiDates })])
  const freeWorkdays = (from, to) => (from > to ? 0 : calendar.workdaysBetween(from, to).filter(d => !blocked.has(d)).length)
  const remainingWorkdays = freeWorkdays(maxDate(asOf, `${year}-01-01`), row.deadline)
  const carryOverRemainingWorkdays = freeWorkdays(maxDate(asOf, `${year}-01-01`), row.carryOverDeadline)
  const carryOverExpired = asOf > row.carryOverDeadline

  return {
    ...row,
    asOf,
    remainingWorkdays,
    carryOverExpired,
    ...combineWarnings([
      // the rest of the previous year is the more urgent one (deadline this January)
      carryOverWarning({ row, expired: carryOverExpired, remainingWorkdays: carryOverRemainingWorkdays }),
      expiryWarning({ year, openDays: row.openDays, remainingWorkdays, deadline: row.deadline })
    ])
  }
}

/**
 * Days of all pools whose deadline lies within [from, to] that are neither taken nor
 * planned – they would expire. Returns the total and the last deadline concerned.
 */
export function expiringDays({ entries, absences, calendar, asOf, config, from, to }) {
  const days = vacationDays({ entries, absences, calendar, asOf, config })
  const lastYear = Number(to.slice(0, 4))
  const cfg = { ...config, vacationStartYear: Math.min(config.vacationStartYear ?? lastYear, lastYear) }
  const ledger = vacationLedger({ days, config: cfg, untilYear: lastYear + 1 })
  let total = 0
  let deadline = null
  for (const row of ledger.values()) {
    if (row.deadline >= from && row.deadline <= to) {
      total += Math.max(0, row.openDays)
      deadline = row.deadline
    }
  }
  return { expiringDays: round2(total), deadline }
}

/** Next vacation deadline on or after `date` (e.g. 2027-01-31 for 2026-11-06). */
export function nextDeadline(date, config) {
  const year = Number(date.slice(0, 4))
  const thisYear = vacationDeadline(year - 1, config)
  return date <= thisYear ? thisYear : vacationDeadline(year, config)
}

function fmtDays(n) {
  const s = Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ',')
  return `${s} ${n === 1 ? 'Ferientag' : 'Ferientage'}`
}

const formatCH = iso => iso.split('-').reverse().join('.')
const verb = (n, singular, plural) => (n === 1 ? singular : plural)
const LEVEL = { none: 0, warning: 1, error: 2 }

function combineWarnings(list) {
  const active = list.filter(w => w.warning)
  if (!active.length) return { warningLevel: 'none', warning: null }
  const warningLevel = active.reduce((lvl, w) => (LEVEL[w.warningLevel] > LEVEL[lvl] ? w.warningLevel : lvl), 'none')
  return { warningLevel, warning: active.map(w => w.warning).join(' ') }
}

/** Warning when days of the year's entitlement would expire at its deadline (31.01. of the following year). */
export function expiryWarning({ year, openDays, remainingWorkdays, deadline }) {
  const until = formatCH(deadline)
  if (openDays < 0) {
    return {
      warningLevel: 'warning',
      warning: `${fmtDays(-openDays)} mehr bezogen bzw. geplant als Anspruch ${year} – werden vom Anspruch ${year + 1} abgezogen.`
    }
  }
  if (openDays === 0) return { warningLevel: 'none', warning: null }
  if (openDays > remainingWorkdays) {
    return {
      warningLevel: 'error',
      warning: `${fmtDays(openDays)} ${year} ${verb(openDays, 'ist', 'sind')} ungeplant, aber bis ${until} bleiben nur noch ${remainingWorkdays} freie Arbeitstage – ${fmtDays(round2(openDays - remainingWorkdays))} ${verb(round2(openDays - remainingWorkdays), 'verfällt', 'verfallen')} sicher.`
    }
  }
  return { warningLevel: 'warning', warning: `${fmtDays(openDays)} ${year} ${verb(openDays, 'ist', 'sind')} noch ungeplant und ${verb(openDays, 'verfällt', 'verfallen')} am ${until}.` }
}

/** Warning about the rest of the previous year (only relevant until its deadline). */
export function carryOverWarning({ row, expired, remainingWorkdays }) {
  const open = row.carryOverOpenDays
  if (open <= 0 || expired) return { warningLevel: 'none', warning: null }
  const until = formatCH(row.carryOverDeadline)
  const rest = `${open} ${open === 1 ? 'Resttag' : 'Resttage'} ${row.carryOverYear}`
  if (open > remainingWorkdays) {
    return { warningLevel: 'error', warning: `${rest} ${verb(open, 'ist', 'sind')} ungeplant, bis ${until} bleiben nur ${remainingWorkdays} freie Arbeitstage.` }
  }
  return { warningLevel: 'warning', warning: `${rest} ${verb(open, 'ist', 'sind')} noch ungeplant und ${verb(open, 'verfällt', 'verfallen')} am ${until}.` }
}
