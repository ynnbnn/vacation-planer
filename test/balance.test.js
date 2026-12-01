import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { balanceAsOf, monthlyOverview, weekOverview } from '../srv/lib/balance.js'
import { formatDuration } from '../srv/lib/dates.js'

const { entries } = JSON.parse(readFileSync(new URL('fixtures/kimai-2026.json', import.meta.url), 'utf8'))
const calendar = new WorkCalendar({
  targetSecondsPerDay: 17280,
  holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] }
})
const cutoff = '2026-10-01'

describe('balance (acceptance with synthetic Kimai data)', () => {
  it('end of October 2026: target 105:36, balance +44:12', () => {
    const b = balanceAsOf({ entries, calendar, cutoff, date: '2026-10-31' })
    assert.equal(formatDuration(b.target), '105:36')
    assert.equal(formatDuration(b.balance, { sign: true }), '+44:12')
  })

  it('includes carry-over and absence entries', () => {
    const carry = entries.filter(e => e.project === 'Saldo-Übertrag')
    assert.ok(carry.length > 0)
    const without = entries.filter(e => e.project !== 'Saldo-Übertrag')
    const a = balanceAsOf({ entries, calendar, cutoff, date: '2026-10-31' })
    const b = balanceAsOf({ entries: without, calendar, cutoff, date: '2026-10-31' })
    assert.equal(a.balance - b.balance, carry.reduce((s, e) => s + e.duration, 0))
  })

  it('ignores everything before the cutoff date', () => {
    const before = entries.filter(e => e.date < cutoff)
    assert.ok(before.length > 0, 'fixture has entries before the cutoff')
    const b = balanceAsOf({ entries, calendar, cutoff, date: '2026-10-31' })
    const onlyAfter = balanceAsOf({ entries: entries.filter(e => e.date >= cutoff), calendar, cutoff, date: '2026-10-31' })
    assert.equal(b.balance, onlyAfter.balance)
    assert.equal(balanceAsOf({ entries, calendar, cutoff, date: '2026-09-30' }).balance, 0)
  })

  it('ignores entries after the reference date', () => {
    const extra = [...entries, { date: '2026-11-02', duration: 999999, project: 'X', activity: 'Y' }]
    assert.equal(
      balanceAsOf({ entries: extra, calendar, cutoff, date: '2026-10-31' }).balance,
      balanceAsOf({ entries, calendar, cutoff, date: '2026-10-31' }).balance
    )
  })
})

describe('balance (rules)', () => {
  const cal = new WorkCalendar({ targetSecondsPerDay: 17280, holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] } })
  it('balance = actual − target; work on a holiday is pure overtime', () => {
    const e = [
      { date: '2026-12-07', duration: 17280, project: 'P', activity: 'A' }, // Monday, exact
      { date: '2026-12-08', duration: 3600, project: 'P', activity: 'A' } // holiday
    ]
    const b = balanceAsOf({ entries: e, calendar: cal, cutoff: '2026-12-07', date: '2026-12-08' })
    assert.equal(b.target, 17280)
    assert.equal(b.balance, 3600)
  })

  it('a weekday without work (compensation) costs 4:48', () => {
    const b = balanceAsOf({ entries: [], calendar: cal, cutoff: '2026-12-07', date: '2026-12-07' })
    assert.equal(b.balance, -17280)
  })

  it('carries overtime into the new year', () => {
    const e = [{ date: '2026-12-31', duration: 17280 + 7200, project: 'P', activity: 'A' }]
    const b = balanceAsOf({ entries: e, calendar: cal, cutoff: '2026-12-31', date: '2027-01-01' }) // 1.1. holiday
    assert.equal(b.balance, 7200)
  })
})

describe('monthly overview', () => {
  it('starts in October 2026 and accumulates the balance', () => {
    const rows = monthlyOverview({ entries, calendar, cutoff, until: '2026-11-05' })
    assert.deepEqual(rows.map(r => r.month), ['2026-10', '2026-11'])
    const [oct, nov] = rows
    assert.equal(formatDuration(oct.target), '105:36')
    assert.equal(formatDuration(oct.diff, { sign: true }), '+44:12')
    assert.equal(oct.cumulative, oct.diff)
    assert.equal(nov.from, '2026-11-01')
    assert.equal(nov.to, '2026-11-05')
    assert.equal(nov.target, 4 * 17280)
    assert.equal(nov.cumulative, oct.diff + nov.diff)
    assert.equal(nov.cumulative, balanceAsOf({ entries, calendar, cutoff, date: '2026-11-05' }).balance)
  })

  it('is empty before the cutoff', () => {
    assert.deepEqual(monthlyOverview({ entries, calendar, cutoff, until: '2026-09-30' }), [])
  })
})

describe('week overview', () => {
  it('lists Mon–Sun and totals up to the reference date', () => {
    const w = weekOverview({ entries, calendar, date: '2026-11-04' }) // Wednesday
    assert.equal(w.from, '2026-11-02')
    assert.equal(w.to, '2026-11-08')
    assert.equal(w.days.length, 7)
    assert.equal(w.target, 3 * 17280)
    assert.equal(w.targetFullWeek, 5 * 17280)
    const actual = entries.filter(e => e.date >= '2026-11-02' && e.date <= '2026-11-04').reduce((s, e) => s + e.duration, 0)
    assert.equal(w.actual, actual)
    assert.equal(w.diff, actual - 3 * 17280)
  })

  it('marks holidays', () => {
    const w = weekOverview({ entries: [], calendar, date: '2026-12-08' })
    assert.equal(w.days.find(d => d.date === '2026-12-08').holiday, 'Mariä Empfängnis')
    assert.equal(w.target, 17280) // Monday only, Tuesday is a holiday
  })
})
