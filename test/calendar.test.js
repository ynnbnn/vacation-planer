import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { addDays, eachDay, endOfMonth, formatDuration, startOfWeek, weekday } from '../srv/lib/dates.js'

const HOLIDAYS = { country: 'CH', state: 'ZG', types: ['public', 'optional'] }
const calendar = (opts = {}) => new WorkCalendar({ targetSecondsPerDay: 17280, holidays: HOLIDAYS, ...opts })

describe('dates', () => {
  it('handles month ends, leap years and weeks', () => {
    assert.equal(endOfMonth('2026-02-10'), '2026-02-28')
    assert.equal(endOfMonth('2028-02-10'), '2028-02-29')
    assert.equal(endOfMonth('2026-12-01'), '2026-12-31')
    assert.equal(addDays('2026-12-31', 1), '2027-01-01')
    assert.equal(startOfWeek('2026-11-08'), '2026-11-02') // Sunday → Monday before
    assert.equal(startOfWeek('2026-11-02'), '2026-11-02')
    assert.equal(weekday('2026-10-01'), 4) // Thursday
    assert.equal(eachDay('2026-03-28', '2026-03-30').length, 3) // across DST change
  })

  it('formats durations as h:mm', () => {
    assert.equal(formatDuration(17280), '4:48')
    assert.equal(formatDuration(380160), '105:36')
    assert.equal(formatDuration(159120, { sign: true }), '+44:12')
    assert.equal(formatDuration(-17280, { sign: true }), '−4:48')
    assert.equal(formatDuration(29), '0:00')
    assert.equal(formatDuration(0, { sign: true }), '±0:00')
  })
})

describe('target time (Soll)', () => {
  const cal = calendar()

  it('is 4:48 on weekdays and 0 on weekends', () => {
    assert.equal(cal.target('2026-10-05'), 17280) // Monday
    assert.equal(cal.target('2026-10-09'), 17280) // Friday
    assert.equal(cal.target('2026-10-03'), 0) // Saturday
    assert.equal(cal.target('2026-10-04'), 0) // Sunday
  })

  it('October 2026: 22 workdays = 105:36', () => {
    const target = cal.targetBetween('2026-10-01', '2026-10-31')
    assert.equal(target, 22 * 17280)
    assert.equal(formatDuration(target), '105:36')
  })

  it('November 2026: Allerheiligen on a Sunday → 21 workdays', () => {
    assert.equal(cal.targetBetween('2026-11-01', '2026-11-30'), 21 * 17280)
  })

  it('December 2026: Mariä Empfängnis and Weihnachten on weekdays → 21 workdays', () => {
    assert.equal(cal.workdaysBetween('2026-12-01', '2026-12-31').length, 21)
    assert.equal(cal.target('2026-12-08'), 0)
    assert.equal(cal.target('2026-12-25'), 0)
  })
})

describe('holidays canton Zug', () => {
  it('lists all expected holidays 2026', () => {
    const holidays = calendar().holidays(2026)
    const expected = {
      '2026-01-01': 'Neujahr',
      '2026-01-02': 'Berchtoldstag',
      '2026-04-03': 'Karfreitag',
      '2026-04-06': 'Ostermontag',
      '2026-05-14': 'Auffahrt',
      '2026-05-25': 'Pfingstmontag',
      '2026-06-04': 'Fronleichnam',
      '2026-08-01': 'Bundesfeiertag',
      '2026-08-15': 'Mariä Himmelfahrt',
      '2026-11-01': 'Allerheiligen',
      '2026-12-08': 'Mariä Empfängnis',
      '2026-12-25': 'Weihnachtstag',
      '2026-12-26': 'Stephanstag'
    }
    for (const [date, name] of Object.entries(expected)) {
      assert.equal(holidays.get(date), name, `${date} ${name}`)
    }
    // observances such as Gründonnerstag or Muttertag are no days off
    assert.equal(holidays.has('2026-04-02'), false)
    assert.equal(holidays.has('2026-05-10'), false)
  })

  it('computes Easter-dependent holidays for other years (2027)', () => {
    const h = calendar().holidays(2027)
    assert.equal(h.get('2027-03-26'), 'Karfreitag')
    assert.equal(h.get('2027-03-29'), 'Ostermontag')
    assert.equal(h.get('2027-05-06'), 'Auffahrt')
    assert.equal(h.get('2027-05-17'), 'Pfingstmontag')
    assert.equal(h.get('2027-05-27'), 'Fronleichnam')
  })

  it('holiday overrides can disable or add holidays', () => {
    const cal = calendar({
      overrides: [
        { date: '2026-01-02', active: false },
        { date: '2026-12-24', name: 'Heiligabend', active: true }
      ]
    })
    assert.equal(cal.holiday('2026-01-02'), null)
    assert.equal(cal.target('2026-01-02'), 17280)
    assert.equal(cal.holiday('2026-12-24'), 'Heiligabend')
    assert.equal(cal.target('2026-12-24'), 0)
  })

  it('custom days off have no target', () => {
    const cal = calendar({ customDaysOff: [{ date: '2026-05-15', name: 'Brückentag Auffahrt' }] })
    assert.equal(cal.target('2026-05-15'), 0)
    assert.equal(cal.dayInfo('2026-05-15').customDayOff, 'Brückentag Auffahrt')
    assert.equal(cal.targetBetween('2026-05-11', '2026-05-15'), 3 * 17280) // Auffahrt + bridge day
  })
})
