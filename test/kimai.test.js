import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { KimaiClient, KimaiError, normalizeBaseUrl } from '../srv/lib/kimai.js'

const TOKEN = 'secret-token-1234567890'

/** Builds a fake fetch that serves canned responses and records every call. */
function fakeFetch(routes) {
  const calls = []
  const fetch = async (url, init) => {
    const u = new URL(url)
    calls.push({ url: u, init })
    const route = routes[u.pathname]
    if (!route) return new Response('not found', { status: 404 })
    const result = typeof route === 'function' ? route(u) : route
    const { status = 200, body = [], headers = {} } = result
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
  }
  fetch.calls = calls
  return fetch
}

const projects = [
  { id: 1, name: 'Kundenprojekt' },
  { id: 2, name: 'Abwesenheit' },
  { id: 3, name: 'Saldo-Übertrag' }
]
const activities = [
  { id: 10, name: 'Entwicklung' },
  { id: 20, name: 'Ferien' },
  { id: 30, name: 'Übertrag' }
]

function sheet(id, begin, duration, project, activity, end = 'x') {
  return { id, begin, end, duration, project, activity, description: 'privat', user: 7 }
}

describe('normalizeBaseUrl', () => {
  it('strips trailing slashes and /api', () => {
    assert.equal(normalizeBaseUrl('https://k.example.com/'), 'https://k.example.com')
    assert.equal(normalizeBaseUrl('https://k.example.com/api/'), 'https://k.example.com')
    assert.equal(normalizeBaseUrl(''), '')
  })
})

