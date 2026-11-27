#!/bin/zsh
set -eu
PROJECT_DIR=${0:A:h:h}
cd "$PROJECT_DIR"
VITE_API_BASE_URL=/ bun run --cwd web build
mkdir -p public
rsync -a --delete web/dist/ public/
test -f public/index.html
print 'Reader release prepared in public/; API requests use the same origin.'
