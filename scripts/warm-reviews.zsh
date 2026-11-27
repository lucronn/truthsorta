#!/bin/zsh
set -eu
PROJECT_DIR=${0:A:h:h}
cd "$PROJECT_DIR"
exec "$PROJECT_DIR/.venv/bin/python" -m app.warm_runner "$@"
