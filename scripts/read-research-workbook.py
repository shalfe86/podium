#!/usr/bin/env python3
"""Read XLSX into lossless, auditable JSON using only the Python standard library.

Does not edit, recalculate, or execute workbook formulas. Output goes to stdout;
the TypeScript import CLI owns normalization and optional local output files.
"""

import argparse
import hashlib
import io
import json
import math
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path


MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {"m": MAIN}


def text_content(element):
    return "" if element is None else "".join(
        part.text or "" for part in element.iter(f"{{{MAIN}}}t")
    )


def read_workbook(path):
    # Hash and parse the same bytes, even if another process replaces the file.
    content = Path(path).read_bytes()
    with zipfile.ZipFile(io.BytesIO(content), "r") as archive:
        if sum(item.file_size for item in archive.infolist()) > 256 * 1024 * 1024:
            raise ValueError("Workbook expands beyond the 256 MiB offline limit")
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        relationships = {
            item.attrib["Id"]: item
            for item in ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        }
        shared = []
        if "xl/sharedStrings.xml" in archive.namelist():
            shared = [text_content(item) for item in ET.fromstring(
                archive.read("xl/sharedStrings.xml")
            )]
        sheets = []
        for sheet in workbook.find("m:sheets", NS):
            relationship = relationships[sheet.attrib[f"{{{REL}}}id"]]
            if relationship.attrib.get("TargetMode") == "External":
                raise ValueError("External worksheet relationships are unsupported")
            target = relationship.attrib["Target"]
            member = posixpath.normpath(
                target.lstrip("/") if target.startswith("/") else "xl/" + target
            )
            if not member.startswith("xl/"):
                raise ValueError("Worksheet relationship is outside xl/")
            root = ET.fromstring(archive.read(member))
            rows = []
            for row in root.findall("m:sheetData/m:row", NS):
                row_number = int(row.attrib["r"])
                cells, formulas, errors = {}, {}, {}
                for cell in row:
                    address = cell.attrib["r"]
                    match = re.fullmatch(r"([A-Z]+)([1-9][0-9]*)", address)
                    if not match or int(match[2]) != row_number:
                        raise ValueError(f"Invalid cell address: {address}")
                    column = match[1]
                    if column in cells:
                        raise ValueError(f"Duplicate cell address: {address}")
                    kind = cell.attrib.get("t", "n")
                    value_node = cell.find("m:v", NS)
                    value = value_node.text if value_node is not None else None
                    formula = cell.find("m:f", NS)
                    if formula is not None:
                        # Preserve shared-formula attributes too. Never calculate.
                        formulas[column] = {"text": formula.text, "attributes": formula.attrib}
                    if kind == "inlineStr":
                        value = text_content(cell.find("m:is", NS))
                    elif kind == "s" and value is not None:
                        index = int(value)
                        if index < 0 or index >= len(shared):
                            raise ValueError(f"Invalid shared string at {address}")
                        value = shared[index]
                    elif kind == "b" and value is not None:
                        if value not in ("0", "1"):
                            raise ValueError(f"Invalid boolean at {address}")
                        value = value == "1"
                    elif kind == "e":
                        errors[column] = value or "Unknown Excel error"
                        value = None
                    elif kind == "n" and value is not None:
                        number = float(value)
                        if not math.isfinite(number):
                            raise ValueError(f"Nonfinite number at {address}")
                        value = int(number) if number.is_integer() else number
                    elif kind not in ("n", "s", "b", "str", "d"):
                        raise ValueError(f"Unsupported cell type {kind} at {address}")
                    cells[column] = value
                rows.append({"row_number": row_number, "cells": cells,
                             "formulas": formulas, "errors": errors})
            sheets.append({"name": sheet.attrib["name"], "rows": rows})
        properties = workbook.find("m:workbookPr", NS)
        date1904 = properties is not None and properties.attrib.get("date1904") in ("1", "true")
        return {"format": "podium-workbook-raw-v1", "input_file": Path(path).name,
                "workbook_sha256": hashlib.sha256(content).hexdigest(),
                "date_system": "1904" if date1904 else "1900", "sheets": sheets}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--inventory", action="store_true", help="Print sheet sizes and first rows")
    args = parser.parse_args()
    result = read_workbook(args.workbook)
    if args.inventory:
        result["sheets"] = [{"name": sheet["name"], "row_count": len(sheet["rows"]),
                             "first_rows": sheet["rows"][:2]} for sheet in result["sheets"]]
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
