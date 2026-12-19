#!/usr/bin/env python3
"""Build a vehicle identity index. No personal data, fitment, or geometry."""
import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path
import ssl
import sys
import tempfile
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

IL_ID = "142afde2-6228-49f9-8a29-9b6c3a0cbe40"
IL_API = "https://data.gov.il/api/3/action/datastore_search"
US_API = "https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeIdYear"
IL_FIELDS = ("_id,sug_degem,tozeret_cd,tozar,degem_cd,degem_nm,"
             "shnat_yitzur,merkav,ramat_gimur,kinuy_mishari")
SAMPLE_MODELS = [
    "COROLLA", "PICANTO", "I10", "GOLF", "CIVIC", "SPORTAGE", "OCTAVIA",
    "YARIS", "MICRA", "FOCUS", "SWIFT", "MAZDA 3", "CX-5",
]
SOURCES = {
    "il": {
        "publisher": "משרד התחבורה והבטיחות בדרכים, מדינת ישראל",
        "url": "https://data.gov.il/datasets/ministry_of_transport/degem-rechev-wltp",
        "terms": "https://data.gov.il/he/terms-of-use",
        "resourceId": IL_ID,
    },
    "us": {
        "publisher": "NHTSA vPIC, U.S. Department of Transportation",
        "url": "https://vpic.nhtsa.dot.gov/api/",
        "terms": "https://vpic.nhtsa.dot.gov/api/home/index/faq",
    },
}


def fetch(url):
    context = ssl.create_default_context()
    # Some python.org builds on macOS lack a configured default CA file.
    if sys.platform == "darwin" and not context.get_ca_certs() and Path("/etc/ssl/cert.pem").is_file():
        context.load_verify_locations("/etc/ssl/cert.pem")
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "Partloom/1.0"})
    with urlopen(request, context=context, timeout=45) as response:
        return json.load(response)


def israel(filters):
    offset = 0
    total = None
    last_id = 0
    while total is None or offset < total:
        params = dict(resource_id=IL_ID, fields=IL_FIELDS, limit=5000,
                      sort="_id asc", offset=offset, filters=json.dumps(filters))
        data = fetch(IL_API + "?" + urlencode(params))
        if not data.get("success"):
            raise ValueError("Israel DataStore rejected query")
        page = data["result"]
        if total is None:
            total = page["total"]
        if total != page["total"] or (not page["records"] and offset < total):
            raise ValueError("Israel DataStore changed during download. Retry.")
        for row in page["records"]:
            if row["_id"] <= last_id:
                raise ValueError("Israel DataStore page order changed. Retry.")
            last_id = row["_id"]
            make_id, model_id, year = row["tozeret_cd"], row["degem_cd"], row["shnat_yitzur"]
            yield {
                "id": f"il:{row['sug_degem']}:{make_id}:{model_id}:{year}",
                "source": "il", "make": row["tozar"], "model": row["kinuy_mishari"],
                "year": year, "yearKind": "manufacture", "makeId": make_id,
                "modelId": model_id, "code": row["degem_nm"], "trim": row["ramat_gimur"],
                "body": row["merkav"],
            }
        offset += len(page["records"])
        if offset < total:
            time.sleep(0.25)
    if offset != total:
        raise ValueError("Israel DataStore record count mismatch")


def usa(make_id, year):
    url = f"{US_API}/makeId/{make_id}/modelyear/{year}?format=json"
    data = fetch(url)
    if data["Count"] != len(data["Results"]) or not data["Results"]:
        raise ValueError(f"vPIC returned no complete result for {make_id} in {year}")
    for row in data["Results"]:
        if row["Make_ID"] != make_id:
            raise ValueError("vPIC make ID mismatch")
        yield {
            "id": f"us:{make_id}:{row['Model_ID']}:{year}", "source": "us",
            "make": row["Make_Name"], "model": row["Model_Name"], "year": year,
            "yearKind": "model", "makeId": make_id, "modelId": row["Model_ID"],
            "code": None, "trim": None, "body": None,
        }


def save(path, sources, records):
    # Stream large imports into a temporary sibling. Keep the last index on failure.
    seen = set()
    header = {
        "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sources": sources,
    }
    temp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    try:
        with temp as out:
            out.write("{\n")
            for key, value in header.items():
                out.write(f'  "{key}": {json.dumps(value, ensure_ascii=False)},\n')
            out.write('  "vehicles": [')
            for row in records:
                if row["id"] in seen:
                    raise ValueError(f"Duplicate vehicle key: {row['id']}")
                out.write((",\n" if seen else "\n") + "    " + json.dumps(row, ensure_ascii=False))
                seen.add(row["id"])
            if not seen:
                raise ValueError("No vehicles matched")
            out.write("\n  ]\n}\n")
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    return len(seen)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sample", action="store_true", help="13 Israeli model names and US Toyota, 2020")
    parser.add_argument("--israel", action="store_true", help="All Israeli models, unless filtered")
    parser.add_argument("--il-year", type=int, help="Year of manufacture in the Israeli dataset")
    parser.add_argument("--il-model", action="append", help="Exact commercial name, can be repeated")
    parser.add_argument("--us", nargs=2, type=int, metavar=("MAKE_ID", "MODEL_YEAR"),
                        action="append", help="vPIC make ID and model year, can be repeated")
    parser.add_argument("-o", "--output", required=True, type=Path)
    args = parser.parse_args()
    if args.sample:
        if args.israel or args.us or args.il_year is not None or args.il_model:
            parser.error("--sample cannot be combined with other selectors")
        args.israel, args.il_year, args.il_model, args.us = True, 2020, SAMPLE_MODELS, [(448, 2020)]
    if (args.il_year is not None or args.il_model) and not args.israel:
        parser.error("Use --israel with --il-year or --il-model")
    if args.il_year is not None and args.il_year < 1996:
        parser.error("The Israeli dataset starts in 1996")
    if not (args.israel or args.us):
        parser.error("Select --sample, --israel or --us MAKE_ID MODEL_YEAR")
    if any(make <= 0 or year <= 1995 for make, year in args.us or []):
        parser.error("vPIC requires a positive make ID and model year after 1995")

    filters, sources = {}, {}
    if args.israel:
        if args.il_year:
            filters["shnat_yitzur"] = args.il_year
        if args.il_model:
            filters["kinuy_mishari"] = args.il_model
        sources["il"] = dict(SOURCES["il"], filters=filters)
    if args.us:
        sources["us"] = dict(SOURCES["us"], makeYearPairs=args.us)

    def records():
        if args.israel:
            yield from israel(filters)
        for i, (make_id, year) in enumerate(args.us or []):
            if i:
                time.sleep(0.5)
            yield from usa(make_id, year)

    try:
        count = save(args.output, sources, records())
    except (OSError, ValueError, KeyError) as exc:
        parser.exit(1, f"Import failed: {exc}\n")
    print(f"Saved {count:,} vehicle records to {args.output}")


if __name__ == "__main__":
    main()
