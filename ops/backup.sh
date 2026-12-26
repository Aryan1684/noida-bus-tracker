#!/bin/bash
# The scheduler supplies libpq service names and a separate encrypted restic repository.
set -euo pipefail
umask 077
: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}" "${PGSERVICEFILE:?}" "${PGPASSFILE:?}"
: "${BACKUP_TMPDIR:?Use a private encrypted local filesystem}"
export PGCONNECT_TIMEOUT=10 PGSSLMODE=verify-full
exec 9>"$BACKUP_TMPDIR/nbt-backup.lock"
flock -n 9 || exit 1
work=$(mktemp -d "$BACKUP_TMPDIR/noida.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
cd "$work"
for name in tracker_ml tracker_analytics; do
    PGSERVICE="$name" pg_dump --no-password --format=custom --lock-wait-timeout=15s --file="$name.dump"
    pg_restore --list "$name.dump" >"$name.list"
done
grep -q 'TABLE DATA public bus_positions ' tracker_ml.list
grep -q 'TABLE DATA public forecast_model_artifacts ' tracker_ml.list
grep -q 'TABLE DATA public analytics_events ' tracker_analytics.list
restic backup --tag noida-tracker tracker_ml.dump tracker_analytics.dump
