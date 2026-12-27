"""Build the admin-only lookup from Google's public Google Play device list.

Download https://storage.googleapis.com/play_public/supported_devices.csv
then run python scripts/build_phone_catalogue.py supported_devices.csv.
Only unambiguous model/marketing-name pairs are included. No visitor data is used.
"""
import csv
import json
import re
import sys
from collections import defaultdict
from pathlib import Path


def catalogue(rows):
    names = defaultdict(dict)
    for row in rows:
        code = " ".join(row["Model"].upper().split())
        brand = row["Retail Branding"].strip()
        name = " ".join(row["Marketing Name"].split())
        if not code or not brand or not name or not re.search(r"\d", code):
            continue
        if name.upper() == code or len(code) > 100 or len(name) > 100:
            continue
        if brand.casefold() not in name.casefold() and not (
            brand.lower() == "motorola" and name.lower().startswith("moto ")
        ):
            name = brand + " " + name
        names[code][name.casefold()] = name
    return {key: next(iter(values.values())) for key, values in names.items() if len(values) == 1}


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-16", newline="") as source:
        models = catalogue(csv.DictReader(source))
    output = Path(__file__).resolve().parents[1] / "frontend/assets/phone-models.json"
    output.write_text(json.dumps(models, ensure_ascii=False, sort_keys=True, indent=1)+"\n", encoding="utf-8")
    print(len(models), "model codes")
