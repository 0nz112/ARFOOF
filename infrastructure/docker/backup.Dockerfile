FROM postgres:16-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends openssl rclone ca-certificates && rm -rf /var/lib/apt/lists/*
COPY infrastructure/backups /opt/backups
# A repository uploaded from Windows loses the permission to run.
RUN chmod +x /opt/backups/*.sh
ENTRYPOINT []
# One backup soon after start, then one every night at 03:00 Baghdad time.
CMD ["bash", "-c", "sleep 60; while true; do /opt/backups/backup.sh || true; now=$(date -u +%s); next=$(date -u -d 'today 00:00' +%s); [ $next -le $now ] && next=$((next + 86400)); sleep $((next - now)); done"]
