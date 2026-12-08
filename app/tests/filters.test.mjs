import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFilterGroups, cloneFilters, toggleFilterGroup, toggleFilterItem, matchesFilters,
} from '../filters.js';

const points = [
  { id: 1, kind: 'Кампус', faculties: ['ИТ', 'ИТ', 'Экономика'] },
  { id: 2, kind: 'Кампус', faculties: ['ИТ'] },
  { id: 3, kind: 'Общежитие', dormitoryType: 'Студенческое' },
  { id: 4, kind: 'Кампус' },
];

const groups = createFilterGroups(points);
const idsMatching = filters => points
  .filter(point => matchesFilters(point, filters, groups))
  .map(point => point.id);

test('создаёт группы без повторяющихся факультетов', () => {
  assert.deepEqual(groups.map(group => [group.kind, group.items]), [
    ['Кампус', [{ value: 'ИТ' }, { value: 'Экономика' }]],
    ['Общежитие', []],
  ]);
});

test('объединяет совпадения между выбранными факультетами и типами', () => {
  let filters = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  filters = toggleFilterItem(filters, 'Кампус', 'Экономика');
  assert.deepEqual(idsMatching(filters), [1, 2]);
  filters = toggleFilterGroup(filters, 'Общежитие');
  assert.deepEqual(idsMatching(filters), [1, 2, 3]);
});

test('при пустом выборе оставляет все объекты', () => {
  assert.deepEqual(idsMatching(new Map()), [1, 2, 3, 4]);
  assert.deepEqual(createFilterGroups([]), []);
});

test('отключает ветку при снятии последнего вложенного пункта', () => {
  const selected = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  assert.deepEqual(toggleFilterItem(selected, 'Кампус', 'ИТ'), new Map());
  assert.deepEqual(selected, new Map([['Кампус', new Set(['ИТ'])]]));
});

test('переключает весь тип, сохраняя исходный выбор', () => {
  const selected = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  const wholeKind = toggleFilterGroup(selected, 'Кампус');
  assert.deepEqual(idsMatching(wholeKind), [1, 2, 4]);
  assert.deepEqual(toggleFilterGroup(wholeKind, 'Кампус'), new Map());
  assert.deepEqual(idsMatching(selected), [1, 2]);
});

test('отклоняет неизвестное уточнение и объект без факультета', () => {
  const invalid = new Map([['Кампус', new Set(['Неизвестный факультет'])]]);
  assert.deepEqual(idsMatching(invalid), []);
  const selected = new Map([['Кампус', new Set(['ИТ'])]]);
  assert.equal(matchesFilters(points[3], selected, groups), false);
  assert.equal(matchesFilters(points[0], selected, []), false);
});

test('копирует вложенный набор, не меняя оригинал', () => {
  const selected = new Map([['Кампус', new Set(['ИТ'])], ['Общежитие', null]]);
  const copy = cloneFilters(selected);
  copy.get('Кампус').clear();
  assert.deepEqual(selected.get('Кампус'), new Set(['ИТ']));
  assert.equal(copy.get('Общежитие'), null);
});
