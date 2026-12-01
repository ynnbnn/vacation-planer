import { createHash } from 'node:crypto'
import { eachDay } from './dates.js'
import { formatDateCH } from './absences.js'
import { ABSENCE_TYPES } from './vacation.js'

/**
 * Vacation sync planner: computes which Kimai entries to create, update or delete
 * so that every workday of an APPROVED VACATION absence has exactly one app entry.
 * Pure function – all I/O happens in the service.
 */

export const STATUS = Object.freeze({ PLANNED: 'PLANNED', APPROVED: 'APPROVED' })
export const SYNC_TAG = 'ferienplaner'
export const ENTRY_TIMES = Object.freeze({ begin: '08:00:00', end: '12:48:00' })

/** Description written to Kimai, with a reference back to the planning. */
export function entryDescription(absence, plannerUrl) {
  const period = absence.dateFrom === absence.dateTo
    ? formatDateCH(absence.dateFrom)
    : `${formatDateCH(absence.dateFrom).slice(0, 6)}–${formatDateCH(absence.dateTo)}`
  const parts = [`Ferienplaner: ${absence.note?.trim() || 'Ferien'} (Planung ${period}, Ref. ${String(absence.ID).slice(0, 8)})`]
  if (plannerUrl) {
    parts.push(`${plannerUrl.replace(/\/+$/, '')}/planning/webapp/index.html#/PlannedAbsences(ID=${absence.ID},IsActiveEntity=true)`)
  }
  return parts.join(' ').slice(0, 500)
}

/** Workdays that should carry an app vacation entry: Map(date → absence). */
export function desiredDays({ absences, calendar }) {
  const days = new Map()
  const relevant = absences
    .filter(a => a.type_code === ABSENCE_TYPES.VACATION && a.status_code === STATUS.APPROVED && a.dateFrom && a.dateTo && a.dateFrom <= a.dateTo)
    .sort((a, b) => (a.dateFrom < b.dateFrom ? -1 : a.dateFrom > b.dateFrom ? 1 : String(a.ID).localeCompare(String(b.ID))))
  for (const a of relevant) {
    for (const d of eachDay(a.dateFrom, a.dateTo)) {
      if (calendar.isWorkday(d) && !days.has(d)) days.set(d, a)
    }
  }
  return days
}

/**
 * An entry may only be changed or deleted by the app if its id is recorded in
 * the app, it carries the sync tag and it is (still) a vacation entry on the
 * recorded date.
 */
export function isOwnEntry(entry, record, config) {
  return Boolean(
    entry && record &&
    entry.id === record.kimaiId &&
    entry.tags?.includes(SYNC_TAG) &&
    entry.project === config.kimai.projects.absence &&
    entry.activity === config.kimai.activities.vacation &&
    entry.date === record.date
  )
}

/**
 * @param {object} p
 * @param {Array} p.absences       all planned absences (ID, dateFrom, dateTo, type_code, status_code, note)
 * @param {import('./calendar.js').WorkCalendar} p.calendar
 * @param {Array} p.records        KimaiSyncEntries rows (ID, absenceID, date, kimaiId, description)
 * @param {Array} p.kimaiEntries   detailed Kimai entries covering all dates of `records` and desired days
 * @param {object} p.config        planner configuration
 * @param {string} [p.plannerUrl]  optional public URL for the description link
 * @returns {{ operations: Array, token: string }}
 */
export function planSync({ absences, calendar, records, kimaiEntries, config, plannerUrl }) {
  const desired = desiredDays({ absences, calendar })
  const byId = new Map(kimaiEntries.map(e => [e.id, e]))
  const isVacation = e => e.project === config.kimai.projects.absence && e.activity === config.kimai.activities.vacation
  const ops = []
  const covered = new Set() // dates that already have an own entry that stays
  const claimed = new Set() // ids of entries the app still owns (not counted as existing foreign entries)

  for (const record of [...records].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kimaiId - b.kimaiId))) {
    const entry = byId.get(record.kimaiId)
    const absence = desired.get(record.date)
    if (!entry) {
      ops.push({ action: 'forget', date: record.date, recordID: record.ID, kimaiId: record.kimaiId, absenceID: record.absenceID,
        message: 'Eintrag wurde in Kimai gelöscht – Verknüpfung wird entfernt' })
      continue
    }
    if (!isOwnEntry(entry, record, config)) {
      // no longer ours: from now on it counts like any foreign entry (→ day is skipped)
      ops.push({ action: 'protected', date: record.date, recordID: record.ID, kimaiId: record.kimaiId, absenceID: record.absenceID,
        message: 'Eintrag wurde in Kimai verändert (Tag, Datum, Projekt oder Tätigkeit) – wird nicht mehr von der App verwaltet' })
      continue
    }
    claimed.add(record.kimaiId)
    if (!absence || covered.has(record.date)) {
      ops.push({ action: 'delete', date: record.date, recordID: record.ID, kimaiId: record.kimaiId, absenceID: record.absenceID,
        message: absence ? 'Doppelter Eintrag' : 'Nicht mehr als genehmigte Ferien geplant' })
      continue
    }
    covered.add(record.date)
    const description = entryDescription(absence, plannerUrl)
    if (entry.description !== description || record.absenceID !== absence.ID) {
      ops.push({ action: 'update', date: record.date, recordID: record.ID, kimaiId: record.kimaiId, absenceID: absence.ID, description,
        message: 'Beschreibung wird angepasst' })
    }
  }

  for (const [date, absence] of desired) {
    if (covered.has(date)) continue
    const others = kimaiEntries.filter(e => e.date === date && !claimed.has(e.id))
    if (others.some(isVacation)) {
      ops.push({ action: 'skip', date, absenceID: absence.ID, message: 'Ferieneintrag existiert bereits in Kimai' })
    } else if (others.length) {
      ops.push({ action: 'skip', date, absenceID: absence.ID, message: 'An diesem Tag ist bereits Zeit in Kimai erfasst' })
    } else {
      ops.push({
        action: 'create', date, absenceID: absence.ID,
        begin: `${date}T${ENTRY_TIMES.begin}`, end: `${date}T${ENTRY_TIMES.end}`,
        description: entryDescription(absence, plannerUrl),
        message: 'Ferieneintrag 08:00–12:48 wird angelegt'
      })
    }
  }

  const order = { forget: 0, protected: 1, delete: 2, update: 3, create: 4, skip: 5 }
  ops.sort((a, b) => order[a.action] - order[b.action] || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { operations: ops, token: planToken(ops) }
}

/** Fingerprint of a plan; execution is refused if the plan changed since the preview. */
export function planToken(operations) {
  const relevant = operations.map(o => [o.action, o.date, o.kimaiId ?? null, o.absenceID ?? null, o.description ?? null])
  return createHash('sha256').update(JSON.stringify(relevant)).digest('hex').slice(0, 32)
}

/** Operations that change something (in Kimai or in the app). */
export const isChange = op => ['forget', 'protected', 'delete', 'update', 'create'].includes(op.action)
