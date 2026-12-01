sap.ui.define([], function () {
  'use strict'

  const pad = n => String(n).padStart(2, '0')
  const toIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  // values may arrive as ISO 'yyyy-MM-dd', as Date or already formatted 'dd.MM.yyyy'
  const parse = value => {
    if (!value) return null
    if (value instanceof Date) return value
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
    if (m) return new Date(+m[1], m[2] - 1, +m[3])
    m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value)
    return m ? new Date(+m[3], m[2] - 1, +m[1]) : null
  }
  const toCH = value => {
    const d = parse(value)
    return d ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` : ''
  }

  return {
    /** 'yyyy-MM-dd' → local Date (for the DateRangeSelection). */
    toDate (value) {
      return parse(value)
    },

    /** Display mode: 21.12.2026 – 31.12.2026 */
    periodText (from, to) {
      if (!from) return ''
      return !to || toCH(from) === toCH(to) ? toCH(from) : `${toCH(from)} – ${toCH(to)}`
    },

    /** Writes both dates to the draft; a single selected day means from = to. */
    onChange (event) {
      const from = event.getParameter('from')
      const to = event.getParameter('to') || from
      const context = event.getSource().getBindingContext()
      if (!event.getParameter('valid') || !from || !context) return
      Promise.all([
        context.setProperty('dateFrom', toIso(from)),
        context.setProperty('dateTo', toIso(to))
      ]).then(() => context.requestSideEffects(
        // recompute the derived fields (Fiori Elements side effects only fire for its own fields)
        ['workdays', 'kimaiDays', 'plannedDays', 'effectText', 'effectCriticality', 'kimaiText'].map(p => ({ $PropertyPath: p }))
      )).catch(() => { /* messages are shown by Fiori Elements */ })
    }
  }
})
