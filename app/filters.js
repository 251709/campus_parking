// Управление фильтрами объектов университета: группировка, переключение и сопоставление.

// Формирует иерархическую структуру групп фильтров на основе массива объектов.
// Для каждого типа объекта (кампус, колледж, лицей, общежитие и т.д.) определяет отображаемое название,
// поле для извлечения критериев (факультеты, адрес, тип общежития) и список уникальных значений.
// Если в категории только один объект, список вложенных критериев остаётся пустым (выбор в один клик).
// points — массив объектов точек карты.
// Возвращает массив объектов описания групп фильтров.
export function createFilterGroups(points) {
  // Настройки отображения и целевые поля для каждого типа зданий.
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

// Создаёт глубокую копию состояния фильтров.
// В Map ключ — тип объекта, значение: null (выбраны все объекты типа) либо Set (выбранные пункты).
// filters — текущий Map активных фильтров.
// Возвращает новый Map с изолированными объектами Set.
export function cloneFilters(filters) {
  return new Map([...filters].map(([kind, values]) => [kind, values === null ? null : new Set(values)]));
}

// Переключает состояние фильтра для целой группы (типа здания).
// При активации группы целиком сбрасываются её частные критерии (значение null).
// Повторный клик по уже активной группе полностью выключает её из фильтрации.
// filters — текущий Map активных фильтров;
// kind — тип здания.
// Возвращает обновлённый Map фильтров.
export function toggleFilterGroup(filters, kind) {
  const next = cloneFilters(filters);
  if (next.has(kind) && next.get(kind) === null) next.delete(kind);
  else next.set(kind, null);
  return next;
}

// Переключает выбор отдельного вложенного критерия (например, конкретного факультета или адреса).
// Выбор первого пункта включает категорию, а удаление последнего снятого пункта выключает её.
// filters — текущий Map фильтров;
// kind — тип здания;
// value — строковое значение выбранного критерия.
// Возвращает обновлённый Map фильтров.
export function toggleFilterItem(filters, kind, value) {
  const next = cloneFilters(filters);
  const selected = next.get(kind) ?? new Set();
  if (selected.has(value)) selected.delete(value);
  else selected.add(value);
  if (selected.size === 0) next.delete(kind);
  else next.set(kind, selected);
  return next;
}

// Проверяет совпадение значения поля объекта с набором выбранных критериев.
// Корректно обрабатывает как массивы (список факультетов), так и одиночные строки (адрес, тип).
// point — объект проверяемой точки;
// field — имя поля для проверки;
// selected — Set выбранных строковых значений.
// Возвращает true, если найдено хотя бы одно совпадение.
function matchesFilterValue(point, field, selected) {
  const values = point[field];
  return Array.isArray(values) ? values.some(value => selected.has(value)) : selected.has(values);
}

// Проверяет, подходит ли конкретная точка под выбранную комбинацию активных фильтров.
// Действует логика: ИЛИ между типами зданий и ИЛИ между вложенными пунктами внутри типа.
// При пустом наборе фильтров видны все объекты.
// point — объект проверяемой точки;
// filters — Map активных фильтров;
// groups — группы фильтров, сформированные функцией createFilterGroups.
// Возвращает true, если точка удовлетворяет условиям фильтрации.
export function matchesFilters(point, filters, groups) {
  if (filters.size === 0) return true;
  if (!filters.has(point.kind)) return false;
  const selected = filters.get(point.kind);
  if (selected === null) return true;
  const group = groups.find(item => item.kind === point.kind);
  return group !== undefined && matchesFilterValue(point, group.field, selected);
}
