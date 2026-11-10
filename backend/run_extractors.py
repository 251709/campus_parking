from extractors.fetch_paid_parking import main as fetch_paid_parking
from extractors.fetch_parking import main as fetch_parking
from extractors.fetch_parking_zones import main as fetch_parking_zones


EXTRACTORS = (
    ("Парковочные зоны", fetch_parking_zones),
)


def main() -> None:
    for name, run_extractor in EXTRACTORS:
        run_extractor()


if __name__ == "__main__":
    main()
