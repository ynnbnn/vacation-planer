import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { forecast } from '../srv/lib/forecast.js'

const calendar = new WorkCalendar({ targetSecondsPerDay: 17280, holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] } })
const H = 3600
const run = (absences, opts = {}) => forecast({
  balanceToday: 50 * H, today: '2026-11-06', targetDate: '2026-12-31', absences, calendar, kimaiDates: new Set(), ...opts
})

describe('forecast', () => {
  it('without planned absences the balance stays the same', () => {
    const f = run([])
    assert.equal(f.balanceAtTarget, 50 * H)
    assert.equal(f.balanceEffect, 0)
  })

  it('compensation costs 4:48 per workday, holidays skipped', () => {
    // 7.–8.12.: Monday + Mariä Empfängnis (holiday) → 1 day
    const f = run([{ dateFrom: '2026-12-07', dateTo: '2026-12-08', type_code: 'COMPENSATION' }])
    assert.equal(f.compensationDays, 1)
    assert.equal(f.balanceAtTarget, 50 * H - 17280)
  })

  it('vacation and days off are balance-neutral but counted', () => {
    const f = run([
      { dateFrom: '2026-12-21', dateTo: '2026-12-31', type_code: 'VACATION' },
      { dateFrom: '2026-11-13', dateTo: '2026-11-13', type_code: 'DAYOFF' }
    ])
    assert.equal(f.balanceAtTarget, 50 * H)
    assert.equal(f.vacationDays, 8)
    assert.equal(f.dayOffDays, 1)
  })

  it('does not count days already recorded in Kimai or in the past', () => {
    const absences = [{ dateFrom: '2026-11-02', dateTo: '2026-11-10', type_code: 'COMPENSATION' }]
    const f = run(absences, { kimaiDates: new Set(['2026-11-09']) })
    // 2.–5. past, 6. today (counts), 9. in Kimai, 10. → 2 days
    assert.equal(f.compensationDays, 2)
    assert.equal(f.balanceEffect, -2 * 17280)
  })

  it('only counts days up to the target date, also into the next year', () => {
    const absences = [{ dateFrom: '2026-12-28', dateTo: '2027-01-08', type_code: 'COMPENSATION' }]
    assert.equal(run(absences).compensationDays, 4) // 28.–31.12.
    assert.equal(run(absences, { targetDate: '2027-01-31' }).compensationDays, 9) // + 4.–8.1. (1.1. holiday)
  })

  it('a target date in the past has no planned effect', () => {
    const f = run([{ dateFrom: '2026-11-09', dateTo: '2026-11-10', type_code: 'COMPENSATION' }], { targetDate: '2026-11-01' })
    assert.equal(f.balanceAtTarget, 50 * H)
  })
})
