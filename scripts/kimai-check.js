#!/usr/bin/env node
/* eslint-disable no-console -- CLI script */
/**
 * Diagnoses the Kimai connection: tries common URL variants and reports
 * which one answers like the Kimai API. Read-only (GET), never prints the token.
 *
 * Usage:  npm run kimai:check [-- <base-url>]
 */
import { existsSync } from 'node:fs'
import { normalizeBaseUrl } from '../srv/lib/kimai.js'

if (existsSync('.env')) process.loadEnvFile('.env')

const token = process.env.KIMAI_TOKEN || ''
const configured = normalizeBaseUrl(process.argv[2] || process.env.KIMAI_URL)
if (!configured) {
  console.error('KIMAI_URL fehlt (in .env oder als Argument).')
  process.exit(1)
}
console.log(`KIMAI_URL:   ${configured}`)
console.log(`KIMAI_TOKEN: ${token ? `gesetzt (${token.length} Zeichen)` : 'FEHLT'}`)
if (/\s|^["']|["']$/.test(token)) console.log('  ⚠ Token enthält Leerzeichen oder Anführungszeichen – bitte entfernen.')
console.log()

const url = new URL(configured)
const bases = new Set([configured])
const other = url.protocol === 'http:' ? 'https:' : 'http:'
bases.add(configured.replace(url.protocol, other))
for (const b of [...bases]) bases.add(`${b}/index.php`)

const redact = s => (token ? String(s).split(token).join('***') : String(s))

async function probe(base, path, withAuth) {
  const target = `${base}/api/${path}`
  try {
    const res = await fetch(target, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'application/json', ...(withAuth && token ? { Authorization: `Bearer ${token}` } : {}) }
    })
    const type = res.headers.get('content-type') || ''
    const server = res.headers.get('server') || '-'
    const location = res.headers.get('location')
    let hint = ''
    const body = await res.text()
    if (type.includes('json')) {
      try {
        const json = JSON.parse(body)
        hint = json.version ? `Kimai ${json.version}` : json.message || (Array.isArray(json) ? `${json.length} Einträge` : '')
      } catch { /* ignore */ }
    } else {
      hint = body.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() || ''
    }
    return `${res.status}  server=${server}  type=${type.split(';')[0] || '-'}` +
      (location ? `  → ${location}` : '') + (hint ? `  „${redact(hint).slice(0, 80)}“` : '')
  } catch (err) {
    return `nicht erreichbar (${err?.cause?.code || err?.name || err?.message})`
  }
}

let found = null
for (const base of bases) {
  console.log(base)
  const plain = await probe(base, 'version', false)
  const auth = await probe(base, 'version', true)
  const projects = await probe(base, 'projects?visible=3', true)
  console.log(`  /api/version  ohne Token: ${plain}`)
  console.log(`  /api/version  mit Token:  ${auth}`)
  console.log(`  /api/projects mit Token:  ${projects}`)
  if (!found && projects.startsWith('200') && projects.includes('json')) found = base
  console.log()
}

if (found) {
  console.log(`✔ Kimai-API antwortet unter: ${found}`)
  if (found !== configured) console.log(`  → in .env setzen: KIMAI_URL=${found}`)
} else {
  console.log('✘ Keine Variante hat wie die Kimai-API geantwortet.')
  console.log('  401 = Kimai gefunden, Token falsch · 404 = an dieser Adresse kein Kimai/kein /api')
}
