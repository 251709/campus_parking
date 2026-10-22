// Критерии принадлежат своему типу здания; независимые ветки объединяются через ИЛИ.
export function createFilterGroups(points) {
  const descriptions = {
    'Кампус': { label: 'Кампусы', allLabel: 'Все кампусы', field: 'faculties' },
    'Колледж': { label: 'Колледжи', allLabel: 'Все колледжи', field: 'address' },
    'Лицей': { label: 'Лицеи', allLabel: 'Все лицеи', field: 'address' },
    'Спортцентр': { label: 'Спортцентры', allLabel: 'Все спортцентры', field: 'address' },
    'Военный учебный центр': { label: 'ВУЦ', allLabel: 'Все ВУЦ', field: 'address' },
    'Общежитие': { label: 'Общежития', allLabel: 'Все общежития', field: 'dormitoryType' }
  };

  return [...new Set(points.map(point => point.kind))].map(kind => {
    const buildings = points.filter(point => point.kind === kind);
    const description = descriptions[kind] ?? { label: kind, allLabel: `Все: ${kind}`, field: 'address' };
    const values = [...new Set(buildings.flatMap(point => point[description.field] ?? []))];
    return {
      kind,
      ...description,
      // Единственный объект выбирается в заголовке без раскрытия списка из одного адреса.
      items: buildings.length === 1 ? [] : values.map(value => ({ value }))
    };
  });
}

// Отсутствующая ветка выключена, null означает «все», Set — выбранные вложенные пункты.
export function cloneFilters(filters) {
  return new Map([...filters].map(([kind, values]) => [kind, values === null ? null : new Set(values)]));
}

// Полный тип заменяет уточнения; повторное нажатие выключает эту ветку.
export function toggleFilterGroup(filters, kind) {
  const next = cloneFilters(filters);
  if (next.has(kind) && next.get(kind) === null) next.delete(kind);
  else next.set(kind, null);
  return next;
}

// Первый вложенный пункт включает ветку, последний снятый пункт выключает её.
export function toggleFilterItem(filters, kind, value) {
  const next = cloneFilters(filters);
  const selected = next.get(kind) ?? new Set();
  if (selected.has(value)) selected.delete(value);
  else selected.add(value);
  if (selected.size === 0) next.delete(kind);
  else next.set(kind, selected);
  return next;
}

// Массив факультетов и одиночные адрес/тип общежития проверяются одинаково: достаточно одного совпадения.
function matchesFilterValue(point, field, selected) {
  const values = point[field];
  return Array.isArray(values) ? values.some(value => selected.has(value)) : selected.has(values);
}

// ИЛИ между пунктами внутри ветки и ИЛИ между типами зданий. Без фильтров видны все объекты.
export function matchesFilters(point, filters, groups) {
  if (filters.size === 0) return true;
  if (!filters.has(point.kind)) return false;
  const selected = filters.get(point.kind);
  if (selected === null) return true;
  const group = groups.find(item => item.kind === point.kind);
  return group !== undefined && matchesFilterValue(point, group.field, selected);
}
