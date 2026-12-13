#!/bin/sh
# Render (and any host that mounts a disk as root) hands the container a data
# directory it may not own. Fix ownership, then drop from root to the node user
# before the server starts. Without a mounted disk this is a no-op.
set -eu

DATA_DIR="${DATA_DIR:-/data}"
export DATA_DIR
mkdir -p "$DATA_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA_DIR" 2>/dev/null || true
  exec su-exec node:node "$@"
fi

exec "$@"
