import cds from '@sap/cds'

const LOG = cds.log('planner')

/**
 * Creates or upgrades the persistent SQLite database on startup.
 * With schema_evolution 'auto' existing data is preserved: only deltas are applied
 * and initial CSV data is upserted.
 */
cds.on('served', async () => {
  const db = cds.db
  const url = db?.options?.credentials?.url
  if (db?.kind !== 'sqlite' || !url || url === ':memory:') return
  await cds.deploy('*').to(db, { schema_evolution: 'auto' })
  LOG.info(`Datenbank bereit: ${url}`)
})

export default cds.server
