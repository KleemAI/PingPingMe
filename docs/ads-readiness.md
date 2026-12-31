# Advertising readiness checks

Run from backend using the installed dependencies, PostgreSQL tools and local media model. No live payment credentials or deployment are needed.

## Repeat the checks

Use a disposable PostgreSQL instance bound only to loopback. Supply ADS_TEST_DATABASE_URL with hostname 127.0.0.1 and an explicit port. The test role needs schema and database creation privileges. Do not use an SSH tunnel to a shared server. PG_BIN points to the installed PostgreSQL bin directory when tools are outside PATH.

```powershell
$env:ADS_TEST_DATABASE_URL='postgresql://postgres@127.0.0.1:54832/postgres'
$env:PG_BIN='C:/Program Files/PostgreSQL/18/bin'
npm run ads:ready
```

The runner compiles the backend, runs isolated advertising, media, access-control and shared tests, exercises decisions and dashboards, restores a temporary archive, compares all eight tables, and checks mobile and web types. The payment tests use fixtures. A failed command stops the run. The temporary PostgreSQL instance must be started separately.

For a larger synthetic run after compiling:

```powershell
$env:ADS_REQUESTS='1000'
$env:ADS_WORKERS='20'
node scripts/ads-load.mjs --recovery
```

The script calls the service and PostgreSQL directly. There are 100 synthetic campaigns, ten eligible for Market. This is not an HTTP capacity test. Each run uses unique disposable databases. Test users and ad impressions are synthetic. Review p95 latency and throughput on the same hardware before setting release targets.

## Operational checks

Open Ads Manager as an administrator and expand Ad service health. Refresh after viewing Market. Check that the decision count increased. The panel is absent for customers. HTTP responses are private and not cached. Account limits are 10 submissions and five checkout attempts per minute. The existing IP limiter also applies.

Counters start at process startup. Failures include aborted connections and HTTP 5xx. Requests over two seconds (15 seconds for submissions) and HTTP 429 responses also trigger server warnings. Warnings are limited to one per route per minute. These are local logs, not external notifications. Monitor payment settlement separately before going live.

## Backup and recovery

For a manual backup set PGHOST, PGPORT, PGUSER, PGDATABASE and ADS_BACKUP_DIR in a trusted shell. Use a private directory on encrypted storage outside the repository and PostgreSQL password-file authentication. Remote hosts require PGSSLMODE=verify-full. Run npm run ads:backup. Archives contain personal data and are not encrypted by pg_dump. Restrict access and arrange protected off-host retention separately.

The recovery drill uses the same command on synthetic records and restores with pg_restore --single-transaction --no-owner --no-acl into a new empty database. For incident recovery restore into a separate database, verify campaign counts, ledger totals and wallet balances against trusted records before any cutover. Never restore over the running application. This archive covers advertising tables only. Linked user, product, order and media records require the main application's backup. No live backup schedule or production cutover is configured.

## Pending release work

Verify live payment controls separately after Phase 7. Repeat capacity and recovery checks in staging, confirm monitoring and retention, and run the device acceptance tests before deployment. No release is triggered by these commands.
