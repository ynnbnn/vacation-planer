import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import cds from '@sap/cds'
import { KimaiClient } from '../srv/lib/kimai.js'
import { KimaiWriter } from '../srv/lib/kimai-writer.js'
import { startFakeKimai, TOKEN } from './fake-kimai.js'
import { base, createActive, editActive, activeKey } from './helpers.js'

const http = cds.test(import.meta.dirname + '/..')
const { GET, POST, DELETE } = http

describe('vacation sync to Kimai', () => {
  let kimai, srv, absenceID
  const ids = {}

  const preview = async () => (await GET(`${base}/syncPreview()`)).data
  const execute = async token => (await POST(`${base}/syncExecute`, { planToken: token })).data
  const syncNow = async () => execute((await preview()).planToken)
  const records = async () => (await GET(`${base}/KimaiSyncEntries?$orderby=date`)).data.value
  const ops = (p, action) => p.operations.filter(o => o.action === action)
  const entriesOn = date => [...kimai.timesheets.values()].filter(t => t.begin.startsWith(date))

  before(async () => {
    kimai = await startFakeKimai()
    srv = await cds.connect.to('PlannerService')
    srv.today = () => '2026-11-06'
    srv.kimai = new KimaiClient({ baseUrl: kimai.url, token: TOKEN })
    srv.kimaiWriter = new KimaiWriter({ baseUrl: kimai.url, token: TOKEN, enabled: true, reader: srv.kimai })
    // entries that exist in Kimai independently of the app
    ids.foreignVacation = kimai.seed({ date: '2026-12-22' }) // vacation booked by hand
    ids.work = kimai.seed({ date: '2026-12-23', project: 2, activity: 20 }) // work time
    ids.taggedButUnknown = kimai.seed({ date: '2026-12-29', tags: ['ferienplaner'] }) // tag, but no id in the app
  })

  after(() => kimai.close())

  it('planned (not approved) vacation is not synchronised', async () => {
    const { data } = await createActive(http, 'PlannedAbsences', {
      dateFrom: '2026-12-21', dateTo: '2026-12-31', type_code: 'VACATION', note: 'Weihnachten'
    })
    absenceID = data.ID
    assert.equal(data.status_code, 'PLANNED')
    const p = await preview()
    assert.equal(ops(p, 'create').length, 0)
    assert.equal(p.changes, 0)
  })

  it('preview for approved vacation: creates workdays, skips existing entries', async () => {
    await editActive(http, 'PlannedAbsences', absenceID, { status_code: 'APPROVED' })
    const p = await preview()
    assert.equal(p.enabled, true)
    // 21.–31.12.: workdays 21, 22, 23, 24, 28, 29, 30, 31 (25. holiday, weekend)
    assert.deepEqual(ops(p, 'create').map(o => o.date), ['2026-12-21', '2026-12-24', '2026-12-28', '2026-12-30', '2026-12-31'])
    const skips = Object.fromEntries(ops(p, 'skip').map(o => [o.date, o.message]))
    assert.match(skips['2026-12-22'], /Ferieneintrag existiert bereits/)
    assert.match(skips['2026-12-23'], /bereits Zeit/)
    assert.match(skips['2026-12-29'], /Ferieneintrag existiert bereits/)
    assert.equal(kimai.writes().length, 0, 'the preview never writes')
  })

  it('creates the entries and stores their Kimai ids', async () => {
    const result = await syncNow()
    assert.equal(result.ok, true)
    assert.equal(result.succeeded, 5)
    const posts = kimai.writes().filter(w => w.method === 'POST')
    assert.equal(posts.length, 5)
    const first = posts[0].body
    assert.equal(first.begin, '2026-12-21T08:00:00')
    assert.equal(first.end, '2026-12-21T12:48:00')
    assert.equal(first.project, 1)
    assert.equal(first.activity, 10)
    assert.equal(first.tags, 'ferienplaner')
    assert.match(first.description, /^Ferienplaner: Weihnachten \(Planung 21\.12\.–31\.12\.2026, Ref\. [0-9a-f]{8}\)$/)
    const stored = await records()
    assert.deepEqual(stored.map(r => r.date), ['2026-12-21', '2026-12-24', '2026-12-28', '2026-12-30', '2026-12-31'])
    for (const r of stored) assert.ok(kimai.timesheets.get(r.kimaiId)?.tags.includes('ferienplaner'))
  })

  it('a second sync has nothing to do and the planning shows the status', async () => {
    const p = await preview()
    assert.equal(p.changes, 0)
    assert.match(p.message, /Alles synchronisiert/)
    const { data } = await GET(`${base}/PlannedAbsences${activeKey(absenceID)}?$select=kimaiText`)
    assert.match(data.kimaiText, /Synchronisation ausstehend \(5 von 8\)|In Kimai/)
  })

  it('changing range and note deletes removed days and updates descriptions', async () => {
    const before = kimai.writes().length
    await editActive(http, 'PlannedAbsences', absenceID, { dateTo: '2026-12-24', note: 'Weihnachten kurz' })
    const p = await preview()
    assert.deepEqual(ops(p, 'delete').map(o => o.date), ['2026-12-28', '2026-12-30', '2026-12-31'])
    assert.deepEqual(ops(p, 'update').map(o => o.date), ['2026-12-21', '2026-12-24'])
    assert.equal(ops(p, 'create').length, 0)
    const result = await execute(p.planToken)
    assert.equal(result.ok, true)
    const writes = kimai.writes().slice(before)
    assert.equal(writes.filter(w => w.method === 'DELETE').length, 3)
    assert.equal(writes.filter(w => w.method === 'PATCH').length, 2)
    assert.match(kimai.timesheets.get((await records())[0].kimaiId).description, /Weihnachten kurz/)
    assert.equal(entriesOn('2026-12-28').length, 0)
    assert.equal((await records()).length, 2)
  })

  it('never touches an entry whose tag was removed in Kimai', async () => {
    const [r21] = await records()
    kimai.timesheets.get(r21.kimaiId).tags = [] // user removed the tag by hand
    const p = await preview()
    assert.deepEqual(ops(p, 'protected').map(o => o.kimaiId), [r21.kimaiId])
    assert.equal(ops(p, 'create').length, 0, 'no second entry on the same day')
    assert.match(ops(p, 'skip').find(o => o.date === '2026-12-21').message, /Ferieneintrag existiert bereits/)
    const before = kimai.writes().length
    await execute(p.planToken)
    const writes = kimai.writes().slice(before)
    assert.equal(writes.filter(w => w.path.endsWith(`/${r21.kimaiId}`)).length, 0)
    assert.ok(kimai.timesheets.has(r21.kimaiId), 'entry still exists in Kimai')
    assert.deepEqual((await records()).map(r => r.date), ['2026-12-24'])
  })

  it('deleting the planning removes only its own entries', async () => {
    await DELETE(`${base}/PlannedAbsences${activeKey(absenceID)}`)
    const p = await preview()
    assert.deepEqual(ops(p, 'delete').map(o => o.date), ['2026-12-24'])
    const before = kimai.writes().length
    await execute(p.planToken)
    const writes = kimai.writes().slice(before)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].method, 'DELETE')
    assert.equal((await records()).length, 0)
    // foreign entries are all still there and were never written to
    for (const id of [ids.foreignVacation, ids.work, ids.taggedButUnknown]) {
      assert.ok(kimai.timesheets.has(id))
      assert.equal(kimai.writes().filter(w => w.path.endsWith(`/${id}`)).length, 0)
    }
  })

  it('status back to "geplant" removes the entries again', async () => {
    const { data } = await createActive(http, 'PlannedAbsences', {
      dateFrom: '2027-02-15', dateTo: '2027-02-16', type_code: 'VACATION', status_code: 'APPROVED'
    })
    await syncNow()
    assert.equal((await records()).length, 2)
    await editActive(http, 'PlannedAbsences', data.ID, { status_code: 'PLANNED' })
    const p = await preview()
    assert.equal(ops(p, 'delete').length, 2)
    await execute(p.planToken)
    assert.equal((await records()).length, 0)
    assert.equal(entriesOn('2027-02-15').length, 0)
  })

  it('forgets entries deleted by hand in Kimai and offers to create them again', async () => {
    const { data } = await createActive(http, 'PlannedAbsences', {
      dateFrom: '2027-03-01', dateTo: '2027-03-01', type_code: 'VACATION', status_code: 'APPROVED'
    })
    await syncNow()
    const [r] = await records()
    kimai.timesheets.delete(r.kimaiId) // deleted by hand in Kimai
    const p = await preview()
    assert.deepEqual(p.operations.filter(o => o.date === '2027-03-01').map(o => o.action).sort(), ['create', 'forget'])
    await DELETE(`${base}/PlannedAbsences${activeKey(data.ID)}`)
  })

  it('rejects execution when the plan changed since the preview', async () => {
    const p = await preview()
    await createActive(http, 'PlannedAbsences', { dateFrom: '2027-04-05', dateTo: '2027-04-06', type_code: 'VACATION', status_code: 'APPROVED' })
    const before = kimai.writes().length
    const err = await POST(`${base}/syncExecute`, { planToken: p.planToken }).catch(e => e)
    assert.equal(err.response.status, 409)
    assert.match(err.response.data.error.message, /seit der Vorschau geändert/)
    assert.equal(kimai.writes().length, before)
  })

  it('writes nothing when sync is disabled', async () => {
    const writer = srv.kimaiWriter
    srv.kimaiWriter = new KimaiWriter({ baseUrl: kimai.url, token: TOKEN, enabled: false, reader: srv.kimai })
    try {
      const p = await preview()
      assert.equal(p.enabled, false)
      assert.match(p.message, /KIMAI_SYNC_ENABLED/)
      assert.ok(ops(p, 'create').length > 0, 'the preview still shows what would happen')
      const before = kimai.writes().length
      const err = await POST(`${base}/syncExecute`, { planToken: p.planToken }).catch(e => e)
      assert.equal(err.response.status, 409)
      assert.equal(kimai.writes().length, before)
    } finally {
      srv.kimaiWriter = writer
    }
  })
})
