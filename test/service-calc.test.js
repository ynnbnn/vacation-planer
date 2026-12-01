import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import cds from '@sap/cds'
import { createActive } from './helpers.js'

const http = cds.test(import.meta.dirname + '/..')
const { GET } = http
const base = '/odata/v4/planner'
const { entries } = JSON.parse(readFileSync(new URL('fixtures/kimai-2026.json', import.meta.url), 'utf8'))

describe('PlannerService calculations (fake Kimai, today = 6.11.2026)', () => {
  let calls
  before(async () => {
    const srv = await cds.connect.to('PlannerService')
    calls = []
    srv.kimai = {
      configured: true,
      entries: async ({ from, to }) => {
        calls.push({ from, to })
        return entries.filter(e => e.date >= from && e.date <= to)
      }
    }
    srv.today = () => '2026-11-06'
  })

  it('balance per end of October', async () => {
    const { data } = await GET(`${base}/balance(date=2026-10-31)`)
    assert.equal(data.targetText, '105:36')
    assert.equal(data.balanceText, '+44:12')
    assert.equal(data.cutoffDate, '2026-10-01')
  })

  it('balance defaults to yesterday', async () => {
    const { data } = await GET(`${base}/balance(date=null)`)
    assert.equal(data.asOf, '2026-11-05')
  })

  it('monthly overview', async () => {
    const { data } = await GET(`${base}/monthlyOverview(until=null)`)
    assert.deepEqual(data.value.map(r => r.month), ['2026-10', '2026-11'])
    assert.equal(data.value[0].cumulativeText, '+44:12')
    assert.equal(data.value[1].to, '2026-11-05')
  })

  it('week contains today', async () => {
    const { data } = await GET(`${base}/week(date=null)`)
    assert.equal(data.from, '2026-11-02')
    assert.equal(data.days.length, 7)
    assert.equal(data.targetText, '24:00') // Mon–Fri up to today
  })

  it('vacation as of 2.10.: 14 taken, 11 open', async () => {
    const { data } = await GET(`${base}/vacation(year=2026,asOf=2026-10-02)`)
    assert.equal(Number(data.takenDays), 14)
    assert.equal(Number(data.openDays), 11)
  })

  it('vacation considers planned absences from the database', async () => {
    await createActive(http, 'PlannedAbsences', { dateFrom: '2026-12-21', dateTo: '2026-12-31', type_code: 'VACATION' })
    const { data } = await GET(`${base}/vacation(year=null,asOf=null)`)
    assert.equal(data.year, 2026)
    assert.equal(Number(data.plannedDays), 8)
    assert.equal(Number(data.openDays), 3)
    assert.equal(data.warningLevel, 'warning')
  })

  it('custom days off and holiday overrides change the target', async () => {
    const before = (await GET(`${base}/balance(date=2026-10-31)`)).data.balance
    await createActive(http, 'CustomDaysOff', { date: '2026-10-30', name: 'Brückentag' })
    const after = (await GET(`${base}/balance(date=2026-10-31)`)).data.balance
    assert.equal(after - before, 17280)
    const { data } = await GET(`${base}/holidays(year=2026)`)
    // 13 holidays on weekdays/Saturdays plus 3 that are always Sundays (Easter, Pentecost, Bettag)
    assert.equal(data.value.length, 16)
    assert.ok(data.value.some(h => h.date === '2026-12-26' && h.name === 'Stephanstag'))
  })

  it('forecast per next deadline 31.01.: planned compensation lowers the balance', async () => {
    // balance up to 5.11. is +40:00, plus 4:48 from the bridge day 30.10. added above;
    // planned so far: vacation 21.–31.12. (neutral)
    const before = (await GET(`${base}/forecast(targetDate=null)`)).data
    assert.equal(before.targetDate, '2027-01-31') // next vacation deadline
    // 11 open − 8 planned (21.–31.12.) = 3 days of 2026 expire on 31.01.2027
    assert.equal(Number(before.expiringVacationDays), 3)
    assert.equal(before.vacationDeadline, '2027-01-31')
    assert.equal(before.vacationYear, 2026)
    assert.equal(before.balanceTodayText, '+44:48')
    assert.equal(before.balanceAtTargetText, '+44:48')
    await createActive(http, 'PlannedAbsences', { dateFrom: '2026-11-16', dateTo: '2026-11-17', type_code: 'COMPENSATION' })
    const after = (await GET(`${base}/forecast(targetDate=2027-01-31)`)).data
    assert.equal(after.compensationDays, 2)
    assert.equal(after.balanceEffectText, '−9:36')
    assert.equal(after.balanceAtTargetText, '+35:12')
    assert.equal(after.vacationYear, 2026)
  })

  it('dashboard returns all sections in one call', async () => {
    const { data } = await GET(`${base}/dashboard(targetDate=null,refresh=false)`)
    assert.equal(data.kimaiOk, true)
    assert.equal(data.today, '2026-11-06')
    assert.equal(data.balance.asOf, '2026-11-05')
    assert.equal(data.balance.balanceText, '+44:48') // incl. bridge day 30.10.
    assert.equal(Number(data.vacation.takenDays), 14)
    assert.equal(data.week.from, '2026-11-02')
    assert.deepEqual(data.months.map(m => m.month), ['2026-10', '2026-11'])
    assert.equal(data.forecast.targetDate, '2027-01-31')
    assert.equal(Number(data.forecast.expiringVacationDays), Number(data.vacation.openDays))
    assert.equal(data.vacation.deadline, '2027-01-31')
    assert.equal(data.vacation.carryOverYear, 2025)
    assert.equal(Number(data.vacation.carryOverDays), 0)
    assert.match(data.vacation.warning, /verfallen am 31\.01\.2027/)
  })

  it('dashboard reports an unreachable Kimai as message instead of failing', async () => {
    const srv = await cds.connect.to('PlannerService')
    const original = srv.kimai
    srv.kimai = { configured: true, clearCache () {}, entries: async () => { throw new Error('Kimai nicht erreichbar: GET /api/timesheets (ECONNREFUSED)') } }
    try {
      const { data } = await GET(`${base}/dashboard(targetDate=null,refresh=true)`)
      assert.equal(data.kimaiOk, false)
      assert.match(data.message, /ECONNREFUSED/)
      assert.equal(data.balance?.balanceText ?? null, null)
    } finally {
      srv.kimai = original
    }
  })

  it('vacation in January 2027 shows the rest of 2026 with its deadline', async () => {
    // planned vacation 21.–31.12.2026 (8 days) from an earlier test → rest 2026 = 3
    const { data } = await GET(`${base}/vacation(year=2027,asOf=2026-11-06)`)
    assert.equal(data.carryOverYear, 2026)
    assert.equal(Number(data.carryOverDays), 3)
    assert.equal(data.carryOverDeadline, '2027-01-31')
    assert.equal(Number(data.entitlementDays), 25)
    assert.equal(data.deadline, '2028-01-31')
  })

  it('rejects invalid dates', async () => {
    const err = await GET(`${base}/vacation(year=1999,asOf=null)`).catch(e => e)
    assert.equal(err.response.status, 400)
  })

  it('only reads Kimai within the needed range', () => {
    assert.ok(calls.length > 0)
    for (const c of calls) assert.ok(c.from <= c.to)
  })
})
