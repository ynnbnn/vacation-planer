import { addDays } from './dates.js'
import { ABSENCE_TYPES, plannedDays } from './vacation.js'

/**
 * Balance forecast for a target date.
 *
 * Assumptions:
 *  - the balance today is the balance up to and including yesterday
 *  - regular workdays from today on fulfil exactly the target time (neutral)
 *  - planned COMPENSATION days cost one target day each
 *  - planned VACATION and DAYOFF days are neutral for the balance
 *  - only workdays from today on without Kimai entries count (no double counting)
 *
 * @param {object} p
 * @param {number} p.balanceToday       balance up to yesterday (seconds)
 * @param {string} p.today
 * @param {string} p.targetDate         inclusive
 * @param {Array}  p.absences           planned absences
 * @param {import('./calendar.js').WorkCalendar} p.calendar
 * @param {Set<string>} p.kimaiDates    dates with Kimai entries
 */
export function forecast({ balanceToday, today, targetDate, absences, calendar, kimaiDates }) {
  const range = { absences, calendar, kimaiDates, after: addDays(today, -1), to: targetDate }
  const count = type => (targetDate < today ? 0 : plannedDays({ ...range, type }).length)
  const compensationDays = count(ABSENCE_TYPES.COMPENSATION)
  const vacationDays = count(ABSENCE_TYPES.VACATION)
  const dayOffDays = count(ABSENCE_TYPES.DAYOFF)
  const balanceEffect = compensationDays ? -compensationDays * calendar.targetSecondsPerDay : 0
  return {
    targetDate,
    balanceToday,
    balanceEffect,
    balanceAtTarget: balanceToday + balanceEffect,
    compensationDays,
    vacationDays,
    dayOffDays
  }
}
