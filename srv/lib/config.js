import cds from '@sap/cds'

const DEFAULTS = {
  cutoffDate: '2026-10-01',
  targetSecondsPerDay: 17280,
  vacationDaysPerYear: 25,
  vacationCarryOverUntil: '01-31', // rest of a year stays valid until this day of the following year
  vacationStartYear: 2026, // first year of the vacation ledger
  vacationOpeningBalance: 0, // rest from the year before the start year
  holidays: { country: 'CH', state: 'ZG', types: ['public', 'optional'] },
  kimai: {
    cacheSeconds: 300,
    pageSize: 250,
    projects: { carryOver: 'Saldo-Übertrag', absence: 'Abwesenheit' },
    activities: { vacation: 'Ferien' }
  }
}

/** Planner configuration from cds.env.planner (package.json / .cdsrc), merged over defaults. */
export function plannerConfig() {
  const cfg = cds.env.planner || {}
  return {
    ...DEFAULTS,
    ...cfg,
    holidays: { ...DEFAULTS.holidays, ...cfg.holidays },
    kimai: {
      ...DEFAULTS.kimai,
      ...cfg.kimai,
      projects: { ...DEFAULTS.kimai.projects, ...cfg.kimai?.projects },
      activities: { ...DEFAULTS.kimai.activities, ...cfg.kimai?.activities }
    }
  }
}
