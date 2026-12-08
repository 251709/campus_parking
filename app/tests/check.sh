#!/usr/bin/env bash
set -u

cd -- "$(dirname -- "$0")/../.." || exit 1
export PYTHONDONTWRITEBYTECODE=1
node_bin=${NODE:-node}
python_bin=${PYTHON:-python3}
status=0

run() {
  local label=$1
  shift
  printf '\n=== %s ===\n' "$label"
  if ! "$@"; then
    status=1
  fi
}

run 'Модульные тесты фильтров и охват' "$node_bin" --experimental-test-coverage \
  '--test-coverage-include=app/filters.js' --test app/tests/filters.test.mjs
run 'Интеграция интерфейса — компьютер' "$node_bin" app/tests/node-dom-tests.mjs
run 'Интеграция интерфейса — телефон' "$node_bin" app/tests/node-dom-tests.mjs --mobile
run 'Интеграция API и файлов данных' "$python_bin" app/tests/test_points_api.py
exit "$status"
