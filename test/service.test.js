import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import cds from '@sap/cds'
import { base, createActive, editActive, discardDraft, activeKey, draftKey, sapMessages } from './helpers.js'

const http = cds.test(import.meta.dirname + '/..')
const { GET, POST, PATCH, DELETE } = http

describe('PlannerService (draft flow as used by Fiori Elements)', () => {
  // fixed reference date so results don't depend on when the tests run
  before(async () => { (await cds.connect.to('PlannerService')).today = () => '2026-11-06' })

  it('serves the absence types with German names', async () => {
    const { data } = await GET(`${base}/AbsenceTypes?$orderby=code`)
    assert.deepEqual(
      data.value.map(t => [t.code, t.name]),
      [['COMPENSATION', 'Kompensation'], ['DAYOFF', 'Frei'], ['VACATION', 'Ferien']]
    )
  })

  it('creates, edits and deletes a planned absence', async () => {
    const { data: created, status } = await createActive(http, 'PlannedAbsences', {
      dateFrom: '2027-03-15', dateTo: '2027-03-19', type_code: 'VACATION', note: 'Skiferien'
    })
    assert.equal(status, 201)
    assert.equal(created.IsActiveEntity, true)
    const { data } = await GET(`${base}/PlannedAbsences${activeKey(created.ID)}?$expand=type`)
    assert.equal(data.type.name, 'Ferien')
    await editActive(http, 'PlannedAbsences', created.ID, { note: 'Skiferien Arosa' })
    const { data: updated } = await GET(`${base}/PlannedAbsences${activeKey(created.ID)}`)
    assert.equal(updated.note, 'Skiferien Arosa')
    await DELETE(`${base}/PlannedAbsences${activeKey(created.ID)}`)
  })

  it('rejects activation when the end lies before the start', async () => {
    const { data: draft } = await POST(`${base}/PlannedAbsences`, { dateFrom: '2027-04-10', dateTo: '2027-04-01', type_code: 'COMPENSATION' })
    const err = await POST(`${base}/PlannedAbsences${draftKey(draft.ID)}/PlannerService.draftActivate`, {}).catch(e => e)
    assert.equal(err.response.status, 400)
    assert.match(JSON.stringify(err.response.data), /Bis-Datum/)
    await discardDraft(http, 'PlannedAbsences', draft.ID)
  })

  it('rejects an edit that would invert the range', async () => {
    const { data } = await createActive(http, 'PlannedAbsences', { dateFrom: '2027-05-03', dateTo: '2027-05-07', type_code: 'VACATION' })
    const err = await editActive(http, 'PlannedAbsences', data.ID, { dateTo: '2027-05-01' }).catch(e => e)
    assert.equal(err.response.status, 400)
    await discardDraft(http, 'PlannedAbsences', data.ID)
  })

  it('requires the mandatory fields on activation', async () => {
    const err = await createActive(http, 'PlannedAbsences', { dateFrom: '2027-06-01' }).catch(e => e)
    assert.equal(err.response.status, 400)
  })

  it('warns about overlapping absences and ranges without workdays', async () => {
    await createActive(http, 'PlannedAbsences', { dateFrom: '2027-07-05', dateTo: '2027-07-09', type_code: 'VACATION' })
    const overlap = await createActive(http, 'PlannedAbsences', { dateFrom: '2027-07-08', dateTo: '2027-07-12', type_code: 'COMPENSATION' })
    assert.equal(overlap.status, 201)
    assert.ok(sapMessages(overlap).some(m => /Überschneidet sich.*05\.07\.2027 – 09\.07\.2027/.test(m.message)))
    const weekend = await createActive(http, 'PlannedAbsences', { dateFrom: '2027-07-17', dateTo: '2027-07-18', type_code: 'DAYOFF' })
    assert.ok(sapMessages(weekend).some(m => /keinen Arbeitstag/.test(m.message)))
  })

  it('computes workdays and effect, also for drafts', async () => {
    // 28.12.2026–8.1.2027: 28.–31.12. (4) + 4.–8.1. (5); 1.1. holiday → 9 workdays
    const { data: draft } = await POST(`${base}/PlannedAbsences`, { dateFrom: '2026-12-28', dateTo: '2027-01-08', type_code: 'COMPENSATION' })
    const { data: d } = await GET(`${base}/PlannedAbsences${draftKey(draft.ID)}?$select=workdays,effectText,effectCriticality`)
    assert.equal(d.workdays, 9)
    assert.match(d.effectText, /−43:12 Saldo \(9 Tage\)/)
    assert.equal(d.effectCriticality, 2)
    await discardDraft(http, 'PlannedAbsences', draft.ID)
  })

  it('stores custom days off, unique per date, with weekday', async () => {
    const { data } = await createActive(http, 'CustomDaysOff', { date: '2026-12-24', name: 'Heiligabend (Firma)' })
    const { data: read } = await GET(`${base}/CustomDaysOff${activeKey(data.ID)}?$select=weekdayText`)
    assert.equal(read.weekdayText, 'Donnerstag')
    const err = await createActive(http, 'CustomDaysOff', { date: '2026-12-24', name: 'doppelt' }).catch(e => e)
    assert.ok(err.response.status >= 400)
  })

  it('explains the effect of holiday overrides', async () => {
    const { data: off } = await createActive(http, 'HolidayOverrides', { date: '2026-01-02', name: 'Berchtoldstag', active: false })
    const { data: add } = await createActive(http, 'HolidayOverrides', { date: '2026-12-31', name: 'Silvester', active: true })
    const { data: a } = await GET(`${base}/HolidayOverrides${activeKey(off.ID)}`)
    assert.equal(a.computedHoliday, 'Berchtoldstag')
    assert.match(a.effectText, /zählt nicht als Feiertag/)
    const { data: b } = await GET(`${base}/HolidayOverrides${activeKey(add.ID)}`)
    assert.equal(b.computedHoliday, null)
    assert.match(b.effectText, /Zusätzlicher Feiertag/)
  })

  it('lists effective holidays with overrides and custom days off', async () => {
    const { data } = await GET(`${base}/EffectiveHolidays?$count=true&$top=100`)
    const byDate = Object.fromEntries(data.value.map(h => [h.date, h]))
    assert.equal(byDate['2026-01-02'], undefined) // disabled above
    assert.equal(byDate['2026-12-31'].source, 'Anpassung')
    assert.equal(byDate['2026-12-24'].source, 'Eigener freier Tag')
    assert.equal(byDate['2026-12-25'].weekdayText, 'Freitag')
    assert.equal(data['@odata.count'], data.value.length)
    const { data: count } = await GET(`${base}/EffectiveHolidays/$count`)
    assert.equal(count, data.value.length)
    const { data: page } = await GET(`${base}/EffectiveHolidays?$top=2&$skip=1`)
    assert.equal(page.value.length, 2)
    assert.equal(page.value[0].date, data.value[1].date)
  })

  it('reports Kimai as not configured without leaking anything', async () => {
    const { data } = await GET(`${base}/kimaiStatus()`)
    assert.equal(data.configured, false)
    assert.equal(data.connected, false)
  })

  it('also validates direct updates of active records', async () => {
    const { data } = await createActive(http, 'PlannedAbsences', { dateFrom: '2027-08-02', dateTo: '2027-08-06', type_code: 'VACATION' })
    const err = await PATCH(`${base}/PlannedAbsences${activeKey(data.ID)}`, { dateTo: '2027-07-30' }).catch(e => e)
    assert.equal(err.response?.status, 400)
  })
})
