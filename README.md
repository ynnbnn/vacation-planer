# Vacation & Overtime Planner

Vacation and overtime planner that calculates overtime balance and vacation entitlement (incl. the Swiss carry-over deadline of January 31), pulling working hours automatically from [Kimai](https://www.kimai.org/) via its API.

<!-- Screenshot: replace the path below with your own image, e.g. docs/dashboard.png -->
![Dashboard](docs/dashboard.png)

## Tech stack

- **SAP Cloud Application Programming Model (CAP)**, Node.js
- **OData V4** service with SAP Fiori Elements (List Report / Object Page) and a SAPUI5 dashboard
- **Kimai REST API** as the source of working hours
- SQLite for planning data, Docker for deployment, `node:test` for automated tests

## Features

- **Overtime balance**: actual hours from Kimai minus target hours per weekday, starting from a configurable cutoff date; overtime carries over into the next year.
- **Working-day calendar**: public holidays of the canton of Zug (via `date-holidays`), adjustable holiday overrides and custom days off (e.g. company bridge days).
- **Vacation entitlement**: taken, planned and open days per calendar year. The remainder of a year stays valid until January 31 of the following year; vacation days in January are deducted from the previous year's remainder first. Over-use is deducted from the next year's entitlement.
- **Expiry warnings** for vacation days that are not yet planned before their deadline.
- **Absence planning** (vacation, compensation day, day off) with date-range selection, status *planned / approved*, computed working days and effect on balance or vacation, and warnings for overlaps.
- **Forecast** of the balance and of expiring vacation days for a target date (default: the next January 31 deadline).
- **Dashboard** with current balance, vacation (previous-year remainder and current entitlement shown separately), current week, monthly overview and forecast; responsive for desktop and mobile.
- **Kimai integration**: read-only client with paging and a 5-minute cache. The API token stays on the server and is never logged or sent to the browser.
- **Optional vacation sync to Kimai** (disabled by default): creates one timesheet per approved vacation day, keeps them in sync on changes or deletion, shows a preview that must be confirmed, and only ever modifies entries it created itself (stored ID plus tag).
- **Automated tests** for target hours, holidays, balance, vacation rules, forecast, the OData service and the Kimai sync (against an in-memory fake Kimai server, using synthetic test data).

## Setup

**Requirements:** Node.js 22 or later, a Kimai instance with an API token.

```bash
npm install
cp .env.example .env
```

Set the environment variables in `.env` (see [`.env.example`](.env.example)):

| Variable | Required | Description |
|---|---|---|
| `KIMAI_URL` | yes | Base URL of the Kimai instance, e.g. `https://kimai.example.com` |
| `KIMAI_TOKEN` | yes | Kimai API token (Bearer) |
| `KIMAI_SYNC_ENABLED` | no | `true` enables writing approved vacation to Kimai; default `false` |
| `PLANNER_URL` | no | Public URL of the app, used as a link in synced Kimai entries |

Business rules (cutoff date, target hours per day, vacation days per year, carry-over deadline, holiday region, Kimai project and activity names) are configured in `package.json` under `cds.planner`.

**Start (development):**

```bash
npm run watch
```

The app runs at http://localhost:4004 (dashboard on the start page). The SQLite database is created on first start; schema changes are applied without data loss.

**Tests:**

```bash
npm test
```

**Docker:**

```bash
docker compose up -d --build
```

The container reads `.env` at runtime and stores the database in a Docker volume. The app has no built-in authentication; when exposing it, put it behind a reverse proxy with access control.

**Helper scripts:** `npm run kimai:check` tests the connection and suggests the correct `KIMAI_URL`; `npm run kimai:export` exports Kimai entries to a local, git-ignored file.

## Development approach

This project was built with AI-assisted development using Claude Code. I defined the requirements and business rules (working-time model, vacation and carry-over rules, Kimai integration, safety constraints for writing to Kimai), split the work into stages (data model and Kimai connection, calculation, planning UI, dashboard and forecast, deployment, then extensions) and reviewed and tested every stage — including against real data from my own Kimai instance — before moving on.
