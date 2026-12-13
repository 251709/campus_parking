# Результаты тестирования

## Автоматизированный запуск

Команда из корня проекта: `bash app/tests/check.sh`. Финальный запуск завершился
с кодом `0`. Среда: Python 3.13.9, Node.js 26.7.0.

| Набор | Фактический результат |
|---|---|
| Frontend unit (Node.js `node:test`) | 21 тест: 21 passed, 0 failed. |
| Проверка входа тарифа | Успешна: строковое время принимается, массив и время вне суток отклоняются. |
| Backend `unittest` | 31 тест: `OK`. Включает геометрию, тарифы/API, конфигурацию данных, SQLite, предрасчёт и Valhalla-клиент. |
| Backend monitoring `pytest` | 3 passed, 1 предупреждение `StarletteDeprecationWarning` для `TestClient`/httpx. |
| Изолированный HTTP smoke | Успешен: сайт, points, сгруппированные парковки, маршрут, request ID, mismatch 503, пересборка и `/metrics`. |
| DOM-сценарии | 14 прогонов, 7 desktop + 7 mobile; 12 338 проверок, все прогоны завершились `OK`. |

Итого стандартных Node/Python тест-кейсов: **55 passed, 0 failed** (21 + 31 +
3). DOM-проверки и smoke вынесены отдельно: счётчик DOM отражает assertions,
а не число независимых тест-кейсов.

### DOM-прогоны

| Сценарий | Desktop assertions | Mobile assertions |
|---|---:|---:|
| baseline | 878 | 880 |
| reduced-motion | 864 | 866 |
| retry | 881 | 883 |
| slow-parking | 889 | 891 |
| cancel-before-parking | 883 | 885 |
| invalid-radius | 889 | 891 |
| backend-api | 878 | 880 |
| **Всего** | **6 162** | **6 176** |
| **Итого** | \- | **12 338** |

Negative cases intentionally produce simulated backend/SQLite errors; each
scenario succeeded when the client handled the error as expected. The
backend unittest run also reported three `ResourceWarning` instances for
unclosed SQLite connections in existing tests. Neither these warnings nor the
pytest warning caused a failure.

## Изолированный мониторинговый drill

Дополнительно создан временный набор JSON и SQLite ниже системного temp
каталога; Valhalla и рабочие данные не использовались. `scripts/probe.py`
зафиксировал:

1. Нормальный режим: 10 запросов, 10 × HTTP 200.
2. Рассогласование тестового `points.json` и SQLite: 2 запроса, 2 × HTTP 503.
3. Пересборка БД на тех же фикстурах: 1 запрос, HTTP 200.

На журнале этих 13 запросов команда `scripts/sli_report.py sli --log
<temporary-app.jsonl> --route walking-route --latency-ms 1000 --slo 0.99`
фактически вывела: 11 хороших из 13, SLI 84.62%, SLO 99.00% **не достигнут**;
допустимо 0.1 плохого запроса, фактически 2.
Порог 503 был выявлен алертом A3, а доля 5xx 15.4% при 13 запросах —
алертом A1. A2 не сработал: p95 3.8 ms при пороге 1000 ms. Эти значения
характеризуют только намеренно созданный учебный инцидент, а не SLO
эксплуатационной системы.

## Запуск из чистой копии исходников

Создан временный source snapshot из 68 отслеживаемых/неигнорируемых файлов.
`backend/data/`, `.env`, SQLite, парковочные выгрузки и `valhalla-data/` в
копию не включались. На этой копии успешно выполнен `python3 scripts/smoke.py`:
сайт и API запустились, изолированные fixtures создали собственные JSON и
SQLite, smoke подтвердил 200 → 503 при рассогласовании → пересборку → 200 и
`/metrics`. Внешний ключ и граф Valhalla не требовались. Это проверяет запуск
кода с текущим установленным Python-окружением, но не повторную установку
зависимостей в чистом virtualenv и не получение реальных парковочных данных.

Конфигурации Prometheus, alerts и Compose успешно разобраны YAML-парсером;
`docker compose -f monitoring/docker-compose.yml config --quiet` завершился
с кодом 0. `promtool` в среде отсутствовал, поэтому его семантическая проверка
правил не выполнялась. Проверки приложения подтвердили `/metrics`,
`http_requests_total`, `dependency_calls_total` и request ID; запуск
Prometheus для работы сайта не требуется.

## Не выполнялось

- Playwright/Chromium browser mode и визуальная проверка настоящего браузера.
- Загрузка настоящих парковок из портала (нужен `API_KEY`).
- Пересборка маршрутов на настоящем графе Valhalla.
- Нагрузочные замеры NFR-01/NFR-02 на реальной сети и устройстве.

Очищенные сводные свидетельства сохранены в
[`results/test-run.txt`](results/test-run.txt). Полный исходный лог не
публикуется: он содержит временные локальные пути и подробные диагностические
сообщения.
