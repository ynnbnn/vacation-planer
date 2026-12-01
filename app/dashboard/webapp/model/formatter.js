sap.ui.define([], function () {
  'use strict'

  const dateOf = iso => new Date(iso + 'T00:00:00Z')
  const fmt = (iso, options) => dateOf(iso).toLocaleDateString('de-CH', { timeZone: 'UTC', ...options })
  const days = n => {
    if (n === null || n === undefined || n === '') return ''
    const v = Number(n)
    return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',')
  }

  return {
    /** UI5 value state for a balance in seconds. */
    balanceState (seconds) {
      if (seconds > 0) return 'Success'
      if (seconds < 0) return 'Error'
      return 'None'
    },

    /** 2026-12-31 → 31.12.2026 */
    date (iso) {
      return iso ? fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
    },

    /** 2026-11-02 → Mo 02.11. */
    weekday (iso) {
      return iso ? `${fmt(iso, { weekday: 'short' })} ${fmt(iso, { day: '2-digit', month: '2-digit' })}` : ''
    },

    /** Day label with holiday / custom day off. */
    dayLabel (iso, holiday, customDayOff) {
      const label = iso ? `${fmt(iso, { weekday: 'short' })} ${fmt(iso, { day: '2-digit', month: '2-digit' })}` : ''
      const extra = holiday || customDayOff
      return extra ? `${label} (${extra})` : label
    },

    /** 2026-10 → Oktober 2026 */
    month (key) {
      return key ? fmt(key + '-01', { month: 'long', year: 'numeric' }) : ''
    },

    /** ISO timestamp → 06.11.2026, 14:32 */
    timestamp (iso) {
      if (!iso) return ''
      return new Date(iso).toLocaleString('de-CH', {
        timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
    },

    /** Days with Swiss decimal comma: 0.5 → 0,5 */
    days,

    weekRange (from, to) {
      return from && to ? `${fmt(from, { day: '2-digit', month: '2-digit' })} – ${fmt(to, { day: '2-digit', month: '2-digit', year: 'numeric' })}` : ''
    },

    /** Share of the entitlement that is taken or planned, 0–100. */
    vacationPercent (taken, planned, entitlement) {
      if (!entitlement) return 0
      return Math.max(0, Math.min(100, ((Number(taken) + Number(planned)) / Number(entitlement)) * 100))
    },

    vacationProgressText (taken, planned, entitlement) {
      if (entitlement === undefined || entitlement === null) return ''
      return `${days(Number(taken) + Number(planned))} von ${entitlement} Tagen bezogen oder geplant`
    },

    vacationState (level) {
      return { error: 'Error', warning: 'Warning' }[level] || 'Success'
    },

    openDaysState (open) {
      return Number(open) > 0 ? 'Warning' : Number(open) < 0 ? 'Error' : 'Success'
    },

    expiringState (n) {
      return Number(n) > 0 ? 'Error' : 'Success'
    },

    /** Days that expire at the deadline falling within the forecast range. */
    expiringText (n, year, deadline) {
      if (n === undefined || n === null) return ''
      if (!deadline) return 'Bis zum Zieldatum läuft keine Ferienfrist ab'
      const until = fmt(deadline, { day: '2-digit', month: '2-digit', year: 'numeric' })
      return Number(n) > 0
        ? `${days(n)} ${Number(n) === 1 ? 'Ferientag' : 'Ferientage'} ${year} ${Number(n) === 1 ? 'verfällt' : 'verfallen'} am ${until}`
        : `Keine Ferientage ${year} verfallen per ${until}`
    },

    /** Rest of the previous year: amount, usage and deadline (or expiry). */
    carryOverText (total, taken, planned, open, deadline, expired) {
      if (total === undefined || total === null) return ''
      if (!Number(total)) return 'Kein Rest'
      const until = deadline ? fmt(deadline, { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
      if (expired) {
        return Number(open) > 0 ? `${days(open)} von ${days(total)} Tagen am ${until} verfallen` : `${days(total)} Tage vollständig bezogen`
      }
      const used = Number(taken) + Number(planned)
      return `${days(total)} Tage, davon ${days(used)} bezogen/geplant – ${days(open)} offen, gültig bis ${until}`
    },

    carryOverState (total, open, expired) {
      if (!Number(total)) return 'None'
      if (expired) return Number(open) > 0 ? 'Error' : 'Success'
      return Number(open) > 0 ? 'Warning' : 'Success'
    },

    /** Validity of the current entitlement and a possible deduction. */
    entitlementNote (deadline, deducted, carryOverYear) {
      if (!deadline) return ''
      const until = fmt(deadline, { day: '2-digit', month: '2-digit', year: 'numeric' })
      const note = `Rest gültig bis ${until}`
      return Number(deducted) > 0 ? `${note} · Anspruch abzüglich ${days(deducted)} Tage Überbezug ${carryOverYear}` : note
    },

    standText (iso) {
      return iso ? `Stand ${fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric' })}` : ''
    },

    planEffectText (effectText, compensationDays) {
      if (effectText === undefined || effectText === null) return ''
      const n = Number(compensationDays) || 0
      return `Wirkung der Planung: ${effectText} (${n} ${n === 1 ? 'Kompensationstag' : 'Kompensationstage'})`
    },

    asOfText (iso) {
      return iso ? `Stand Ende ${fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric' })}` : ''
    }
  }
})
