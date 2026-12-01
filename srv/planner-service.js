import cds from '@sap/cds'
import { createKimaiClient } from './lib/kimai.js'
import { createKimaiWriter } from './lib/kimai-writer.js'
import { desiredDays, isChange, isOwnEntry, planSync, STATUS, SYNC_TAG } from './lib/sync.js'
import { plannerConfig } from './lib/config.js'
import { WorkCalendar } from './lib/calendar.js'
import { balanceAsOf, monthlyOverview, weekOverview } from './lib/balance.js'
import { expiringDays, nextDeadline, vacationSummary } from './lib/vacation.js'
import { forecast } from './lib/forecast.js'
import { absenceEffect, CRITICALITY, formatDateCH, overlapping } from './lib/absences.js'
import { addDays, assertDate, endOfWeek, formatDuration, isWeekend, maxDate, minDate, todayLocal, yearOf } from './lib/dates.js'

const LOG = cds.log('planner')

/** Adds h:mm text fields for the given duration keys. */
function withTexts(obj, keys, signed = []) {
  const out = { ...obj }
  for (const k of keys) out[`${k}Text`] = formatDuration(obj[k], { sign: signed.includes(k) })
  return out
}

/** German weekday name of an ISO date. */
function weekdayText(date) {
  return new Date(date + 'T00:00:00Z').toLocaleDateString('de-CH', { weekday: 'long', timeZone: 'UTC' })
}

const asArray = result => (Array.isArray(result) ? result : result ? [result] : [])

/**
 * Makes sure the columns needed to compute virtual elements are selected,
 * since Fiori Elements only requests the columns it displays.
 */
function ensureColumns(req, virtuals, sources) {
  const columns = req.query.SELECT?.columns
  if (!columns || columns.some(c => c === '*')) return
  const names = new Set(columns.map(c => c.ref?.[0]).filter(Boolean))
  if (!virtuals.some(v => names.has(v))) return
  for (const s of sources) if (!names.has(s)) columns.push({ ref: [s] })
}

