#!/usr/bin/env bash
set -u

cd -- "$(dirname -- "$0")/../.." || exit 1
export PYTHONDONTWRITEBYTECODE=1
export CAMPUS_PARKING_LOG_FILE=/dev/null

status=0

run() {
  local label=$1
  shift
  printf '\n=== %s ===\n' "$label"
  if ! "$@"; then
    status=1
  fi
}

run 'Frontend unit tests' node --test \
  app/tests/data-api-tests.mjs \
  app/tests/filters-tests.mjs \
  app/tests/parking-geometry-tests.mjs \
  app/tests/parking-tariffs-tests.mjs
run 'Tariff input smoke check' node check.mjs
run 'Backend unittest suite' python -m unittest discover -s backend/tests -v
run 'Backend monitoring tests' python -m pytest \
  backend/tests/test_data_dir_config.py \
  backend/tests/test_observability.py -v
run 'Isolated HTTP smoke test' python scripts/smoke.py

for device in desktop mobile; do
  for scenario in baseline reduced-motion retry slow-parking cancel-before-parking invalid-radius backend-api; do
    args=()
    case "$scenario" in
      baseline) ;;
      reduced-motion) args=(--reduced-motion) ;;
      retry) args=(--retry --slow-points) ;;
      slow-parking) args=(--slow-parking) ;;
      cancel-before-parking) args=(--cancel-before-parking) ;;
      invalid-radius) args=(--invalid-radius) ;;
      backend-api) args=(--backend-api) ;;
    esac
    if [ "$device" = mobile ]; then
      args=(--mobile "${args[@]}")
    fi
    run "DOM scenario: $device / $scenario" node app/tests/node-dom-tests.mjs "${args[@]}"
  done
done

exit "$status"
