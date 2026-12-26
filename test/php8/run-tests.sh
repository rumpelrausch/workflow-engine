#!/bin/sh
set -eu

compose_file="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/docker-compose.yml"

cleanup() {
    status=$?
    trap - EXIT INT TERM
    docker compose -f "$compose_file" down --volumes --remove-orphans || {
        cleanup_status=$?
        if [ "$status" -eq 0 ]; then
            status=$cleanup_status
        fi
    }
    exit "$status"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker compose -f "$compose_file" up --build --abort-on-container-exit --exit-code-from php-tests
