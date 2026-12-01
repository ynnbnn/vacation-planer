import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { plannedDays, vacationSummary, expiringDays, nextDeadline } from '../srv/lib/vacation.js'

const { entries } = JSON.parse(readFileSync(new URL('fixtures/kimai-2026.json', import.meta.url), 'utf8'))
const calendar = new WorkCalendar({
  targetSecondsPerDay: 17280,
  holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] }
})
const config = {
  targetSecondsPerDay: 17280,
  vacationDaysPerYear: 25,
  vacationCarryOverUntil: '01-31',
  vacationStartYear: 2026,
  vacationOpeningBalance: 0,
  kimai: { projects: { absence: 'Abwesenheit' }, activities: { vacation: 'Ferien' } }
}
const vac = (p) => vacationSummary({ year: 2026, entries, absences: [], calendar, config, ...p })
const ferien = (date, duration = 17280) => ({ date, duration, project: 'Abwesenheit', activity: 'Ferien' })

describe('vacation (acceptance with synthetic Kimai data)', () => {
  it('2026 up to and including 2.10.: 14 days taken, 11 open', () => {
    const v = vac({ asOf: '2026-10-02' })
    assert.equal(v.entitlementDays, 25)
    assert.equal(v.takenDays, 14)
    assert.equal(v.plannedDays, 0)
    assert.equal(v.openDays, 11)
  })

  it('counts vacation before the balance cutoff date', () => {
    assert.ok(entries.some(e => e.activity === 'Ferien' && e.date < '2026-10-01'))
    assert.equal(vac({ asOf: '2026-11-06' }).takenDays, 14)
  })
})

describe('vacation (planning)', () => {
  it('counts planned vacation on workdays only, skipping holidays', () => {
    // 21.–31.12.2026: Mon–Thu, (25. holiday), Mon–Thu → 8 workdays
    const absences = [{ dateFrom: '2026-12-21', dateTo: '2026-12-31', type_code: 'VACATION' }]
    const v = vac({ asOf: '2026-11-06', absences })
    assert.equal(v.plannedDays, 8)
    assert.equal(v.openDays, 25 - 14 - 8)
  })

  it('ignores other absence types for the vacation count', () => {
    const absences = [{ dateFrom: '2026-12-21', dateTo: '2026-12-23', type_code: 'COMPENSATION' }]
    assert.equal(vac({ asOf: '2026-11-06', absences }).plannedDays, 0)
  })

  it('counts a planned day today if nothing is recorded in Kimai yet', () => {
    const absences = [{ dateFrom: '2026-11-06', dateTo: '2026-11-06', type_code: 'VACATION' }]
    assert.equal(vacationSummary({ year: 2026, entries: [], absences, calendar, config, asOf: '2026-11-06' }).plannedDays, 1)
    const recorded = [ferien('2026-11-06')]
    const v = vacationSummary({ year: 2026, entries: recorded, absences, calendar, config, asOf: '2026-11-06' })
    assert.equal(v.takenDays, 1)
    assert.equal(v.plannedDays, 0)
  })

  it('does not count days that are already in Kimai or not in the future', () => {
    const e = [ferien('2026-12-21'), { date: '2026-12-22', duration: 17280, project: 'P', activity: 'A' }]
    const absences = [{ dateFrom: '2026-12-17', dateTo: '2026-12-23', type_code: 'VACATION' }]
    const days = plannedDays({
      absences, calendar, after: '2026-12-17', kimaiDates: new Set(e.map(x => x.date)), type: 'VACATION'
    })
    // 17. = asOf (not future), 19./20. weekend, 21./22. in Kimai → 18. and 23.
    assert.deepEqual(days, ['2026-12-18', '2026-12-23'])
  })

  it('counts Kimai vacation after the reference date as planned, not taken', () => {
    const v = vacationSummary({
      year: 2026, entries: [ferien('2026-03-02'), ferien('2026-12-28')], absences: [], calendar, config, asOf: '2026-11-06'
    })
    assert.equal(v.takenDays, 1)
    assert.equal(v.plannedDays, 1)
    assert.equal(v.openDays, 23)
  })

  it('counts overlapping planned absences once and supports half days from Kimai', () => {
    const absences = [
      { dateFrom: '2026-12-28', dateTo: '2026-12-30', type_code: 'VACATION' },
      { dateFrom: '2026-12-29', dateTo: '2026-12-31', type_code: 'VACATION' }
    ]
    const v = vacationSummary({ year: 2026, entries: [ferien('2026-06-01', 8640)], absences, calendar, config, asOf: '2026-11-06' })
    assert.equal(v.takenDays, 0.5)
    assert.equal(v.plannedDays, 4)
    assert.equal(v.openDays, 20.5)
  })

  it('only counts entries and plans of the requested year', () => {
    const absences = [{ dateFrom: '2026-12-28', dateTo: '2027-01-08', type_code: 'VACATION' }]
    const v = vacationSummary({ year: 2027, entries: [ferien('2026-12-28')], absences, calendar, config, asOf: '2026-11-06' })
    // 2027: 1.1. Neujahr, 2.1. Saturday… 4.–8.1. → 5 days, booked against the rest of 2026 first
    assert.equal(v.takenDays, 0)
    assert.equal(v.plannedDays, 0)
    assert.equal(v.carryOverPlannedDays, 5)
  })
})

