import Holidays from 'date-holidays'
import { eachDay, isWeekend, yearOf } from './dates.js'

/**
 * Working-day calendar: weekends, public holidays (via date-holidays, adjustable
 * through overrides) and custom days off have no target time.
 */
export class WorkCalendar {
  #holidayCache = new Map()
  #lib

  /**
   * @param {object} options
   * @param {number} options.targetSecondsPerDay  target on a regular weekday (e.g. 17280 = 4:48)
   * @param {{country: string, state?: string, types?: string[]}} options.holidays
   * @param {Array<{date: string, name?: string, active?: boolean}>} [options.overrides]
   *        active=false disables a computed holiday, active=true adds one
   * @param {Array<{date: string, name: string}>} [options.customDaysOff]
   */
  constructor({ targetSecondsPerDay, holidays, overrides = [], customDaysOff = [] }) {
    this.targetSecondsPerDay = targetSecondsPerDay
    this.types = new Set(holidays.types ?? ['public'])
    this.#lib = new Holidays(holidays.country, holidays.state, { languages: ['de'] })
    this.overrides = new Map(overrides.map(o => [o.date, o]))
    this.customDaysOff = new Map(customDaysOff.map(d => [d.date, d.name]))
  }

  /** Holidays of a year as Map(date → name), overrides applied. */
  holidays(year) {
    let map = this.#holidayCache.get(year)
    if (map) return map
    map = new Map()
    for (const h of this.#lib.getHolidays(year) || []) {
      if (!this.types.has(h.type)) continue
      const date = h.date.slice(0, 10)
      if (!map.has(date)) map.set(date, h.name)
    }
    for (const [date, o] of this.overrides) {
      if (yearOf(date) !== year) continue
      if (o.active === false) map.delete(date)
      else map.set(date, o.name || map.get(date) || 'Feiertag')
    }
    this.#holidayCache.set(year, map)
    return map
  }

  holiday(date) {
    return this.holidays(yearOf(date)).get(date) ?? null
  }

  customDayOff(date) {
    return this.customDaysOff.get(date) ?? null
  }

  /** A weekday without holiday or custom day off. */
  isWorkday(date) {
    return !isWeekend(date) && !this.holiday(date) && !this.customDayOff(date)
  }

  /** Target time of a day in seconds. */
  target(date) {
    return this.isWorkday(date) ? this.targetSecondsPerDay : 0
  }

  /** Sum of target time between two dates (inclusive). */
  targetBetween(from, to) {
    return eachDay(from, to).reduce((sum, d) => sum + this.target(d), 0)
  }

  workdaysBetween(from, to) {
    return eachDay(from, to).filter(d => this.isWorkday(d))
  }

  /** Details of a day, e.g. for UI display. */
  dayInfo(date) {
    const holiday = this.holiday(date)
    const customDayOff = this.customDayOff(date)
    return { date, weekend: isWeekend(date), holiday, customDayOff, target: this.target(date) }
  }
}
