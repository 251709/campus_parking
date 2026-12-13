# Testing Campus Parking

## Run the complete local suite

From the repository root, with the backend dependencies installed and the
project virtual environment active:

```bash
python -m pip install -r backend/requirements-test.txt
bash app/tests/check.sh
```

The runner executes the Node.js unit tests, the tariff input smoke check, all
backend `unittest` cases, the observability/configuration `pytest` cases, an
isolated HTTP smoke test, and seven DOM scenarios on desktop and mobile.
The DOM tests use a controlled MapLibre substitute; they do not measure real
browser rendering, CDN availability, or physical-device gestures.

The DOM runner prints assertion counts. These are checks within a run, not
independent test-case counts. Negative scenarios intentionally print simulated
HTTP errors while succeeding when the UI handles them as expected.

## Focused commands

```bash
node --test app/tests/data-api-tests.mjs app/tests/filters-tests.mjs \
  app/tests/parking-geometry-tests.mjs app/tests/parking-tariffs-tests.mjs
python -m unittest discover -s backend/tests -v
python -m pytest backend/tests/test_data_dir_config.py \
  backend/tests/test_observability.py -v
python scripts/smoke.py
```

The HTTP smoke test creates its own fixture JSON, SQLite database, server log,
and server process under a temporary directory. It does not read or modify the
working parking exports, route database, `.env`, or Valhalla graph.

## Optional real-browser run

The browser mode in `node-dom-tests.mjs` additionally requires Playwright and
Chromium. It is not part of the default offline suite:

```bash
node app/tests/node-dom-tests.mjs --browser
node app/tests/node-dom-tests.mjs --browser --mobile
```