describe('vacation expiry warning (deadline 31.01. of the following year)', () => {
  it('warns about unplanned days with the deadline 31.01.', () => {
    const v = vac({ asOf: '2026-11-06' })
    assert.equal(v.warningLevel, 'warning')
    assert.match(v.warning, /11 Ferientage 2026 sind noch ungeplant und verfallen am 31\.01\.2027/)
    // free workdays from 6.11.2026 up to 31.01.2027 count, not only until 31.12.
    assert.ok(v.remainingWorkdays > 37)
  })

  it('no warning when everything is planned', () => {
    const absences = [{ dateFrom: '2026-11-09', dateTo: '2026-11-23', type_code: 'VACATION' }] // 11 workdays
    const v = vac({ asOf: '2026-11-06', absences })
    assert.equal(v.openDays, 0)
    assert.equal(v.warningLevel, 'none')
    assert.equal(v.warning, null)
  })

  it('error when open days exceed the free workdays until 31.01.', () => {
    const v = vac({ asOf: '2027-01-25' })
    // left from 25.1.2027: 25.–29.1. = 5 workdays, 11 open
    assert.equal(v.remainingWorkdays, 5)
    assert.equal(v.warningLevel, 'error')
    assert.match(v.warning, /bis 31\.01\.2027 bleiben nur noch 5 freie Arbeitstage – 6 Ferientage verfallen sicher/)
  })

  it('a deficit is announced and deducted from the next year', () => {
    const absences = [{ dateFrom: '2026-11-09', dateTo: '2026-11-30', type_code: 'VACATION' }] // 16 workdays
    const v = vac({ asOf: '2026-11-06', absences })
    assert.equal(v.openDays, -5)
    assert.equal(v.warningLevel, 'warning')
    assert.match(v.warning, /5 Ferientage mehr bezogen bzw\. geplant als Anspruch 2026 – werden vom Anspruch 2027 abgezogen/)
    const next = vacationSummary({ year: 2027, entries, absences, calendar, config, asOf: '2026-11-06' })
    assert.equal(next.deductedDays, 5)
    assert.equal(next.entitlementDays, 20)
    assert.equal(next.carryOverDays, 0)
  })
})

