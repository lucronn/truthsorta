#!/bin/zsh
set -eu
project_dir=${0:A:h:h}
cd "$project_dir"
if [[ ${1:-status} == install ]]; then
  unit_dir="$HOME/.config/systemd/user"
  mkdir -p "$unit_dir"
  cat > "$unit_dir/truthsorta-archive-review.service" <<EOF
[Unit]
Description=TruthSorta saved card editorial review
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$project_dir
ExecStart=/bin/zsh "$project_dir/scripts/backfill-sol-reviews.zsh" run
Restart=on-failure
RestartSec=30
TimeoutStopSec=700
UMask=0077

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now truthsorta-archive-review.service
  exit
fi
if [[ $# -eq 0 ]]; then set -- status; fi
exec "$project_dir/.venv/bin/python" -m app.archive_review "$@"
