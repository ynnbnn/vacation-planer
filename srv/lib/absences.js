import { formatDuration } from './dates.js'
import { ABSENCE_TYPES } from './vacation.js'

/** UI criticality values (com.sap.vocabularies.UI.v1.CriticalityType) */
export const CRITICALITY = Object.freeze({ NEUTRAL: 0, NEGATIVE: 1, CRITICAL: 2, POSITIVE: 3 })

/** Formats an ISO date as dd.MM.yyyy (de-CH). */
export function formatDateCH(date) {
  const [y, m, d] = date.split('-')
  return `${d}.${m}.${y}`
}

const days = n => `${n} ${n === 1 ? 'Tag' : 'Tage'}`
const vacationDays = n => `${n} ${n === 1 ? 'Ferientag' : 'Ferientage'}`

/**
 * Effect of a single planned absence, for display.
 *  workdays:    workdays in the range (weekends, holidays, custom days off skipped)
 *  kimaiDays:   of those, days that already have Kimai entries
 *  plannedDays: workdays from `today` on without Kimai entries — these count for the forecast
 *
 * @param {object} p
 * @param {{dateFrom: string, dateTo: string, type_code: string}} p.absence
 * @param {import('./calendar.js').WorkCalendar} p.calendar
 * @param {string} p.today
 * @param {Set<string>|null} p.kimaiDates  null if Kimai is unavailable
 */
export function absenceEffect({ absence, calendar, today, kimaiDates }) {
  const { dateFrom, dateTo, type_code: type } = absence
  if (!dateFrom || !dateTo || dateFrom > dateTo) {
    return { workdays: null, kimaiDays: null, plannedDays: null, effectText: null, effectCriticality: CRITICALITY.NEUTRAL }
  }
  const workdays = calendar.workdaysBetween(dateFrom, dateTo)
  const known = kimaiDates ?? new Set()
  const kimaiDays = workdays.filter(d => known.has(d)).length
  const planned = workdays.filter(d => d >= today && !known.has(d)).length

  let effectText
  let effectCriticality = CRITICALITY.NEUTRAL
  if (workdays.length === 0) {
    effectText = 'Kein Arbeitstag im Zeitraum'
    effectCriticality = CRITICALITY.CRITICAL
  } else if (!type) {
    effectText = 'Bitte Art wählen'
  } else if (planned === 0) {
    effectText = 'Keine Wirkung mehr (vergangen oder in Kimai erfasst)'
  } else if (type === ABSENCE_TYPES.VACATION) {
    effectText = `${vacationDays(planned)}, Saldo-neutral`
    effectCriticality = CRITICALITY.POSITIVE
  } else if (type === ABSENCE_TYPES.COMPENSATION) {
    effectText = `${formatDuration(-planned * calendar.targetSecondsPerDay)} Saldo (${days(planned)})`
    effectCriticality = CRITICALITY.CRITICAL
  } else {
    effectText = `${days(planned)} frei, Saldo-neutral`
  }

  return {
    workdays: workdays.length,
    kimaiDays: kimaiDates ? kimaiDays : null,
    plannedDays: planned,
    effectText,
    effectCriticality
  }
}

/** Absences overlapping [dateFrom, dateTo], excluding the one with `id`. */
export function overlapping(absences, { dateFrom, dateTo, id }) {
  return absences.filter(a => a.ID !== id && a.dateFrom <= dateTo && a.dateTo >= dateFrom)
}
