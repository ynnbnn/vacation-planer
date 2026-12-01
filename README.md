# Ferien- und Überzeitplaner

Persönliche App (SAP CAP, SQLite, Fiori), die Überzeit-Saldo und Ferienguthaben
aus Kimai berechnet und zukünftige Abwesenheiten mit Prognose plant.

## Einrichten

```bash
npm install
cp .env.example .env   # KIMAI_URL und KIMAI_TOKEN eintragen
npm run watch          # http://localhost:4004
```

- Kimai wird gelesen (Antworten 5 Minuten zwischengespeichert). Geschrieben wird
  **nur** durch die Ferien-Synchronisation, und nur wenn `KIMAI_SYNC_ENABLED=true` gesetzt ist.
- Der Token bleibt auf dem Server; er wird weder geloggt noch an den Browser geliefert.
- Die Datenbank `db/planner.sqlite` wird beim Start angelegt bzw. aktualisiert
  (Schema-Evolution, bestehende Daten bleiben erhalten).
- Regeln (Stichtag, Soll pro Tag, Ferienanspruch, Feiertagsregion, Kimai-Projekt-
  und Tätigkeitsnamen) stehen in `package.json` unter `cds.planner`.

## Oberfläche

Nach `npm run watch` unter http://localhost:4004:

- **Dashboard** (Startseite `/`): Saldo heute (bis und mit gestern), Ferien
  (Anspruch / bezogen / geplant / offen) mit Verfall-Warnung, diese Woche,
  Prognose per nächster Ferienfrist 31.01. (Zieldatum wählbar) und Monatsübersicht ab
  Oktober 2026. Die Ferienkarte zeigt den Rest des Vorjahres (mit Frist) und den
  Anspruch des laufenden Jahres getrennt.
  „Aktualisieren“ lädt die Daten frisch aus Kimai (ohne Zwischenspeicher).
- **Abwesenheiten planen** (`/planning/webapp/index.html`): Ferien, Kompensation und
  freie Tage erfassen; der Zeitraum wird in einem Kalender gewählt (erster und letzter Tag). Pro Abwesenheit werden Arbeitstage und Wirkung (Ferientage bzw.
  Saldo) berechnet; Überschneidungen und Zeiträume ohne Arbeitstag werden gemeldet.
- **Freie Tage & Feiertage** (`/daysoff/webapp/index.html`): eigene freie Tage
  (z. B. Brückentage), Anpassungen der Feiertage im Kanton Zug und die Liste der
  wirksamen Feiertage.

SAP Fiori Elements, UI5 1.136 (LTS) vom SAP-CDN, Sprache Deutsch (de-CH), für PC und Handy.

## Ferien-Synchronisation nach Kimai

Abwesenheiten haben einen **Status** (*geplant* / *genehmigt*). Für Abwesenheiten der
Art *Ferien* mit Status *genehmigt* legt „Mit Kimai synchronisieren…“ (Planungs-App)
pro Arbeitstag einen Kimai-Eintrag an: Projekt „Abwesenheit“, Tätigkeit „Ferien“,
08:00–12:48, Tag `ferienplaner`, Beschreibung mit Verweis auf die Planung.

- **Vorschau mit Bestätigung**: Es wird nie automatisch geschrieben. Die Vorschau zeigt
  jede Aktion (Anlegen, Beschreibung anpassen, Löschen, Überspringen); ausgeführt wird
  nur, wenn sich seit der Vorschau nichts geändert hat.
- **Änderungen und Löschungen** einer Planung (Zeitraum, Status, Art, Notiz) werden beim
  nächsten Sync in Kimai nachgeführt; die Kimai-IDs werden in der App gespeichert.
- **Fremde Einträge sind geschützt**: Geändert oder gelöscht werden nur Einträge, deren
  ID in der App gespeichert ist **und** die in Kimai den Tag `ferienplaner` tragen (zudem
  Projekt/Tätigkeit/Datum unverändert). Das wird direkt vor jedem Schreiben frisch geprüft.
- **Übersprungen** werden Tage mit bestehendem Ferieneintrag oder bereits erfasster
  Arbeitszeit, ausserdem Wochenenden, Feiertage und eigene freie Tage.
- Einschalten: in der `.env` `KIMAI_SYNC_ENABLED=true`. Der Kimai-Token braucht dann die
  Rechte, eigene Zeiteinträge anzulegen, zu bearbeiten und zu löschen (und Tags zu
  verwenden bzw. anzulegen). Optional `PLANNER_URL=https://planer.example.ch` für einen
  Link in der Beschreibung.

## Berechnungen (OData-Funktionen)

Unter `/odata/v4/planner/…`, z. B. `balance(date=null)`:

