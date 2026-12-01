import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const root = new URL('..', import.meta.url)

describe('repository hygiene', () => {
  it('.env.example contains no real token', () => {
    const text = readFileSync(new URL('.env.example', root), 'utf8')
    const token = text.match(/^[ \t]*KIMAI_TOKEN[ \t]*=[ \t]*(.*)$/m)?.[1]?.trim() ?? ''
    assert.equal(token, '', 'KIMAI_TOKEN in .env.example muss leer bleiben – echte Werte gehören in .env')
  })

  it('test fixtures contain only date, duration, project and activity', () => {
    const fixture = JSON.parse(readFileSync(new URL('test/fixtures/kimai-2026.json', root), 'utf8'))
    assert.match(fixture.note, /Synthetic/, 'fixtures must stay synthetic – never commit real time records')
    for (const e of fixture.entries) assert.deepEqual(Object.keys(e).sort(), ['activity', 'date', 'duration', 'project'])
  })

  it('production profile: persistent SQLite in the volume, no app login (proxy handles auth)', () => {
    const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
    const prod = pkg.cds.requires['[production]']
    assert.equal(prod.db.credentials.url, '/app/data/planner.sqlite')
    assert.equal(prod.db.schema_evolution, 'auto') // never drop data on start
    assert.equal(prod.auth.kind, 'dummy')
    assert.ok(pkg.dependencies['@cap-js/sqlite'], 'sqlite driver must be a runtime dependency')
  })

  it('docker image never contains secrets or local data', () => {
    const ignore = readFileSync(new URL('.dockerignore', root), 'utf8').split('\n').map(l => l.trim())
    for (const entry of ['.env', '.env.*', 'db/*.sqlite', 'test', 'node_modules']) assert.ok(ignore.includes(entry), entry)
    const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8')
    assert.match(dockerfile, /^USER node$/m)
    assert.doesNotMatch(dockerfile, /KIMAI_TOKEN/)
  })
})
