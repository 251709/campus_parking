"""Скрипт запуска экстракторов данных парковок с портала открытых данных Москвы."""
from extractors.fetch_paid_parking import main as fetch_paid_parking
from extractors.fetch_parking import main as fetch_parking
from extractors.fetch_parking_zones import main as fetch_parking_zones

# Список активных экстракторов для запуска.
# По умолчанию активен сбор парковочных зон (датасет 623), используемый картографическим модулем.
EXTRACTORS = (
    ("Парковочные зоны", fetch_parking_zones),
)


def main() -> None:
    """Последовательно запускает все зарегистрированные экстракторы данных."""
    for name, run_extractor in EXTRACTORS:
        run_extractor()


if __name__ == "__main__":
    main()
