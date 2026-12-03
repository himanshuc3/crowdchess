#!/usr/bin/env sh
# Nightly database backup: a compressed pg_dump in ~/crowdchess-backups, keeping the last 14.
# Schedule it with cron (see docs/DEPLOY.md):
#   15 3 * * * /home/ubuntu/crowdchess/infra/deploy/backup.sh >> /home/ubuntu/crowdchess-backups/backup.log 2>&1
# Restore: gunzip -c <file> | ./infra/deploy/prod.sh exec -T postgres psql -U crowdchess -d crowdchess
set -eu
dir="${BACKUP_DIR:-$HOME/crowdchess-backups}"
keep="${BACKUP_KEEP:-14}"
mkdir -p "$dir"
file="$dir/crowdchess-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
"$(dirname "$0")/prod.sh" exec -T postgres pg_dump -U crowdchess -d crowdchess --clean --if-exists | gzip > "$file.tmp"
mv "$file.tmp" "$file"
echo "$(date -u +%FT%TZ) wrote $file ($(du -h "$file" | cut -f1))"
# Keep the newest $keep backups.
ls -1t "$dir"/crowdchess-*.sql.gz | tail -n +"$((keep + 1))" | xargs -r rm --
