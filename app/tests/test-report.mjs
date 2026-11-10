import strictAssert from 'node:assert/strict';

// Одна запись в счётчике = одно выполненное утверждение (assert), не тест-кейс.
export function createReport(label) {
  const groups = new Map();
  let currentGroup = 'Прочие проверки';
  let printed = false;
  const setGroup = name => { currentGroup = name; };
  const record = (method, args) => {
    const result = groups.get(currentGroup) ?? { passed: 0, failed: 0 };
    groups.set(currentGroup, result);
    try {
      strictAssert[method](...args);
      result.passed++;
    } catch (error) {
      result.failed++;
      throw error;
    }
  };
  const assert = Object.fromEntries(['ok', 'equal', 'deepEqual', 'fail'].map(method =>
    [method, (...args) => record(method, args)]));
  const verify = (value, message) => assert.ok(value, message);
  const finish = (completed = true) => {
    if (printed) return;
    printed = true;
    console.log(`\nРезультаты: ${label}`);
    let passed = 0;
    let failed = 0;
    for (const [name, result] of groups) {
      passed += result.passed;
      failed += result.failed;
      console.log(`${name} - количество тестов: ${result.passed + result.failed}; проверено: ${result.passed}; ошибок: ${result.failed}.`);
    }
    console.log(`Итого: ${passed + failed}; успешно: ${passed}; ошибок: ${failed}.`);
    console.log(completed && failed === 0 && passed > 0
      ? 'Вывод: все выполненные проверки пройдены.'
      : 'Вывод: прогон не завершён успешно; оставшиеся проверки не считаются пройденными.');
  };
  // При исключении тоже показываем частичный результат, не объявляя весь прогон успешным.
  process.once('exit', () => finish(false));
  return { assert, verify, setGroup, finish };
}
