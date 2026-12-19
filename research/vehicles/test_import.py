"""Offline checks. Run with python3 -B -m unittest discover -s research/vehicles."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import import_vehicles as catalog


class VehicleTests(unittest.TestCase):
    def test_sample_distinguishes_years_and_variants(self):
        data = json.loads(Path(__file__).with_name("sample.json").read_text(encoding="utf-8"))
        rows = data["vehicles"]
        self.assertEqual(len({r["id"] for r in rows}), len(rows))
        self.assertEqual({r["source"] for r in rows}, {"il", "us"})
        for row in rows:
            self.assertTrue(data["sources"][row["source"]]["url"].startswith("https://"))
            self.assertEqual(row["yearKind"], "manufacture" if row["source"] == "il" else "model")
        corollas = [r for r in rows if r["source"] == "il" and r["model"] == "COROLLA"]
        self.assertGreater(len({r["body"] for r in corollas}), 1)

    def test_duplicate_keys_leave_index_intact(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "index.json"
            row = {"id": "il:P:346:48:2020", "make": "הונדה"}
            catalog.save(output, {}, [row])
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                catalog.save(output, {}, [row, row])
            self.assertEqual(json.loads(output.read_text(encoding="utf-8"))["vehicles"], [row])
            self.assertEqual(list(Path(root).iterdir()), [output])

    def test_empty_page_in_full_import_fails(self):
        response = {"success": True, "result": {"total": 1, "records": []}}
        with patch.object(catalog, "fetch", return_value=response):
            with self.assertRaisesRegex(ValueError, "changed"):
                list(catalog.israel({}))

    def test_wrong_make_id_rejected(self):
        response = {"Count": 1, "Results": [{"Make_ID": 449}]}
        with patch.object(catalog, "fetch", return_value=response):
            with self.assertRaisesRegex(ValueError, "mismatch"):
                list(catalog.usa(448, 2020))