export default class PlannerService extends cds.ApplicationService {
  init() {
    const config = plannerConfig()
    this.config = config
    this.kimai = createKimaiClient(process.env, config.kimai)
    this.kimaiWriter = createKimaiWriter(process.env, this.kimai)
    this.plannerUrl = process.env.PLANNER_URL || ''
    this.today = () => todayLocal() // overridable in tests
    LOG.info(`Kimai ${this.kimai.configured ? 'konfiguriert: ' + this.kimai.baseUrl : 'nicht konfiguriert'}`)

    const { PlannedAbsences, CustomDaysOff, HolidayOverrides, EffectiveHolidays } = this.entities
    const { KimaiSyncEntries: SyncTable, PlannedAbsences: AbsenceTable } = cds.entities('planner')

    // ---------------------------------------------------------------- helpers

    /** Calendar including the user's holiday overrides and custom days off. */
    const loadCalendar = async ({ withOverrides = true } = {}) => {
      const [overrides, customDaysOff] = withOverrides
        ? await Promise.all([
          SELECT.from(HolidayOverrides).columns('date', 'name', 'active'),
          SELECT.from(CustomDaysOff).columns('date', 'name')
        ])
        : [[], []]
      return new WorkCalendar({
        targetSecondsPerDay: config.targetSecondsPerDay,
        holidays: config.holidays,
        overrides,
        customDaysOff
      })
    }

    /** Kimai entries for calculations; rejects the request if Kimai is unavailable. */
    const loadEntries = async (req, from, to) => {
      if (!this.kimai.configured) return req.reject(503, 'Kimai ist nicht konfiguriert (KIMAI_URL / KIMAI_TOKEN).')
      if (from > to) return []
      try {
        return await this.kimai.entries({ from, to })
      } catch (err) {
        LOG.warn(err.message) // KimaiError messages never contain the token
        return req.reject(502, err.message)
      }
    }

    /** Dates with Kimai entries for display purposes; null if Kimai is unavailable. */
    const kimaiDatesBetween = async (from, to) => {
      if (!this.kimai.configured || from > to) return null
      try {
        return new Set((await this.kimai.entries({ from, to })).map(e => e.date))
      } catch (err) {
        LOG.warn(err.message)
        return null
      }
    }

    const dateParam = (req, name, fallback) => {
      const value = req.data[name] ?? fallback
      try {
        return assertDate(value, name)
      } catch {
        return req.reject(400, `Ungültiges Datum für „${name}“: ${value}`)
      }
    }

    const yearParam = (req, name, fallback) => {
      const year = Number(req.data[name] ?? fallback)
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return req.reject(400, `Ungültiges Jahr: ${req.data[name]}`)
      return year
    }

    const yesterday = () => addDays(this.today(), -1)

    // ------------------------------------------------------ planned absences

    this.before(['CREATE', 'UPDATE'], PlannedAbsences, async req => {
      let { dateFrom, dateTo } = req.data
      // On partial updates, fill the missing bound from the stored record
      if (req.event === 'UPDATE' && (!dateFrom || !dateTo)) {
        const stored = await SELECT.one.from(req.subject).columns('dateFrom', 'dateTo')
        dateFrom ??= stored?.dateFrom
        dateTo ??= stored?.dateTo
      }
      if (!dateFrom || !dateTo) return // @mandatory reports missing values
      if (dateFrom > dateTo) {
        return req.error(400, 'Das Bis-Datum darf nicht vor dem Von-Datum liegen.', 'dateTo')
      }

      const calendar = await loadCalendar()
      if (calendar.workdaysBetween(dateFrom, dateTo).length === 0) {
        req.warn('Der Zeitraum enthält keinen Arbeitstag (nur Wochenende, Feiertage oder freie Tage).', 'dateFrom')
      }
      const id = req.data.ID ?? req.params?.[0]?.ID ?? req.params?.[0]
      const others = await SELECT.from(PlannedAbsences)
        .columns('ID', 'dateFrom', 'dateTo')
        .where({ dateFrom: { '<=': dateTo }, dateTo: { '>=': dateFrom } })
      for (const o of overlapping(others, { dateFrom, dateTo, id })) {
        req.warn(`Überschneidet sich mit einer anderen Abwesenheit (${formatDateCH(o.dateFrom)} – ${formatDateCH(o.dateTo)}).`, 'dateFrom')
      }
    })

    const absenceVirtuals = ['workdays', 'kimaiDays', 'plannedDays', 'effectText', 'effectCriticality', 'kimaiText']
    this.before('READ', [PlannedAbsences, PlannedAbsences.drafts], req =>
      ensureColumns(req, absenceVirtuals, ['ID', 'dateFrom', 'dateTo', 'type_code', 'status_code'])
    )
    this.after('READ', [PlannedAbsences, PlannedAbsences.drafts], async result => {
      const rows = asArray(result).filter(r => r.dateFrom && r.dateTo)
      if (!rows.length) return
      const from = rows.reduce((m, r) => (r.dateFrom < m ? r.dateFrom : m), rows[0].dateFrom)
      const to = rows.reduce((m, r) => (r.dateTo > m ? r.dateTo : m), rows[0].dateTo)
      const ids = rows.map(r => r.ID).filter(Boolean)
      const [calendar, kimaiDates, records] = await Promise.all([
        loadCalendar(),
        kimaiDatesBetween(from, to),
        ids.length ? SELECT.from(SyncTable).columns('absenceID').where({ absenceID: { in: ids } }) : []
      ])
      const synced = new Map()
      for (const r of records) synced.set(r.absenceID, (synced.get(r.absenceID) ?? 0) + 1)
      const today = this.today()
      for (const row of rows) {
        Object.assign(row, absenceEffect({ absence: row, calendar, today, kimaiDates }))
        row.kimaiText = kimaiSyncText(row, calendar, synced.get(row.ID) ?? 0)
      }
    })

    /** Short sync status of an absence for the UI. */
    function kimaiSyncText(row, calendar, syncedDays) {
      if (row.type_code !== 'VACATION') return syncedDays ? `${syncedDays} Einträge werden beim nächsten Sync entfernt` : null
      if ((row.status_code ?? STATUS.PLANNED) !== STATUS.APPROVED) {
        return syncedDays ? `${syncedDays} Einträge werden beim nächsten Sync entfernt` : 'Nicht übertragen (geplant)'
      }
      const wanted = desiredDays({ absences: [{ ...row, status_code: STATUS.APPROVED }], calendar }).size
      if (wanted === syncedDays) return `In Kimai (${syncedDays} ${syncedDays === 1 ? 'Tag' : 'Tage'})`
      return `Synchronisation ausstehend (${syncedDays} von ${wanted})`
    }

    // Return freshly computed virtual fields with every draft change, so the UI
    // updates immediately (the OData model merges PATCH responses into its cache).
    this.after('UPDATE', PlannedAbsences.drafts, async (result, req) => {
      if (!result || typeof result !== 'object') return
      const ID = result.ID ?? req.data.ID
      const draft = await SELECT.one.from(PlannedAbsences.drafts).columns('ID', 'dateFrom', 'dateTo', 'type_code', 'status_code').where({ ID })
      if (!draft?.dateFrom || !draft?.dateTo) return
      const [calendar, kimaiDates, records] = await Promise.all([
        loadCalendar(),
        kimaiDatesBetween(draft.dateFrom, draft.dateTo),
        SELECT.from(SyncTable).columns('ID').where({ absenceID: ID })
      ])
      Object.assign(result, absenceEffect({ absence: draft, calendar, today: this.today(), kimaiDates }))
      result.kimaiText = kimaiSyncText(draft, calendar, records.length)
    })

    // -------------------------------------------------------- custom days off

    this.before('READ', [CustomDaysOff, CustomDaysOff.drafts], req => ensureColumns(req, ['weekdayText'], ['date']))
    this.after('READ', [CustomDaysOff, CustomDaysOff.drafts], result => {
      for (const row of asArray(result)) if (row.date) row.weekdayText = weekdayText(row.date)
    })

    this.after('UPDATE', CustomDaysOff.drafts, (result, req) => {
      const date = result?.date ?? req.data.date
      if (result && typeof result === 'object' && date) result.weekdayText = weekdayText(date)
    })

    this.before(['CREATE', 'UPDATE'], CustomDaysOff, req => {
      if (req.data.date && isWeekend(req.data.date)) {
        req.warn('Dieser Tag ist ein Wochenende und hat ohnehin kein Soll.', 'date')
      }
    })

    // ------------------------------------------------------ holiday overrides

    const overrideVirtuals = ['computedHoliday', 'effectText', 'effectCriticality']
    this.before('READ', [HolidayOverrides, HolidayOverrides.drafts], req =>
      ensureColumns(req, overrideVirtuals, ['date', 'active'])
    )
    this.after('READ', [HolidayOverrides, HolidayOverrides.drafts], async result => {
      const rows = asArray(result).filter(r => r.date)
      if (!rows.length) return
      const base = await loadCalendar({ withOverrides: false })
      for (const row of rows) {
        const computed = base.holiday(row.date)
        row.computedHoliday = computed
        Object.assign(row, overrideEffect(row, computed))
      }
    })

    function overrideEffect(row, computed) {
      if (row.active === false) {
        return computed
          ? { effectText: `„${computed}“ zählt nicht als Feiertag`, effectCriticality: CRITICALITY.CRITICAL }
          : { effectText: 'Ohne Wirkung: an diesem Datum gibt es keinen berechneten Feiertag', effectCriticality: CRITICALITY.NEGATIVE }
      }
      if (computed) return { effectText: 'Ohne Wirkung: ist bereits ein Feiertag', effectCriticality: CRITICALITY.NEUTRAL }
      if (isWeekend(row.date)) return { effectText: 'Ohne Wirkung: fällt auf ein Wochenende', effectCriticality: CRITICALITY.NEUTRAL }
      return { effectText: 'Zusätzlicher Feiertag (kein Soll)', effectCriticality: CRITICALITY.POSITIVE }
    }

    this.after('UPDATE', HolidayOverrides.drafts, async (result, req) => {
      if (!result || typeof result !== 'object') return
      const draft = await SELECT.one.from(HolidayOverrides.drafts).columns('date', 'active').where({ ID: result.ID ?? req.data.ID })
      if (!draft?.date) return
      const computed = (await loadCalendar({ withOverrides: false })).holiday(draft.date)
      Object.assign(result, { computedHoliday: computed }, overrideEffect(draft, computed))
    })

    this.before(['CREATE', 'UPDATE'], HolidayOverrides, req => {
      if (req.data.active !== false && req.data.name === '') req.data.name = null
    })

    // ---------------------------------------------------- effective holidays

    this.on('READ', EffectiveHolidays, async req => {
      const calendar = await loadCalendar()
      const thisYear = yearOf(this.today())
      const overrides = new Map((await SELECT.from(HolidayOverrides).columns('date', 'active')).map(o => [o.date, o]))
      const rows = new Map()
      for (const year of [thisYear, thisYear + 1]) {
        for (const [date, name] of calendar.holidays(year)) {
          rows.set(date, {
            date, name, year,
            source: overrides.get(date)?.active ? 'Anpassung' : 'Kanton Zug',
            weekdayText: weekdayText(date),
            onWorkday: !isWeekend(date)
          })
        }
        for (const [date, name] of calendar.customDaysOff) {
          if (yearOf(date) !== year || rows.has(date)) continue
          rows.set(date, { date, name, year, source: 'Eigener freier Tag', weekdayText: weekdayText(date), onWorkday: !isWeekend(date) })
        }
      }
      let list = [...rows.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
      const key = req.params?.[0]?.date ?? req.params?.[0]
      if (key) return list.find(r => r.date === key) ?? null
      const total = list.length
      if (req.query.SELECT?.columns?.some(c => c.as === '$count')) return [{ $count: total }] // GET …/$count
      const limit = req.query.SELECT?.limit
      const offset = limit?.offset?.val ?? 0
      const rowsLimit = limit?.rows?.val
      list = list.slice(offset, rowsLimit != null ? offset + rowsLimit : undefined)
      list.$count = total
      return list
    })

    // ------------------------------------------------------------ functions

    this.on('kimaiStatus', async () => {
      const status = {
        configured: this.kimai.configured,
        connected: false,
        entriesSinceCutoff: null,
        cutoffDate: config.cutoffDate,
        message: null
      }
      if (!this.kimai.configured) {
        status.message = 'KIMAI_URL und KIMAI_TOKEN sind nicht gesetzt.'
        return status
      }
      try {
        const entries = await this.kimai.entries({ from: config.cutoffDate, to: this.today() })
        status.connected = true
        status.entriesSinceCutoff = entries.length
        status.message = 'Verbindung zu Kimai erfolgreich.'
      } catch (err) {
        LOG.warn(err.message)
        status.message = err.message
      }
      return status
    })

    this.on('balance', async req => {
      const date = dateParam(req, 'date', yesterday())
      const [calendar, entries] = await Promise.all([loadCalendar(), loadEntries(req, config.cutoffDate, date)])
      const { cutoff, ...result } = balanceAsOf({ entries, calendar, cutoff: config.cutoffDate, date })
      return withTexts({ ...result, cutoffDate: cutoff }, ['target', 'actual', 'balance'], ['balance'])
    })

    this.on('monthlyOverview', async req => {
      const until = dateParam(req, 'until', yesterday())
      const [calendar, entries] = await Promise.all([loadCalendar(), loadEntries(req, config.cutoffDate, until)])
      return monthlyOverview({ entries, calendar, cutoff: config.cutoffDate, until }).map(row =>
        withTexts(row, ['target', 'actual', 'diff', 'cumulative'], ['diff', 'cumulative'])
      )
    })

    this.on('week', async req => {
      const date = dateParam(req, 'date', this.today())
      const calendar = await loadCalendar()
      const draft = weekOverview({ entries: [], calendar, date })
      const entries = await loadEntries(req, draft.from, draft.to)
      const week = weekOverview({ entries, calendar, date })
      return {
        ...withTexts(week, ['target', 'actual', 'diff'], ['diff']),
        days: week.days.map(d => withTexts(d, ['target', 'actual', 'diff'], ['diff']))
      }
    })

    /** Kimai range needed for the vacation ledger of `year` (start year … 31.01. of the following year). */
    const vacationRange = year => ({
      from: `${Math.min(config.vacationStartYear ?? year, year)}-01-01`,
      to: `${year + 1}-${config.vacationCarryOverUntil ?? '01-31'}`
    })

    this.on('vacation', async req => {
      const asOf = dateParam(req, 'asOf', this.today())
      const year = yearParam(req, 'year', yearOf(asOf))
      const [calendar, entries, absences] = await Promise.all([
        loadCalendar(),
        // from the start of the vacation ledger up to the deadline (31.01.) of the following year
        loadEntries(req, `${Math.min(config.vacationStartYear ?? year, year)}-01-01`, vacationRange(year).to),
        SELECT.from(PlannedAbsences).columns('dateFrom', 'dateTo', 'type_code')
      ])
      return vacationSummary({ year, entries, absences, calendar, asOf, config })
    })

    /**
     * Computes balance, vacation, week, months and forecast from one set of Kimai entries.
     * `entries` must cover min(cutoff, 1.1.) … max(31.12., end of week, targetDate).
     */
    const computeAll = ({ entries, calendar, absences, today, targetDate }) => {
      const asOf = addDays(today, -1)
      const year = yearOf(today)
      const { cutoff, ...bal } = balanceAsOf({ entries, calendar, cutoff: config.cutoffDate, date: asOf })
      const vacation = vacationSummary({ year, entries, absences, calendar, asOf: today, config })
      const week = weekOverview({ entries, calendar, date: today })
      const months = monthlyOverview({ entries, calendar, cutoff: config.cutoffDate, until: asOf })
      const kimaiDates = new Set(entries.map(e => e.date))
      const fc = forecast({ balanceToday: bal.balance, today, targetDate, absences, calendar, kimaiDates })
      // vacation days whose deadline (31.01.) falls between today and the target date and are not planned
      const expiring = expiringDays({ entries, absences, calendar, asOf: today, config, from: today, to: targetDate })
      return {
        balance: withTexts({ ...bal, cutoffDate: cutoff }, ['target', 'actual', 'balance'], ['balance']),
        vacation,
        week: {
          ...withTexts(week, ['target', 'actual', 'diff'], ['diff']),
          days: week.days.map(d => withTexts(d, ['target', 'actual', 'diff'], ['diff']))
        },
        months: months.map(row => withTexts(row, ['target', 'actual', 'diff', 'cumulative'], ['diff', 'cumulative'])),
        forecast: withTexts(
          {
            ...fc,
            vacationYear: expiring.deadline ? yearOf(expiring.deadline) - 1 : null,
            vacationDeadline: expiring.deadline,
            expiringVacationDays: expiring.expiringDays
          },
          ['balanceToday', 'balanceEffect', 'balanceAtTarget'],
          ['balanceToday', 'balanceEffect', 'balanceAtTarget']
        )
      }
    }

    const loadForDashboard = async (req, today, targetDate) => {
      const year = yearOf(today)
      const from = minDate(config.cutoffDate, vacationRange(year).from)
      const to = maxDate(maxDate(vacationRange(year).to, endOfWeek(today)), maxDate(targetDate, vacationRange(yearOf(targetDate)).to))
      const [calendar, absences, entries] = await Promise.all([
        loadCalendar(),
        SELECT.from(PlannedAbsences).columns('dateFrom', 'dateTo', 'type_code'),
        loadEntries(req, from, to)
      ])
      return { calendar, absences, entries }
    }

    this.on('forecast', async req => {
      const today = this.today()
      const targetDate = dateParam(req, 'targetDate', nextDeadline(today, config))
      const data = await loadForDashboard(req, today, targetDate)
      return computeAll({ ...data, today, targetDate }).forecast
    })

    this.on('dashboard', async req => {
      const today = this.today()
      const targetDate = dateParam(req, 'targetDate', nextDeadline(today, config))
      if (req.data.refresh) this.kimai.clearCache?.()
      const result = { today, generatedAt: new Date().toISOString(), kimaiOk: false, message: null }
      if (!this.kimai.configured) {
        return { ...result, message: 'Kimai ist nicht konfiguriert (KIMAI_URL / KIMAI_TOKEN in der .env setzen).' }
      }
      let data
      try {
        data = await loadForDashboard({ reject: (code, msg) => { throw new Error(msg) } }, today, targetDate)
      } catch (err) {
        return { ...result, message: err.message } // KimaiError messages are user-friendly and token-free
      }
      return { ...result, kimaiOk: true, ...computeAll({ ...data, today, targetDate }) }
    })

    // ------------------------------------------------------- vacation sync

    const ACTION_TEXT = {
      create: 'Anlegen', update: 'Beschreibung anpassen', delete: 'Löschen',
      skip: 'Überspringen', forget: 'Verknüpfung entfernen', protected: 'Nicht mehr verwalten'
    }

    /** Runs fn in its own committed transaction (independent of the request). */
    const inOwnTx = fn => cds.tx(fn)

    /** Loads everything the sync planner needs and computes the plan. */
    const computeSyncPlan = async () => {
      const { absences, records, calendar } = await inOwnTx(async () => ({
        absences: await SELECT.from(AbsenceTable).columns('ID', 'dateFrom', 'dateTo', 'type_code', 'status_code', 'note'),
        records: await SELECT.from(SyncTable).columns('ID', 'absenceID', 'date', 'kimaiId', 'description'),
        calendar: await loadCalendar()
      }))
      const desired = desiredDays({ absences, calendar })
      const dates = [...desired.keys(), ...records.map(r => r.date)].sort()
      const kimaiEntries = dates.length ? await this.kimai.detailedEntries({ from: dates[0], to: dates.at(-1) }) : []
      const plan = planSync({ absences, calendar, records, kimaiEntries, config, plannerUrl: this.plannerUrl })
      const byId = new Map(absences.map(a => [a.ID, a]))
      const describe = op => {
        const a = byId.get(op.absenceID)
        return {
          action: op.action,
          actionText: ACTION_TEXT[op.action],
          date: op.date,
          absenceID: op.absenceID ?? null,
          absenceText: a ? `${a.note || 'Ferien'} (${formatDateCH(a.dateFrom)} – ${formatDateCH(a.dateTo)})` : 'Gelöschte Planung',
          kimaiId: op.kimaiId ?? null,
          message: op.message
        }
      }
      return { ...plan, records, describe }
    }

    const syncUnavailable = () => {
      if (!this.kimai.configured) return 'Kimai ist nicht konfiguriert (KIMAI_URL / KIMAI_TOKEN).'
      if (!this.kimaiWriter.enabled) return 'Schreiben nach Kimai ist deaktiviert. Für die Synchronisation KIMAI_SYNC_ENABLED=true in der .env setzen.'
      return null
    }

    this.on('syncPreview', async () => {
      if (!this.kimai.configured) return { enabled: false, message: syncUnavailable(), planToken: null, changes: 0, operations: [] }
      let plan
      try {
        plan = await computeSyncPlan()
      } catch (err) {
        LOG.warn(err.message)
        return { enabled: false, message: err.message, planToken: null, changes: 0, operations: [] }
      }
      const changes = plan.operations.filter(isChange).length
      const blocked = syncUnavailable()
      return {
        enabled: !blocked,
        message: blocked ?? (changes ? `${changes} Änderung(en) bereit zur Synchronisation.` : 'Alles synchronisiert – nichts zu tun.'),
        planToken: plan.token,
        changes,
        operations: plan.operations.map(plan.describe)
      }
    })

    this.on('syncExecute', async req => {
      const blocked = syncUnavailable()
      if (blocked) return req.reject(409, blocked)
      const plan = await computeSyncPlan().catch(err => req.reject(502, err.message))
      if (!req.data.planToken || req.data.planToken !== plan.token) {
        return req.reject(409, 'Die Planung oder Kimai hat sich seit der Vorschau geändert. Bitte die Vorschau neu laden.')
      }
      const recordsById = new Map(plan.records.map(r => [r.ID, r]))
      const ownCheck = op => entry => isOwnEntry(entry, recordsById.get(op.recordID), config)
      let ids = null
      const results = []
      for (const op of plan.operations) {
        const out = { ...plan.describe(op), ok: true }
        try {
          switch (op.action) {
            case 'forget':
            case 'protected':
              await inOwnTx(() => DELETE.from(SyncTable).where({ ID: op.recordID }))
              break
            case 'delete':
              await this.kimaiWriter.deleteOwnTimesheet(op.kimaiId, ownCheck(op))
              await inOwnTx(() => DELETE.from(SyncTable).where({ ID: op.recordID }))
              break
            case 'update':
              await this.kimaiWriter.updateOwnDescription(op.kimaiId, op.description, ownCheck(op))
              await inOwnTx(() => UPDATE(SyncTable, op.recordID).with({ description: op.description, absenceID: op.absenceID }))
              break
            case 'create': {
              ids ??= await this.kimai.projectAndActivity(config.kimai.projects.absence, config.kimai.activities.vacation)
              const kimaiId = await this.kimaiWriter.createTimesheet({
                begin: op.begin, end: op.end, projectId: ids.projectId, activityId: ids.activityId,
                description: op.description, tags: [SYNC_TAG]
              })
              out.kimaiId = kimaiId
              // store the id right away, independent of the rest of the run
              await inOwnTx(() => INSERT.into(SyncTable).entries({ absenceID: op.absenceID, date: op.date, kimaiId, description: op.description }))
              break
            }
            default:
              continue // skip: nothing to do
          }
          out.message = {
            create: `Angelegt (Kimai-ID ${out.kimaiId})`,
            update: 'Beschreibung angepasst',
            delete: 'In Kimai gelöscht',
            forget: 'Verknüpfung entfernt',
            protected: 'Wird nicht mehr von der App verwaltet'
          }[op.action]
        } catch (err) {
          LOG.warn(`Sync ${op.action} ${op.date}: ${err.message}`)
          out.ok = false
          out.message = err.message
        }
        results.push(out)
      }
      this.kimai.clearCache()
      const failed = results.filter(r => !r.ok).length
      const succeeded = results.length - failed
      return {
        ok: failed === 0,
        message: failed ? `${succeeded} erfolgreich, ${failed} fehlgeschlagen.` : `${succeeded} Änderung(en) synchronisiert.`,
        succeeded,
        failed,
        operations: results
      }
    })

    this.on('holidays', async req => {
      const year = yearParam(req, 'year', yearOf(this.today()))
      const calendar = await loadCalendar()
      return [...calendar.holidays(year)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, name]) => ({ date, name }))
    })

    return super.init()
  }
}
