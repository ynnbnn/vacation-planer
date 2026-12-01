import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { KimaiClient } from '../srv/lib/kimai.js'
import { KimaiWriter, createKimaiWriter } from '../srv/lib/kimai-writer.js'
import { isOwnEntry, planSync, entryDescription } from '../srv/lib/sync.js'
import { WorkCalendar } from '../srv/lib/calendar.js'
import { startFakeKimai, TOKEN } from './fake-kimai.js'

const config = { kimai: { projects: { absence: 'Abwesenheit' }, activities: { vacation: 'Ferien' } } }

describe('KimaiWriter safety', () => {
  let kimai, reader, writer
  before(async () => {
    kimai = await startFakeKimai()
    reader = new KimaiClient({ baseUrl: kimai.url, token: TOKEN })
    writer = new KimaiWriter({ baseUrl: kimai.url, token: TOKEN, enabled: true, reader })
  })
  after(() => kimai.close())

  it('is disabled unless KIMAI_SYNC_ENABLED=true', () => {
    assert.equal(createKimaiWriter({ KIMAI_URL: kimai.url, KIMAI_TOKEN: TOKEN }, reader).enabled, false)
    assert.equal(createKimaiWriter({ KIMAI_URL: kimai.url, KIMAI_TOKEN: TOKEN, KIMAI_SYNC_ENABLED: 'false' }, reader).enabled, false)
    assert.equal(createKimaiWriter({ KIMAI_URL: kimai.url, KIMAI_TOKEN: TOKEN, KIMAI_SYNC_ENABLED: 'true' }, reader).enabled, true)
    assert.equal(createKimaiWriter({ KIMAI_SYNC_ENABLED: 'true' }, reader).enabled, false) // not configured
  })

  it('a disabled writer sends nothing', async () => {
    const off = new KimaiWriter({ baseUrl: kimai.url, token: TOKEN, enabled: false, reader })
    await assert.rejects(off.createTimesheet({ begin: '2026-12-01T08:00:00', end: '2026-12-01T12:48:00', projectId: 1, activityId: 10, description: 'x', tags: ['ferienplaner'] }), /deaktiviert/)
    assert.equal(kimai.writes().length, 0)
  })

  it('refuses to update or delete a foreign entry even when called directly', async () => {
    const foreign = kimai.seed({ date: '2026-12-01' })
    const record = { kimaiId: foreign, date: '2026-12-01' }
    const check = entry => isOwnEntry(entry, record, config)
    await assert.rejects(writer.deleteOwnTimesheet(foreign, check), /Schutz/)
    await assert.rejects(writer.updateOwnDescription(foreign, 'gehackt', check), /Schutz/)
    assert.ok(kimai.timesheets.has(foreign))
    assert.equal(kimai.timesheets.get(foreign).description, 'von Hand')
    assert.equal(kimai.writes().length, 0)
  })

  it('refuses entries that carry the tag but are not recorded in the app', async () => {
    const tagged = kimai.seed({ date: '2026-12-02', tags: ['ferienplaner'] })
    await assert.rejects(writer.deleteOwnTimesheet(tagged, entry => isOwnEntry(entry, undefined, config)), /Schutz/)
    assert.ok(kimai.timesheets.has(tagged))
  })

  it('creates, updates and deletes own entries', async () => {
    const id = await writer.createTimesheet({ begin: '2026-12-03T08:00:00', end: '2026-12-03T12:48:00', projectId: 1, activityId: 10, description: 'Ferienplaner: Test', tags: ['ferienplaner'] })
    const record = { kimaiId: id, date: '2026-12-03' }
    const check = entry => isOwnEntry(entry, record, config)
    await writer.updateOwnDescription(id, 'Ferienplaner: neu', check)
    assert.equal(kimai.timesheets.get(id).description, 'Ferienplaner: neu')
    await writer.deleteOwnTimesheet(id, check)
    assert.equal(kimai.timesheets.has(id), false)
  })

  it('never exposes the token', async () => {
    assert.doesNotMatch(JSON.stringify(writer) + inspect(writer, { showHidden: true }), new RegExp(TOKEN))
    const err = await writer.deleteOwnTimesheet(999999, () => true).catch(e => e)
    assert.doesNotMatch(err.message, new RegExp(TOKEN))
  })
})

describe('sync planner (unit)', () => {
  const calendar = new WorkCalendar({ targetSecondsPerDay: 17280, holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] } })
  const absence = { ID: 'aaaaaaaa-1111', dateFrom: '2026-12-07', dateTo: '2026-12-09', type_code: 'VACATION', status_code: 'APPROVED', note: 'Test' }

  it('skips holidays and custom days off', () => {
    const cal = new WorkCalendar({ targetSecondsPerDay: 17280, holidays: { country: 'CH', state: 'ZG', types: ['public'] }, customDaysOff: [{ date: '2026-12-09', name: 'Brücke' }] })
    const { operations } = planSync({ absences: [absence], calendar: cal, records: [], kimaiEntries: [], config })
    assert.deepEqual(operations.map(o => [o.action, o.date]), [['create', '2026-12-07']]) // 8.12. holiday, 9.12. custom day off
  })

  it('ignores compensation and day-off absences', () => {
    const { operations } = planSync({ absences: [{ ...absence, type_code: 'COMPENSATION' }], calendar, records: [], kimaiEntries: [], config })
    assert.equal(operations.length, 0)
  })

  it('description references the planning, optionally with a link', () => {
    assert.equal(entryDescription(absence), 'Ferienplaner: Test (Planung 07.12.–09.12.2026, Ref. aaaaaaaa)')
    assert.match(entryDescription(absence, 'https://planer.example.ch/'), /https:\/\/planer\.example\.ch\/planning\/webapp\/index\.html#\/PlannedAbsences\(ID=aaaaaaaa-1111,IsActiveEntity=true\)$/)
  })

  it('the plan token changes when the plan changes', () => {
    const a = planSync({ absences: [absence], calendar, records: [], kimaiEntries: [], config })
    const b = planSync({ absences: [{ ...absence, dateTo: '2026-12-10' }], calendar, records: [], kimaiEntries: [], config })
    assert.notEqual(a.token, b.token)
    assert.equal(a.token, planSync({ absences: [absence], calendar, records: [], kimaiEntries: [], config }).token)
  })
})
