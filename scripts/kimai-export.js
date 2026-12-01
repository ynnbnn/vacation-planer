#!/usr/bin/env node
/* eslint-disable no-console -- CLI script */
/**
 * Exports Kimai timesheets as an anonymized test fixture.
 * Only date, duration (seconds), project name and activity name are written —
 * no descriptions, customers, users or tags.
 *
 * Usage:  npm run kimai:export -- [from] [to] [outFile]
 * Default: 2026-01-01 .. today → kimai-export.json (git-ignored: contains real time records)
 *
 * Reads KIMAI_URL and KIMAI_TOKEN from the environment or from .env.
 * Read-only: issues GET requests only.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { KimaiClient } from '../srv/lib/kimai.js'

if (existsSync('.env')) process.loadEnvFile('.env')

const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' })
const [from = '2026-01-01', to = today, out = 'kimai-export.json'] = process.argv.slice(2)

const client = new KimaiClient({ baseUrl: process.env.KIMAI_URL, token: process.env.KIMAI_TOKEN })
if (!client.configured) {
  console.error('KIMAI_URL und KIMAI_TOKEN müssen gesetzt sein (z. B. in .env).')
  process.exit(1)
}

try {
  const entries = await client.entries({ from, to })
  const file = resolve(out)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ from, to, exportedAt: new Date().toISOString(), entries }, null, 2) + '\n')
  console.log(`${entries.length} Einträge (${from} bis ${to}) nach ${out} geschrieben.`)
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