describe('KimaiClient', () => {
  let fetch, client, now

  beforeEach(() => {
    now = 1_000_000
    // 5 timesheets, page size 2 → 3 pages
    const all = [
      sheet(1, '2026-10-01T08:00:00+0200', 17280, 1, 10),
      sheet(2, '2026-10-01T13:00:00+0200', 3600, 1, 10),
      sheet(3, '2026-10-02T00:00:00+0200', 17280, 2, 20),
      sheet(4, '2026-10-01T00:00:00+0200', 100000, 3, 30),
      sheet(5, '2026-10-05T08:00:00+0200', 0, 1, 10, null) // running
    ]
    fetch = fakeFetch({
      '/api/timesheets': u => {
        const page = Number(u.searchParams.get('page'))
        const size = Number(u.searchParams.get('size'))
        return {
          body: all.slice((page - 1) * size, page * size),
          headers: { 'X-Total-Pages': String(Math.ceil(all.length / size)) }
        }
      },
      '/api/projects': { body: projects },
      '/api/activities': { body: activities }
    })
    client = new KimaiClient({ baseUrl: 'https://kimai.test/api/', token: TOKEN, pageSize: 2, fetch, now: () => now })
  })

  it('sends the bearer token and only uses GET', async () => {
    await client.entries({ from: '2026-10-01', to: '2026-10-31' })
    assert.ok(fetch.calls.length > 0)
    for (const { init } of fetch.calls) {
      assert.equal(init.method, 'GET')
      assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`)
    }
  })

  it('offers no write methods', () => {
    const proto = Object.getOwnPropertyNames(KimaiClient.prototype)
    for (const name of proto) assert.doesNotMatch(name, /^(post|put|patch|delete|create|update|save|write)/i)
  })

  it('follows paging via X-Total-Pages', async () => {
    const sheets = await client.timesheets({ from: '2026-10-01', to: '2026-10-31' })
    assert.equal(sheets.length, 5)
    const pages = fetch.calls.filter(c => c.url.pathname === '/api/timesheets').map(c => c.url.searchParams.get('page'))
    assert.deepEqual(pages, ['1', '2', '3'])
  })

  it('passes the date range as begin/end', async () => {
    await client.timesheets({ from: '2026-10-01', to: '2026-10-31' })
    const { url } = fetch.calls[0]
    assert.equal(url.searchParams.get('begin'), '2026-10-01T00:00:00')
    assert.equal(url.searchParams.get('end'), '2026-10-31T23:59:59')
  })

  it('stops paging on a short page when no header is present', async () => {
    const f = fakeFetch({ '/api/timesheets': { body: [sheet(1, '2026-10-01T08:00:00', 60, 1, 10)] } })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, pageSize: 2, fetch: f })
    assert.equal((await c.timesheets({ from: '2026-10-01', to: '2026-10-31' })).length, 1)
    assert.equal(f.calls.length, 1)
  })

  it('treats a 404 on a later page as the end of the data (paging headers stripped)', async () => {
    const full = [sheet(1, '2026-10-01T08:00:00', 60, 1, 10), sheet(2, '2026-10-02T08:00:00', 60, 1, 10)]
    const f = fakeFetch({
      '/api/timesheets': u => (u.searchParams.get('page') === '1' ? { body: full } : { status: 404, body: { code: 404, message: 'Not Found' } })
    })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, pageSize: 2, fetch: f })
    assert.equal((await c.timesheets({ from: '2026-10-01', to: '2026-10-31' })).length, 2)
    assert.equal(f.calls.length, 2)
  })

  it('still fails on a 404 for the first page, with page number and Kimai message', async () => {
    const f = fakeFetch({ '/api/timesheets': { status: 404, body: { code: 404, message: `Not Found ${TOKEN}` } } })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, fetch: f })
    const err = await c.timesheets({ from: '2026-10-01', to: '2026-10-31' }).catch(e => e)
    assert.equal(err.status, 404)
    assert.match(err.message, /GET \/api\/timesheets \(Seite 1\) → HTTP 404: Not Found \*\*\*/)
    assert.doesNotMatch(err.message, new RegExp(TOKEN))
  })

  it('normalizes entries with project and activity names, skipping running timers', async () => {
    const entries = await client.entries({ from: '2026-10-01', to: '2026-10-31' })
    assert.deepEqual(entries, [
      { date: '2026-10-01', duration: 17280, project: 'Kundenprojekt', activity: 'Entwicklung' },
      { date: '2026-10-01', duration: 3600, project: 'Kundenprojekt', activity: 'Entwicklung' },
      { date: '2026-10-02', duration: 17280, project: 'Abwesenheit', activity: 'Ferien' },
      { date: '2026-10-01', duration: 100000, project: 'Saldo-Übertrag', activity: 'Übertrag' }
    ])
    for (const e of entries) assert.equal(Object.keys(e).includes('description'), false)
  })

  it('accepts expanded project/activity objects (full=true format)', async () => {
    const f = fakeFetch({
      '/api/timesheets': { body: [sheet(1, '2026-10-01T08:00:00', 60, { id: 9, name: 'X' }, { id: 8, name: 'Y' })] },
      '/api/projects': { body: [] },
      '/api/activities': { body: [] }
    })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, fetch: f })
    const [e] = await c.entries({ from: '2026-10-01', to: '2026-10-01' })
    assert.equal(e.project, 'X')
    assert.equal(e.activity, 'Y')
  })

  it('caches responses for the configured lifetime', async () => {
    await client.projects()
    await client.projects()
    assert.equal(fetch.calls.length, 1)
    now += 4 * 60 * 1000 // still within 5 minutes
    await client.projects()
    assert.equal(fetch.calls.length, 1)
    now += 2 * 60 * 1000 // expired
    await client.projects()
    assert.equal(fetch.calls.length, 2)
  })

  it('does not cache failures', async () => {
    let fail = true
    const f = fakeFetch({ '/api/projects': () => (fail ? { status: 500 } : { body: projects }) })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, fetch: f })
    await assert.rejects(c.projects(), KimaiError)
    fail = false
    assert.equal((await c.projects()).length, 3)
  })

  it('never leaks the token in errors', async () => {
    const f = fakeFetch({ '/api/projects': { status: 401 } })
    const c = new KimaiClient({ baseUrl: 'https://kimai.test', token: TOKEN, fetch: f })
    const err = await c.projects().catch(e => e)
    assert.ok(err instanceof KimaiError)
    assert.equal(err.status, 401)
    assert.match(err.message, /HTTP 401/)
    assert.doesNotMatch(err.message + err.stack + JSON.stringify(err), new RegExp(TOKEN))

    const offline = new KimaiClient({
      baseUrl: 'https://kimai.test',
      token: TOKEN,
      fetch: async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }) }
    })
    const err2 = await offline.projects().catch(e => e)
    assert.match(err2.message, /ECONNREFUSED/)
    assert.doesNotMatch(err2.message, new RegExp(TOKEN))
  })

  it('never exposes the token via serialization or inspection', () => {
    assert.doesNotMatch(JSON.stringify(client), new RegExp(TOKEN))
    assert.doesNotMatch(inspect(client, { showHidden: true, depth: 5 }), new RegExp(TOKEN))
    assert.doesNotMatch(Object.values(client).join(' '), new RegExp(TOKEN))
  })

  it('refuses to call Kimai when not configured', async () => {
    const f = fakeFetch({})
    const c = new KimaiClient({ baseUrl: '', token: '', fetch: f })
    assert.equal(c.configured, false)
    await assert.rejects(c.projects(), /nicht konfiguriert/)
    assert.equal(f.calls.length, 0)
  })
})
