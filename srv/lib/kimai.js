/**
 * Read-only client for the Kimai REST API.
 *
 * Safety rules:
 *  - Only HTTP GET is ever issued. There is intentionally no method to write.
 *  - The API token is kept in a private field and never appears in errors,
 *    logs or return values.
 *  - Responses are cached in memory (default 5 minutes) per request URL.
 *
 * This module has no dependency on @sap/cds so it can be reused by scripts.
 */

const DEFAULT_CACHE_MS = 5 * 60 * 1000
const DEFAULT_PAGE_SIZE = 250
const MAX_PAGES = 1000 // hard stop against endless paging loops

export class KimaiError extends Error {
  constructor(message, { status, path } = {}) {
    super(message)
    this.name = 'KimaiError'
    this.status = status
    this.path = path
  }
}

/** Normalizes a configured base URL: strips trailing slashes and a trailing "/api". */
export function normalizeBaseUrl(url) {
  if (!url) return ''
  return String(url).trim().replace(/\/+$/, '').replace(/\/api$/i, '')
}

/** Formats a local date (YYYY-MM-DD) plus time as Kimai's HTML5 datetime (no timezone). */
function toKimaiDateTime(date, time) {
  return `${date}T${time}`
}

export class KimaiClient {
  #token
  #fetch
  #cache = new Map()

