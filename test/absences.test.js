import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { absenceEffect, formatDateCH, overlapping } from '../srv/lib/absences.js'

const calendar = new WorkCalendar({ targetSecondsPerDay: 17280, holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] } })
const effect = (absence, { today = '2026-11-06', kimai = [] } = {}) =>
  absenceEffect({ absence, calendar, today, kimaiDates: new Set(kimai) })

describe('absence effect', () => {
  it('vacation: counts workdays, skips holidays, is balance-neutral', () => {
    const e = effect({ dateFrom: '2026-12-21', dateTo: '2026-12-31', type_code: 'VACATION' })
    assert.equal(e.workdays, 8)
    assert.equal(e.plannedDays, 8)
    assert.equal(e.effectText, '8 Ferientage, Saldo-neutral')
    assert.equal(e.effectCriticality, 3)
  })

  it('compensation costs 4:48 per day', () => {
    const e = effect({ dateFrom: '2026-11-23', dateTo: '2026-11-27', type_code: 'COMPENSATION' })
    assert.equal(e.effectText, '−24:00 Saldo (5 Tage)')
    assert.equal(e.effectCriticality, 2)
  })

  it('day off is neutral', () => {
    assert.equal(effect({ dateFrom: '2026-11-23', dateTo: '2026-11-23', type_code: 'DAYOFF' }).effectText, '1 Tag frei, Saldo-neutral')
  })

  it('days in Kimai or in the past have no effect any more', () => {
    const e = effect({ dateFrom: '2026-11-05', dateTo: '2026-11-10', type_code: 'VACATION' }, { kimai: ['2026-11-09'] })
    // 5. past, 6. today (counts, nothing recorded yet), 9. in Kimai → 6. and 10.
    assert.equal(e.workdays, 4)
    assert.equal(e.kimaiDays, 1)
    assert.equal(e.plannedDays, 2)
    const past = effect({ dateFrom: '2026-10-01', dateTo: '2026-10-02', type_code: 'VACATION' })
    assert.match(past.effectText, /Keine Wirkung mehr/)
  })

  it('handles missing type, missing dates and ranges without workdays', () => {
    assert.equal(effect({ dateFrom: '2026-11-23', dateTo: '2026-11-23' }).effectText, 'Bitte Art wählen')
    assert.equal(effect({ dateFrom: '2026-11-23' }).workdays, null)
    assert.equal(effect({ dateFrom: '2026-12-26', dateTo: '2026-12-27', type_code: 'DAYOFF' }).effectText, 'Kein Arbeitstag im Zeitraum')
  })

  it('kimaiDays is unknown when Kimai is unavailable', () => {
    const e = absenceEffect({ absence: { dateFrom: '2026-12-01', dateTo: '2026-12-01', type_code: 'VACATION' }, calendar, today: '2026-11-06', kimaiDates: null })
    assert.equal(e.kimaiDays, null)
    assert.equal(e.plannedDays, 1)
  })
})

describe('helpers', () => {
  it('formats Swiss dates and detects overlaps', () => {
    assert.equal(formatDateCH('2026-12-24'), '24.12.2026')
    const list = [{ ID: 1, dateFrom: '2026-12-01', dateTo: '2026-12-05' }, { ID: 2, dateFrom: '2026-12-10', dateTo: '2026-12-12' }]
    assert.deepEqual(overlapping(list, { dateFrom: '2026-12-05', dateTo: '2026-12-09', id: 3 }).map(a => a.ID), [1])
    assert.deepEqual(overlapping(list, { dateFrom: '2026-12-01', dateTo: '2026-12-05', id: 1 }), [])
  })
})