| Funktion | Ergebnis |
|---|---|
| `balance(date)` | Saldo ab Stichtag bis und mit `date` (Standard: gestern) |
| `monthlyOverview(until)` | Soll / Ist / Differenz / Saldo kumuliert pro Monat ab Oktober 2026 |
| `week(date)` | Woche Mo–So mit Tageswerten; Summen bis und mit `date` (Standard: heute) |
| `vacation(year, asOf)` | Ferien: Rest Vorjahr (gültig bis 31.01.), Anspruch / bezogen / geplant / offen, Verfall-Warnung |
| `forecast(targetDate)` | Prognose: Saldo am Zieldatum (Standard: nächste Frist 31.01.) und verfallende Ferientage |
| `dashboard(targetDate, refresh)` | Alle Dashboard-Daten in einem Aufruf |
| `holidays(year)` | Wirksame Feiertage (inkl. eigener Anpassungen) |
| `syncPreview()` | Vorschau der Ferien-Synchronisation (schreibt nichts) |
| `syncExecute(planToken)` (Action) | Führt die Synchronisation gemäss Vorschau aus |
| `kimaiStatus()` | Verbindungstest |

Regeln: Soll 4:48 pro Wochentag, kein Soll an Wochenenden, Feiertagen (Kanton Zug)
und eigenen freien Tagen. Ist = alle Kimai-Einträge ab Stichtag (inkl. Saldo-Übertrag
und Abwesenheiten). Ferien: 4:48 = 1 Tag; geplante Tage zählen ab heute und nur,
solange sie noch nicht in Kimai erfasst sind. Anspruch 25 Tage pro Jahr; Restferien
bleiben bis **31.01. des Folgejahres** gültig. Ferientage im Januar werden zuerst vom
Rest des Vorjahres abgezogen, ein danach verbleibender Rest verfällt am 1.2. Wer mehr
bezieht als verfügbar, dem wird die Differenz vom Anspruch des Folgejahres abgezogen
(Einstellungen `vacationCarryOverUntil`, `vacationStartYear`, `vacationOpeningBalance`). Prognose: normale Arbeitstage erfüllen
genau das Soll, Kompensation kostet 4:48 pro Tag, Ferien und Frei sind Saldo-neutral.

## Tests

```bash
npm test
```

## Kimai-Daten exportieren (lokal)

```bash
npm run kimai:export -- 2026-01-01 2026-11-06
```

Schreibt nur Datum, Dauer, Projekt und Tätigkeit nach `kimai-export.json` (von Git
ignoriert, da echte Zeitdaten). Die Tests verwenden ausschliesslich die synthetischen
Daten in `test/fixtures/kimai-2026.json`.

## Verbindung zu Kimai prüfen

```bash
npm run kimai:check
```

Probiert gängige URL-Varianten (http/https, mit/ohne `index.php`) und zeigt,
unter welcher Adresse die Kimai-API antwortet. Der Token wird nie ausgegeben.

## Betrieb auf dem eigenen Server (Proxmox-LXC, Docker, Nginx Proxy Manager)

### 1. LXC vorbereiten

- Debian-13-LXC anlegen (unprivilegiert genügt), unter *Optionen → Features*
  **Nesting** und **keyctl** aktivieren (nötig für Docker). 1 vCPU, 512 MB RAM und
  4 GB Disk reichen.
- Im LXC Docker installieren:

```bash
apt update && apt install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sh
```

### 2. App installieren

```bash
git clone https://github.com/<github-user>/<repo>.git /opt/ferien-ueberzeitplaner
cd /opt/ferien-ueberzeitplaner
cp .env.example .env
nano .env        # KIMAI_URL=http://<kimai-host> und KIMAI_TOKEN=… eintragen
chmod 600 .env
docker compose up -d --build
```

Prüfen: `docker compose ps` zeigt `healthy`, `curl http://localhost:4004/health`
liefert `{"status":"UP"}`. Die Datenbank liegt im Docker-Volume `planner-data`
und bleibt bei Updates erhalten.

### 3. Nginx Proxy Manager

1. **Access List** anlegen (*Access Lists → Add*): Name z. B. „Planer“, unter
   *Authorization* Benutzer und Passwort setzen. Die App selbst hat keine
   Anmeldung – diese Zugriffsliste ist der Schutz.
2. **Proxy Host** anlegen: Domain z. B. `planer.example.ch`, Scheme `http`,
   Forward Hostname = IP des LXC, Port `4004`, *Block Common Exploits* an,
   *Access List* = „Planer“. Tab *SSL*: Let's-Encrypt-Zertifikat, *Force SSL* an.
3. Empfohlen: Port 4004 des LXC nur für den Nginx Proxy Manager freigeben
   (Proxmox-Firewall am LXC: eingehend TCP 4004 nur von der NPM-IP), damit niemand
   im LAN die Anmeldung über `http://<LXC-IP>:4004` umgehen kann.

Auf dem Handy die Seite öffnen und über *Zum Startbildschirm hinzufügen* wie eine
App ablegen.

### 4. Update, Logs, Backup

```bash
cd /opt/ferien-ueberzeitplaner && git pull && docker compose up -d --build
```

```bash
docker compose logs -f
```

- Ein Proxmox-Backup des LXC sichert die Datenbank (Docker-Volume) mit.
- Einzelne Sicherung der Datenbankdatei:

```bash
docker compose cp planner:/app/data/planner.sqlite ./planner-backup.sqlite
```