  /**
   * @param {object} options
   * @param {string} options.baseUrl  Kimai base URL, e.g. https://kimai.example.com
   * @param {string} options.token    API token (Bearer)
   * @param {number} [options.cacheMs]  cache lifetime in ms (default 5 min)
   * @param {number} [options.pageSize] page size for paged endpoints
   * @param {Function} [options.fetch]  fetch implementation (for tests)
   * @param {Function} [options.now]    clock in ms (for tests)
   */
  constructor({ baseUrl, token, cacheMs = DEFAULT_CACHE_MS, pageSize = DEFAULT_PAGE_SIZE, fetch, now } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl)
    this.#token = token || ''
    this.cacheMs = cacheMs
    this.pageSize = pageSize
    this.#fetch = fetch || globalThis.fetch.bind(globalThis)
    this.now = now || Date.now
  }

  get configured() {
    return Boolean(this.baseUrl && this.#token)
  }

  /** Never expose the token when the client gets serialized or inspected. */
  toJSON() {
    return { baseUrl: this.baseUrl, configured: this.configured }
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return `KimaiClient { baseUrl: '${this.baseUrl}', configured: ${this.configured} }`
  }

  clearCache() {
    this.#cache.clear()
  }

  /**
   * Performs a cached GET request against /api/<path>.
   * @returns {Promise<{ data: any, headers: Headers }>}
   */
  async #get(path, params = {}, { fresh = false } = {}) {
    if (!this.configured) {
      throw new KimaiError('Kimai ist nicht konfiguriert (KIMAI_URL / KIMAI_TOKEN fehlen)', { path })
    }
    const url = new URL(`${this.baseUrl}/api/${path.replace(/^\/+/, '')}`)
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
    }
    const key = url.toString()
    const now = this.now()
    const hit = this.#cache.get(key)
    if (!fresh && hit && hit.expires > now) return hit.promise

    const promise = this.#request(url, path)
    this.#cache.set(key, { expires: now + this.cacheMs, promise })
    promise.catch(() => this.#cache.delete(key)) // never cache failures
    return promise
  }

  async #request(url, path) {
    let response
    try {
      response = await this.#fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.#token}`
        }
      })
    } catch (err) {
      // Network errors may carry the URL but never the token (it's only in a header).
      throw new KimaiError(`Kimai nicht erreichbar: GET /api/${path} (${err?.cause?.code || err?.message || 'Netzwerkfehler'})`, { path })
    }
    if (!response.ok) {
      const page = url.searchParams.get('page')
      const detail = await this.#errorDetail(response)
      throw new KimaiError(
        `Kimai-Anfrage fehlgeschlagen: GET /api/${path}${page ? ` (Seite ${page})` : ''} → HTTP ${response.status}` +
          (detail ? `: ${detail}` : ''),
        { status: response.status, path }
      )
    }
    let data
    try {
      data = await response.json()
    } catch {
      throw new KimaiError(`Kimai lieferte keine gültige JSON-Antwort: GET /api/${path}`, { status: response.status, path })
    }
    return { data, headers: response.headers }
  }

  /** Short, token-free error text from a Kimai error response (JSON "message" or plain text). */
  async #errorDetail(response) {
    let text = ''
    try {
      text = await response.text()
    } catch {
      return ''
    }
    try {
      const json = JSON.parse(text)
      text = json?.message ?? json?.error?.message ?? ''
    } catch {
      text = /<html/i.test(text) ? '' : text // skip HTML error pages
    }
    text = String(text).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (this.#token) text = text.split(this.#token).join('***')
    return text
  }

  /** Fetches all pages of a paged collection endpoint. */
  async #getAllPages(path, params = {}) {
    const size = this.pageSize
    const all = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      let response
      try {
        response = await this.#get(path, { ...params, page, size })
      } catch (err) {
        // Kimai answers 404 for a page beyond the last one, e.g. when the paging
        // headers got stripped by a proxy and the previous page was exactly full.
        if (page > 1 && err instanceof KimaiError && err.status === 404) break
        throw err
      }
      const { data, headers } = response
      if (!Array.isArray(data)) throw new KimaiError(`Unerwartete Antwort von Kimai: GET /api/${path}`, { path })
      all.push(...data)
      const totalPages = Number(headers?.get?.('X-Total-Pages'))
      if (Number.isFinite(totalPages) && totalPages > 0) {
        if (page >= totalPages) break
      } else if (data.length < size) {
        break
      }
    }
    return all
  }

  /**
   * Raw timesheets of the token user between two local dates (inclusive).
   * @param {{ from: string, to: string }} range  dates as YYYY-MM-DD
   */
  async timesheets({ from, to }) {
    return this.#getAllPages('timesheets', {
      begin: toKimaiDateTime(from, '00:00:00'),
      end: toKimaiDateTime(to, '23:59:59'),
      orderBy: 'begin',
      order: 'ASC'
    })
  }

  /** All projects, including hidden ones (visible=3). */
  async projects() {
    const { data } = await this.#get('projects', { visible: 3 })
    return Array.isArray(data) ? data : []
  }

  /** All activities, including hidden ones (visible=3). */
  async activities() {
    const { data } = await this.#get('activities', { visible: 3 })
    return Array.isArray(data) ? data : []
  }

  /** Normalizes a raw Kimai timesheet (collection or single format). */
  static normalize(t, projectNames = new Map(), activityNames = new Map()) {
    const idOf = ref => (ref && typeof ref === 'object' ? ref.id : ref)
    const nameOf = (ref, names) => (ref && typeof ref === 'object' ? ref.name ?? names.get(ref.id) ?? '' : names.get(ref) ?? '')
    return {
      id: t.id,
      date: String(t.begin).slice(0, 10), // Kimai returns begin in the user's local timezone
      begin: t.begin,
      end: t.end,
      duration: Number(t.duration) || 0,
      projectId: idOf(t.project),
      activityId: idOf(t.activity),
      project: nameOf(t.project, projectNames),
      activity: nameOf(t.activity, activityNames),
      description: t.description ?? '',
      tags: (t.tags || []).map(tag => (typeof tag === 'object' ? tag.name : tag)).filter(Boolean)
    }
  }

  /**
   * Timesheets with id, tags and description (for the vacation sync).
   * Running entries (no end yet) are skipped.
   */
  async detailedEntries({ from, to }) {
    const [sheets, projects, activities] = await Promise.all([
      this.timesheets({ from, to }),
      this.projects(),
      this.activities()
    ])
    const projectNames = new Map(projects.map(p => [p.id, p.name]))
    const activityNames = new Map(activities.map(a => [a.id, a.name]))
    return sheets
      .filter(t => t.end)
      .map(t => KimaiClient.normalize(t, projectNames, activityNames))
      .filter(e => e.date >= from && e.date <= to)
  }

  /** A single timesheet, always fetched fresh (no cache). Returns null if it doesn't exist. */
  async timesheet(id) {
    try {
      const [{ data }, projects, activities] = await Promise.all([
        this.#get(`timesheets/${encodeURIComponent(id)}`, {}, { fresh: true }),
        this.projects(),
        this.activities()
      ])
      return KimaiClient.normalize(data, new Map(projects.map(p => [p.id, p.name])), new Map(activities.map(a => [a.id, a.name])))
    } catch (err) {
      if (err instanceof KimaiError && err.status === 404) return null
      throw err
    }
  }

  /** IDs of a project and an activity by name (activity of that project or a global one). */
  async projectAndActivity(projectName, activityName) {
    const [projects, activities] = await Promise.all([this.projects(), this.activities()])
    const project = projects.find(p => p.name === projectName)
    if (!project) throw new KimaiError(`Projekt „${projectName}“ nicht in Kimai gefunden`)
    const candidates = activities.filter(a => a.name === activityName)
    const activity = candidates.find(a => (a.project?.id ?? a.project) === project.id) ?? candidates.find(a => a.project == null)
    if (!activity) throw new KimaiError(`Tätigkeit „${activityName}“ für Projekt „${projectName}“ nicht in Kimai gefunden`)
    return { projectId: project.id, activityId: activity.id }
  }

  /**
   * Timesheet entries reduced to what the calculation needs.
   * Running entries (no end yet) are skipped.
   * @returns {Promise<Array<{ date: string, duration: number, project: string, activity: string }>>}
   */
  async entries({ from, to }) {
    const [sheets, projects, activities] = await Promise.all([
      this.timesheets({ from, to }),
      this.projects(),
      this.activities()
    ])
    const projectNames = new Map(projects.map(p => [p.id, p.name]))
    const activityNames = new Map(activities.map(a => [a.id, a.name]))
    const nameOf = (ref, names) => {
      if (ref && typeof ref === 'object') return ref.name ?? names.get(ref.id) ?? ''
      return names.get(ref) ?? ''
    }
    return sheets
      .filter(t => t.end) // skip running timers
      .map(t => ({
        date: String(t.begin).slice(0, 10), // Kimai returns begin in the user's local timezone
        duration: Number(t.duration) || 0,
        project: nameOf(t.project, projectNames),
        activity: nameOf(t.activity, activityNames)
      }))
      .filter(e => e.date >= from && e.date <= to)
  }
}

/** Creates a client from environment variables and the planner configuration. */
export function createKimaiClient(env = process.env, config = {}) {
  return new KimaiClient({
    baseUrl: env.KIMAI_URL,
    token: env.KIMAI_TOKEN,
    cacheMs: (config.cacheSeconds ?? DEFAULT_CACHE_MS / 1000) * 1000,
    pageSize: config.pageSize ?? DEFAULT_PAGE_SIZE
  })
}
