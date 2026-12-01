import { describe, it, before } from 'node:test'
import assert from 'node:assert/strict'
import cds from '@sap/cds'
import { base, draftKey } from './helpers.js'

const { GET, POST, PATCH } = cds.test(import.meta.dirname + '/..')

describe('Fiori apps (smoke test)', () => {
  // fixed reference date so results don't depend on when the tests run
  before(async () => { (await cds.connect.to('PlannerService')).today = () => '2026-11-06' })

  for (const [path, title] of [
    ['/', 'Ferien- und Überzeitplaner'],
    ['/planning/webapp/index.html', 'Abwesenheiten planen'],
    ['/daysoff/webapp/index.html', 'Freie Tage &amp; Feiertage']
  ]) {
    it(`serves ${path}`, async () => {
      const { data, status } = await GET(path)
      assert.equal(status, 200)
      assert.ok(data.includes(`<title>${title.replace('&amp;', '&')}</title>`) || data.includes(`<title>${title}</title>`))
      assert.match(data, /ui5\.sap\.com\/1\.136\.\d+\/resources\/sap-ui-core\.js/)
      assert.match(data, /data-sap-ui-language="de-CH"/)
    })
  }

  it('start page is the dashboard', async () => {
    const { data } = await GET('/')
    assert.match(data, /data-name="planner\.dashboard"/)
    const { data: view } = await GET('/dashboard/webapp/view/Dashboard.view.xml')
    assert.match(view, /controllerName="planner\.dashboard\.controller\.Dashboard"/)
    const { data: manifest } = await GET('/dashboard/webapp/manifest.json')
    assert.equal(manifest['sap.ui5'].rootView.viewName, 'planner.dashboard.view.Dashboard')
  })

  for (const app of ['planning', 'daysoff']) {
    it(`${app}: manifest points to the planner service`, async () => {
      const { data } = await GET(`/${app}/webapp/manifest.json`)
      assert.equal(data['sap.app'].dataSources.mainService.uri, '/odata/v4/planner/')
      assert.ok(data['sap.ui5'].routing.targets)
    })
  }

  it('planning app: dashboard button, sync action and period field are configured', async () => {
    const { data: m } = await GET('/planning/webapp/manifest.json')
    const t = m['sap.ui5'].routing.targets
    assert.equal(t.PlannedAbsencesList.options.settings.content.header.actions.toDashboard.press, 'planner.planning.ext.Actions.toDashboard')
    assert.equal(t.PlannedAbsencesObjectPage.options.settings.content.header.actions.toDashboard.text, 'Dashboard')
    const lineItem = t.PlannedAbsencesList.options.settings.controlConfiguration['@com.sap.vocabularies.UI.v1.LineItem']
    assert.equal(lineItem.actions.sync.press, 'planner.planning.ext.Actions.openSync')
    const field = t.PlannedAbsencesObjectPage.options.settings.controlConfiguration['@com.sap.vocabularies.UI.v1.FieldGroup#General'].fields.period
    assert.equal(field.template, 'planner.planning.ext.PeriodField')
    for (const f of ['ext/Actions.js', 'ext/PeriodField.js', 'ext/PeriodField.fragment.xml']) {
      assert.equal((await GET(`/planning/webapp/${f}`)).status, 200, f)
    }
    const { data: d } = await GET('/daysoff/webapp/manifest.json')
    for (const target of Object.values(d['sap.ui5'].routing.targets)) {
      assert.equal(target.options.settings.content.header.actions.toDashboard.press, 'planner.daysoff.ext.Actions.toDashboard')
    }
  })

  it('$metadata contains the UI annotations with German labels', async () => {
    const { data } = await GET(`${base}/$metadata`, { headers: { 'Accept-Language': 'de-CH' } })
    assert.match(data, /Term="UI.LineItem"/)
    assert.match(data, /Term="UI.SelectionPresentationVariant" Qualifier="tab"/)
    assert.match(data, /String="Geplante Abwesenheiten"/)
    assert.match(data, /String="Wirkung"/)
    assert.match(data, /Term="Common.ValueList"/)
  })

  it('returns recomputed virtual fields with each draft change', async () => {
    const { data: draft } = await POST(`${base}/PlannedAbsences`, { dateFrom: '2026-12-14', dateTo: '2026-12-15' })
    const { data: patched } = await PATCH(`${base}/PlannedAbsences${draftKey(draft.ID)}`, { type_code: 'COMPENSATION' })
    assert.equal(patched.workdays, 2)
    assert.equal(patched.effectText, '−9:36 Saldo (2 Tage)')
  })
})
