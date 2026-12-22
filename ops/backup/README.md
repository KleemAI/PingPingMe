# PingPingMe database backups

The timer runs daily at 21:00 UTC (02:30 IST) and catches up after a missed run on startup. It runs a separate read-only job. It does not restart the API or modify Neon.

The unit reads the same root-owned API environment file as PingPingMe. Only the direct Neon connection parameters reach the PostgreSQL tools. The script takes an exported snapshot, counts rows on that snapshot and uses PostgreSQL 18 pg_dump in custom format. This covers the connected database, not cluster roles, external storage, the seller review key or other server secrets. Keep the original seller document key protected separately to recover pending encrypted documents.

Each encrypted CMS envelope has two recipients. The owner keeps a long-term recovery key off the server. The job creates a one-time verification key on a private memory filesystem, decrypts the new archive, checks the result against the input and discards that key. No recovery private key belongs in git or in the backup directory. Replacement of the public certificate requires retaining its predecessor's private key for prior archives.

## Operations on Ubuntu

- The only required packages for the backup are Python 3.11+, PostgreSQL 18 client tools, OpenSSL 3, systemd and GNU tar.
- The root-only paths are `/usr/local/sbin/pingpingme-backup`, `/etc/pingpingme-backup/recipient.pem` and `/var/backups/pingpingme/daily`. Units are in `/etc/systemd/system`.
- Run `systemctl start pingpingme-backup.service` to take a fresh snapshot. Check `systemctl show pingpingme-backup.service -p Result`, `journalctl -u pingpingme-backup.service -n 10` and `systemctl list-timers pingpingme-backup.timer`. Successful oneshot jobs return to inactive.
- Only this job's named snapshots older than 30 days are eligible for pruning after a successful run. The seven newest are kept regardless of age. This policy does not manage manual or off-host copies.
- Monitor the last successful timestamp and backup size. Increase memory and temporary storage limits before compressed dumps approach 200 MiB. The full dump, tar, decryption check and OpenSSL buffers require multiple times the compressed size. The timer is not an alerting service.
- Run `sudo bash restore-drill` from this directory on Ubuntu to take another snapshot and test recovery of its verified contents. This also needs a PostgreSQL 18 server installation and the postgres OS account. The separate cluster uses only a local Unix socket, an isolated network namespace and temporary memory filesystems. It creates no Neon databases. The drill compares every application table's row count with the original exported snapshot.

## Recover an existing archive

Use an isolated trusted recovery machine with OpenSSL 3 and PostgreSQL 18. Use a private working directory on a protected volume. Keep the private key outside the directory containing encrypted archives. Check the SHA256 value against the original record before decryption. Stop at any error. Decrypt into a file, never a pipeline into a live database.

```bash
set -euo pipefail
umask 077
# Set ARCHIVE, CERT and KEY to absolute paths on the trusted recovery machine.
openssl cms -decrypt -binary -inform DER -in "$ARCHIVE" -recip "$CERT" -inkey "$KEY" -out snapshot.tar
tar -xf snapshot.tar database.dump counts.json SHA256SUMS
sha256sum -c SHA256SUMS
pg_restore --list database.dump > inventory.txt
```

After inspecting the inventory, restore only to a fresh empty database using a role with no superuser privileges. The example assumes a separate, isolated PostgreSQL instance on a private Unix socket. Never use the live database URL. Set DRILL_SOCKET and DRILL_PORT to the temporary instance and use its database owner.

```bash
pg_restore -h "$DRILL_SOCKET" -p "$DRILL_PORT" -U restore_check -d drill \
  --no-owner --no-privileges --single-transaction --exit-on-error database.dump
```

Compare all application table counts with counts.json, validate application behavior in isolation and remove temporary plaintext after the drill. A production cutover is a separate operation and requires a plan for writes made since the backup. Consult the [PostgreSQL 18 dump guide](https://www.postgresql.org/docs/18/app-pgdump.html) and [restore guide](https://www.postgresql.org/docs/18/app-pgrestore.html).
