// In-memory fake of the Kimai REST API (timesheets, projects, activities) for tests.
import http from 'node:http'

export const TOKEN = 'fake-kimai-token-123'

export async function startFakeKimai() {
  const projects = [{ id: 1, name: 'Abwesenheit' }, { id: 2, name: 'Kundenprojekt' }]
  const activities = [
    { id: 10, name: 'Ferien', project: 1 },
    { id: 11, name: 'Krankheit', project: 1 },
    { id: 20, name: 'Entwicklung', project: null }
  ]
  const timesheets = new Map()
  const log = []
  let nextId = 1000

  const toDuration = (begin, end) => (Date.parse(end + 'Z') - Date.parse(begin + 'Z')) / 1000

  /** Adds an entry directly (simulates entries created by hand in Kimai). */
  function seed({ date, project = 1, activity = 10, tags = [], description = 'von Hand', begin = '08:00:00', end = '12:48:00' }) {
    const id = nextId++
    const b = `${date}T${begin}`
    const e = `${date}T${end}`
    timesheets.set(id, { id, begin: b, end: e, duration: toDuration(b, e), project, activity, description, tags })
    return id
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    let body = ''
    for await (const chunk of req) body += chunk
    log.push({ method: req.method, path: url.pathname, body: body ? JSON.parse(body) : undefined })
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(data === undefined ? '' : JSON.stringify(data))
    }
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: 'Unauthorized' })

    const m = url.pathname.match(/^\/api\/timesheets\/(\d+)$/)
    if (url.pathname === '/api/projects' && req.method === 'GET') return send(200, projects)
    if (url.pathname === '/api/activities' && req.method === 'GET') return send(200, activities)
    if (url.pathname === '/api/timesheets' && req.method === 'GET') {
      const begin = url.searchParams.get('begin') ?? '0000'
      const end = url.searchParams.get('end') ?? '9999'
      const all = [...timesheets.values()].filter(t => t.begin >= begin && t.begin <= end).sort((a, b) => (a.begin < b.begin ? -1 : 1))
      const size = Number(url.searchParams.get('size') ?? 50)
      const page = Number(url.searchParams.get('page') ?? 1)
      return send(200, all.slice((page - 1) * size, page * size), { 'X-Total-Pages': String(Math.max(1, Math.ceil(all.length / size))) })
    }
    if (url.pathname === '/api/timesheets' && req.method === 'POST') {
      const data = JSON.parse(body)
      const id = nextId++
      const tags = String(data.tags ?? '').split(',').map(t => t.trim()).filter(Boolean)
      const t = { id, begin: data.begin, end: data.end, duration: toDuration(data.begin, data.end), project: data.project, activity: data.activity, description: data.description, tags }
      timesheets.set(id, t)
      return send(200, t)
    }
    if (m) {
      const id = Number(m[1])
      const t = timesheets.get(id)
      if (!t) return send(404, { code: 404, message: 'Not found' })
      if (req.method === 'GET') return send(200, t)
      if (req.method === 'PATCH') {
        Object.assign(t, JSON.parse(body))
        return send(200, t)
      }
      if (req.method === 'DELETE') {
        timesheets.delete(id)
        return send(204)
      }
    }
    return send(405, { message: 'not supported' })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  return {
    url,
    timesheets,
    log,
    seed,
    writes: () => log.filter(l => l.method !== 'GET'),
    close: () => new Promise(resolve => server.close(resolve))
  }
}
