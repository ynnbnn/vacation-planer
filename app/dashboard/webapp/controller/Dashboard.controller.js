sap.ui.define([
  'sap/ui/core/mvc/Controller',
  'sap/ui/model/json/JSONModel',
  'planner/dashboard/model/formatter'
], function (Controller, JSONModel, formatter) {
  'use strict'

  const SERVICE = '/odata/v4/planner'

  return Controller.extend('planner.dashboard.controller.Dashboard', {
    fmt: formatter,

    onInit () {
      this.model = new JSONModel({})
      this.viewModel = new JSONModel({ busy: false, targetDate: null })
      this.getView().setModel(this.model)
      this.getView().setModel(this.viewModel, 'view')
      this.load(false)
    },

    /** Loads all dashboard data in one request. */
    async load (refresh) {
      const target = this.viewModel.getProperty('/targetDate')
      this.viewModel.setProperty('/busy', true)
      try {
        const url = `${SERVICE}/dashboard(targetDate=${target || 'null'},refresh=${refresh ? 'true' : 'false'})`
        const response = await fetch(url, { headers: { Accept: 'application/json' } })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`)
        if (data.week?.days) {
          // weekdays always, weekend only if something was booked
          data.week.visibleDays = data.week.days
            .filter(d => d.target > 0 || d.actual > 0 || d.holiday || d.customDayOff)
            .map(d => ({ ...d, today: d.date === data.today }))
        }
        this.model.setData(data)
        if (!target && data.forecast?.targetDate) this.viewModel.setProperty('/targetDate', data.forecast.targetDate)
      } catch (err) {
        const text = this.getOwnerComponent().getModel('i18n').getResourceBundle().getText('loadError')
        this.model.setData({ kimaiOk: false, message: `${text}: ${err.message}` })
      } finally {
        this.viewModel.setProperty('/busy', false)
      }
    },

    onRefresh () {
      this.load(true)
    },

    onTargetDateChange (event) {
      if (!event.getParameter('valid')) return
      this.viewModel.setProperty('/targetDate', event.getParameter('value') || null)
      this.load(false)
    },

    onNavPlanning () {
      window.location.href = 'planning/webapp/index.html'
    },

    onNavDaysOff () {
      window.location.href = 'daysoff/webapp/index.html'
    }
  })
})
