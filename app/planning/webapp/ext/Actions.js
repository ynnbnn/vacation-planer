sap.ui.define([
  'sap/m/Dialog',
  'sap/m/Button',
  'sap/m/MessageStrip',
  'sap/m/Table',
  'sap/m/Column',
  'sap/m/ColumnListItem',
  'sap/m/Text',
  'sap/m/ObjectStatus',
  'sap/m/VBox',
  'sap/ui/model/json/JSONModel'
], function (Dialog, Button, MessageStrip, Table, Column, ColumnListItem, Text, ObjectStatus, VBox, JSONModel) {
  'use strict'

  const SERVICE = '/odata/v4/planner'

  const STATE = { create: 'Success', update: 'Information', delete: 'Error', skip: 'None', forget: 'Warning', protected: 'Warning' }
  const toCH = iso => {
    if (!iso) return ''
    const [y, m, d] = iso.split('-')
    return `${d}.${m}.${y}`
  }

  async function request (path, options = {}) {
    const response = await fetch(`${SERVICE}/${path}`, {
      ...options,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) }
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`)
    return data
  }

  function createDialog (model, onExecute) {
    const table = new Table({
      growing: true,
      growingThreshold: 50,
      noDataText: 'Keine genehmigten Ferien zu synchronisieren.',
      columns: [
        new Column({ header: new Text({ text: 'Datum' }), width: '7rem' }),
        new Column({ header: new Text({ text: 'Aktion' }), width: '11rem' }),
        new Column({ header: new Text({ text: 'Planung' }), minScreenWidth: 'Tablet', demandPopin: true }),
        new Column({ header: new Text({ text: 'Hinweis' }), minScreenWidth: 'Tablet', demandPopin: true })
      ]
    })
    table.bindItems({
      path: '/operations',
      template: new ColumnListItem({
        cells: [
          new Text({ text: { path: 'date', formatter: toCH } }),
          new ObjectStatus({
            text: '{actionText}',
            state: {
              parts: ['action', 'ok'],
              formatter: (action, ok) => (ok === false ? 'Error' : STATE[action] || 'None')
            },
            icon: { path: 'ok', formatter: ok => (ok === false ? 'sap-icon://error' : ok === true ? 'sap-icon://accept' : '') }
          }),
          new Text({ text: '{absenceText}' }),
          new Text({ text: '{message}' })
        ]
      })
    })

    const executeButton = new Button({
      text: 'Ausführen',
      type: 'Emphasized',
      visible: '{= !${/done} }',
      enabled: '{= ${/enabled} && ${/changes} > 0 && !${/busy} }',
      press: onExecute
    })

    const dialog = new Dialog({
      title: 'Ferien mit Kimai synchronisieren',
      contentWidth: '56rem',
      resizable: true,
      draggable: true,
      busy: '{/busy}',
      content: new VBox({
        items: [
          new MessageStrip({
            text: '{/message}',
            type: '{= ${/ok} === false || ${/enabled} === false ? (${/done} ? \'Error\' : \'Warning\') : (${/done} ? \'Success\' : \'Information\') }',
            showIcon: true
          }).addStyleClass('sapUiSmallMargin'),
          table
        ]
      }),
      beginButton: executeButton,
      endButton: new Button({
        text: '{= ${/done} ? \'Schliessen\' : \'Abbrechen\' }',
        press: () => dialog.close()
      }),
      afterClose: () => dialog.destroy()
    })
    dialog.setModel(model)
    return dialog
  }

  return {
    /** Header action: back to the dashboard (start page). */
    toDashboard () {
      window.location.href = '/'
    },

    /** Table action: preview of the Kimai sync, executed only after confirmation. */
    async openSync () {
      const extensionAPI = this
      const model = new JSONModel({ busy: true, done: false, enabled: false, changes: 0, message: 'Vorschau wird geladen…', operations: [] })
      const dialog = createDialog(model, async () => {
        model.setProperty('/busy', true)
        try {
          const result = await request('syncExecute', {
            method: 'POST',
            body: JSON.stringify({ planToken: model.getProperty('/planToken') })
          })
          model.setData({ ...model.getData(), ...result, done: true, busy: false })
          extensionAPI?.refresh?.()
        } catch (err) {
          model.setData({ ...model.getData(), ok: false, done: true, busy: false, message: err.message })
        }
      })
      dialog.open()
      try {
        const preview = await request('syncPreview()')
        model.setData({ ...preview, busy: false, done: false })
      } catch (err) {
        model.setData({ busy: false, done: true, ok: false, enabled: false, message: err.message, operations: [] })
      }
    }
  }
})