describe('vacation carry-over until 31.01. of the following year', () => {
  const with2027 = extra => [...entries, ...extra]

  it('2026: 25 days entitlement, 14 taken → 11 rest, valid until 31.01.2027', () => {
    const v2026 = vac({ asOf: '2026-12-31' })
    assert.equal(v2026.entitlementDays, 25)
    assert.equal(v2026.takenDays, 14)
    assert.equal(v2026.openDays, 11)
    assert.equal(v2026.deadline, '2027-01-31')
    assert.equal(v2026.carryOverDays, 0) // start year: no rest from 2025
    const v2027 = vacationSummary({ year: 2027, entries, absences: [], calendar, config, asOf: '2027-01-04' })
    assert.equal(v2027.carryOverYear, 2026)
    assert.equal(v2027.carryOverDays, 11)
    assert.equal(v2027.carryOverDeadline, '2027-01-31')
    assert.equal(v2027.entitlementDays, 25)
  })

  it('a vacation day in January 2027 first reduces the rest of 2026', () => {
    const e = with2027([ferien('2027-01-05')])
    const v2026 = vacationSummary({ year: 2026, entries: e, absences: [], calendar, config, asOf: '2027-01-10' })
    assert.equal(v2026.takenDays, 15)
    assert.equal(v2026.openDays, 10)
    const v2027 = vacationSummary({ year: 2027, entries: e, absences: [], calendar, config, asOf: '2027-01-10' })
    assert.equal(v2027.carryOverTakenDays, 1)
    assert.equal(v2027.carryOverOpenDays, 10)
    assert.equal(v2027.takenDays, 0)
    assert.equal(v2027.openDays, 25)
  })

  it('planned January days are booked against the rest as well', () => {
    const absences = [{ dateFrom: '2027-01-18', dateTo: '2027-01-22', type_code: 'VACATION' }]
    const v2027 = vacationSummary({ year: 2027, entries, absences, calendar, config, asOf: '2026-11-06' })
    assert.equal(v2027.carryOverPlannedDays, 5)
    assert.equal(v2027.carryOverOpenDays, 6)
    assert.equal(v2027.plannedDays, 0)
    assert.equal(vac({ asOf: '2026-11-06', absences }).openDays, 6)
  })

  it('more January days than rest: the excess counts on the new entitlement', () => {
    // 23 days taken in 2026 → rest 2; 3 days in January 2027
    const e = [...Array.from({ length: 23 }, (_, i) => ferien(`2026-03-${String(i + 2).padStart(2, '0')}`)).filter(x => !['2026-03-07', '2026-03-08', '2026-03-14', '2026-03-15', '2026-03-21', '2026-03-22'].includes(x.date)),
      ...['2026-04-07', '2026-04-08', '2026-04-09', '2026-04-10', '2026-04-13', '2026-04-14'].map(d => ferien(d)),
      ferien('2027-01-04'), ferien('2027-01-05'), ferien('2027-01-06')]
    const v2027 = vacationSummary({ year: 2027, entries: e, absences: [], calendar, config, asOf: '2027-01-10' })
    assert.equal(v2027.carryOverDays, 2)
    assert.equal(v2027.carryOverTakenDays, 2)
    assert.equal(v2027.carryOverOpenDays, 0)
    assert.equal(v2027.takenDays, 1)
    assert.equal(v2027.openDays, 24)
  })

  it('after 31.01.2027 a remaining rest of 2026 expires', () => {
    const e = with2027([ferien('2027-02-03')])
    const v2027 = vacationSummary({ year: 2027, entries: e, absences: [], calendar, config, asOf: '2027-02-05' })
    assert.equal(v2027.carryOverExpired, true)
    assert.equal(v2027.carryOverOpenDays, 11) // expired, not usable any more
    assert.equal(v2027.takenDays, 1) // February day counts on 2027 only
    assert.equal(v2027.openDays, 24)
    assert.doesNotMatch(v2027.warning ?? '', /Resttage 2026/)
    // 2026 itself stays at 11 open (they expired)
    assert.equal(vacationSummary({ year: 2026, entries: e, absences: [], calendar, config, asOf: '2027-02-05' }).openDays, 11)
  })

  it('warns in January about the unplanned rest of the previous year (first)', () => {
    const v2027 = vacationSummary({ year: 2027, entries, absences: [], calendar, config, asOf: '2027-01-11' })
    assert.match(v2027.warning, /^11 Resttage 2026 sind noch ungeplant und verfallen am 31\.01\.2027\./)
  })

  it('uses singular for a single day', () => {
    const absences = [{ dateFrom: '2026-11-09', dateTo: '2026-11-20', type_code: 'VACATION' }] // 10 workdays → 1 open
    assert.match(vac({ asOf: '2026-11-06', absences }).warning, /^1 Ferientag 2026 ist noch ungeplant und verfällt am 31\.01\.2027\.$/)
  })

  it('opening balance from the year before the start year', () => {
    const v = vacationSummary({ year: 2026, entries: [ferien('2026-01-05')], absences: [], calendar, config: { ...config, vacationOpeningBalance: 3 }, asOf: '2026-01-10' })
    assert.equal(v.carryOverDays, 3)
    assert.equal(v.carryOverTakenDays, 1)
    assert.equal(v.takenDays, 0)
  })
})

describe('deadlines and expiring days', () => {
  it('next deadline is 31.01. of the current or the following year', () => {
    assert.equal(nextDeadline('2026-11-06', config), '2027-01-31')
    assert.equal(nextDeadline('2027-01-15', config), '2027-01-31')
    assert.equal(nextDeadline('2027-01-31', config), '2027-01-31')
    assert.equal(nextDeadline('2027-02-01', config), '2028-01-31')
  })

  it('counts unplanned days whose deadline lies within the range', () => {
    const p = { entries, absences: [], calendar, config, asOf: '2026-11-06' }
    assert.deepEqual(expiringDays({ ...p, from: '2026-11-06', to: '2027-01-31' }), { expiringDays: 11, deadline: '2027-01-31' })
    assert.deepEqual(expiringDays({ ...p, from: '2026-11-06', to: '2026-12-31' }), { expiringDays: 0, deadline: null })
  })
})
