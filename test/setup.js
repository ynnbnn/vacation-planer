// Loaded via --import before any test: run CAP with the "test" profile (in-memory SQLite)
// and make sure no real Kimai is ever contacted.
process.env.CDS_ENV = 'test'
delete process.env.KIMAI_URL
delete process.env.KIMAI_TOKEN
