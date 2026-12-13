import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cloneFilters, createFilterGroups, matchesFilters, toggleFilterGroup, toggleFilterItem,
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

test('creates unique filter values and handles an empty input', () => {
  assert.deepEqual(groups.map(group => [group.kind, group.items]), [
    ['Кампус', [{ value: 'ИТ' }, { value: 'Экономика' }]],
    ['Общежитие', []],
  ]);
  assert.deepEqual(createFilterGroups([]), []);
});

test('matches selected values within a group and groups with OR semantics', () => {
  let filters = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  filters = toggleFilterItem(filters, 'Кампус', 'Экономика');
  assert.deepEqual(idsMatching(filters), [1, 2]);
  filters = toggleFilterGroup(filters, 'Общежитие');
  assert.deepEqual(idsMatching(filters), [1, 2, 3]);
});

test('turns off a group when its last selected item is removed', () => {
  const selected = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  assert.deepEqual(toggleFilterItem(selected, 'Кампус', 'ИТ'), new Map());
  assert.deepEqual(selected, new Map([['Кампус', new Set(['ИТ'])]]));
});

test('switches between a whole group and its refinements without mutation', () => {
  const selected = toggleFilterItem(new Map(), 'Кампус', 'ИТ');
  const wholeKind = toggleFilterGroup(selected, 'Кампус');
  assert.deepEqual(idsMatching(wholeKind), [1, 2, 4]);
  assert.deepEqual(toggleFilterGroup(wholeKind, 'Кампус'), new Map());
  assert.deepEqual(idsMatching(selected), [1, 2]);
});

test('rejects unknown values and values missing from a point', () => {
  const invalid = new Map([['Кампус', new Set(['Несуществующий факультет'])]]);
  assert.deepEqual(idsMatching(invalid), []);
  assert.equal(matchesFilters(points[3], new Map([['Кампус', new Set(['ИТ'])]]), groups), false);
  assert.equal(matchesFilters(points[0], new Map([['Кампус', new Set(['ИТ'])]]), []), false);
});

test('supports new point types with address-based filter values', () => {
  const additions = [
    { kind: 'Библиотека', address: 'Первый адрес' },
    { kind: 'Библиотека', address: 'Второй адрес' },
  ];
  const extraGroups = createFilterGroups(additions);
  assert.equal(extraGroups[0].field, 'address');
  assert.deepEqual(extraGroups[0].items.map(item => item.value), [
    'Первый адрес', 'Второй адрес',
  ]);
  assert.equal(
    matchesFilters(additions[0], new Map([['Библиотека', new Set(['Первый адрес'])]]), extraGroups),
    true,
  );
});

test('deep-copies nested filter sets', () => {
  const selected = new Map([['Кампус', new Set(['ИТ'])], ['Общежитие', null]]);
  const copy = cloneFilters(selected);
  copy.get('Кампус').clear();
  assert.deepEqual(selected.get('Кампус'), new Set(['ИТ']));
  assert.equal(copy.get('Общежитие'), null);
});
