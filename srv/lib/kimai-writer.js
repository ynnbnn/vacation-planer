/**
 * Narrow write client for Kimai, used only by the vacation sync.
 *
 * Safety rules:
 *  - Disabled unless explicitly enabled (KIMAI_SYNC_ENABLED=true).
 *  - Only /api/timesheets: create, update the description, delete.
 *  - Update and delete re-read the entry fresh from Kimai and run an ownership
 *    check right before writing; foreign entries are never touched.
 *  - The token is kept private and never appears in errors or logs.
 */
import { KimaiError, normalizeBaseUrl } from './kimai.js'

export class KimaiWriter {
  #token
  #fetch

  /**
   * @param {object} options
   * @param {string} options.baseUrl
   * @param {string} options.token
   * @param {boolean} options.enabled   writes are refused unless true
   * @param {import('./kimai.js').KimaiClient} options.reader  used for fresh reads before writes
   * @param {Function} [options.fetch]
   */
  constructor({ baseUrl, token, enabled = false, reader, fetch }) {
    this.baseUrl = normalizeBaseUrl(baseUrl)
    this.#token = token || ''
    this.enabled = Boolean(enabled) && Boolean(this.baseUrl && this.#token)
    this.reader = reader
    this.#fetch = fetch || globalThis.fetch.bind(globalThis)
  }

  toJSON() {
    return { baseUrl: this.baseUrl, enabled: this.enabled }
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return `KimaiWriter { baseUrl: '${this.baseUrl}', enabled: ${this.enabled} }`
  }

  async #send(method, path, body) {
    if (!this.enabled) throw new KimaiError('Schreiben nach Kimai ist deaktiviert (KIMAI_SYNC_ENABLED=true setzen).', { path })
    let response
    try {
      response = await this.#fetch(`${this.baseUrl}/api/${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.#token}`
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    } catch (err) {
      throw new KimaiError(`Kimai nicht erreichbar: ${method} /api/${path} (${err?.cause?.code || err?.message || 'Netzwerkfehler'})`, { path })
    }
    const text = await response.text().catch(() => '')
    if (!response.ok) {
      let detail = ''
      try { detail = JSON.parse(text)?.message ?? '' } catch { detail = /<html/i.test(text) ? '' : text }
      detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 200)
      if (this.#token) detail = detail.split(this.#token).join('***')
      throw new KimaiError(`Kimai-Anfrage fehlgeschlagen: ${method} /api/${path} → HTTP ${response.status}${detail ? `: ${detail}` : ''}`, {
        status: response.status, path
      })
    }
    try { return text ? JSON.parse(text) : null } catch { return null }
  }

  /** Re-reads an entry fresh from Kimai and refuses to continue unless `isOwn(entry)` holds. */
  async #ownedEntry(id, isOwn) {
    const entry = await this.reader.timesheet(id)
    if (!entry) throw new KimaiError(`Kimai-Eintrag ${id} existiert nicht mehr`, { status: 404 })
    if (!isOwn(entry)) {
      throw new KimaiError(`Schutz: Kimai-Eintrag ${id} stammt nicht (mehr) von der App und wird nicht verändert`, { status: 409 })
    }
    return entry
  }

  /**
   * Creates a timesheet. Returns the new Kimai id.
   * @param {{ begin: string, end: string, projectId: number, activityId: number, description: string, tags: string[] }} t
   */
  async createTimesheet({ begin, end, projectId, activityId, description, tags }) {
    const created = await this.#send('POST', 'timesheets', {
      begin, end, project: projectId, activity: activityId, description, tags: tags.join(',')
    })
    if (!created?.id) throw new KimaiError('Kimai hat keine ID für den neuen Eintrag geliefert')
    return created.id
  }

  /** Updates the description of an own entry (ownership checked right before writing). */
  async updateOwnDescription(id, description, isOwn) {
    await this.#ownedEntry(id, isOwn)
    await this.#send('PATCH', `timesheets/${encodeURIComponent(id)}`, { description })
  }

  /** Deletes an own entry (ownership checked right before writing). */
  async deleteOwnTimesheet(id, isOwn) {
    await this.#ownedEntry(id, isOwn)
    await this.#send('DELETE', `timesheets/${encodeURIComponent(id)}`)
  }
}

export function createKimaiWriter(env = process.env, reader) {
  return new KimaiWriter({
    baseUrl: env.KIMAI_URL,
    token: env.KIMAI_TOKEN,
    enabled: String(env.KIMAI_SYNC_ENABLED ?? '').toLowerCase() === 'true',
    reader
  })
}
