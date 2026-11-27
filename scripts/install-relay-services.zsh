#!/bin/zsh
set -eu
PROJECT_DIR=${0:A:h:h}
cd "$PROJECT_DIR"
[[ "$(uname -s)" == Linux ]]
test -x .venv/bin/python
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/truthsorta-api.service" <<EOF
[Unit]
Description=TruthSorta API and durable review workers
After=network-online.target
[Service]
Type=simple
WorkingDirectory=$PROJECT_DIR
ExecStart=$PROJECT_DIR/.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8787 --no-access-log
Restart=on-failure
RestartSec=5
TimeoutStopSec=150
UMask=0077
[Install]
WantedBy=default.target
EOF
cat > "$HOME/.config/systemd/user/truthsorta-warmer.service" <<EOF
[Unit]
Description=TruthSorta recent-post and comment review prewarming
After=truthsorta-api.service
Requires=truthsorta-api.service
[Service]
Type=simple
WorkingDirectory=$PROJECT_DIR
ExecStart=/bin/zsh $PROJECT_DIR/scripts/warm-reviews.zsh run --api http://127.0.0.1:8787 --state-dir $PROJECT_DIR/data/warm-runner
Restart=on-failure
RestartSec=15
TimeoutStopSec=100
UMask=0077
[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now truthsorta-api.service truthsorta-warmer.service
loginctl enable-linger "$(id -un)"
systemctl --user is-active truthsorta-api.service truthsorta-warmer.service
