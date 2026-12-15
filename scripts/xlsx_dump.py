#!/usr/bin/env python3
"""
PLAN B // xlsx_dump.py
Lê um ficheiro .xlsx (exportado da Google Sheet) sem dependências externas:
apenas a biblioteca padrão (zipfile + xml.etree).

Uso:
    python3 scripts/xlsx_dump.py                # usa o primeiro .xlsx em data/
    python3 scripts/xlsx_dump.py data/foo.xlsx  # ficheiro específico

Saída:
    data/dump/<separador>.csv    uma linha por linha da folha, células em bruto
    data/dump.json               {"file": ..., "sheets": {nome: [[...], ...]}}
    data/dump/summary.txt        dimensões + pré-visualização por separador
"""

import csv
import json
import re
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

NS = {
    "main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "pr": "http://schemas.openxmlformats.org/package/2006/relationships",
}

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DUMP_DIR = DATA_DIR / "dump"

# Formatos de número embutidos no Excel que representam datas/horas.
BUILTIN_DATE_FORMATS = set(range(14, 23)) | {27, 30, 36, 45, 46, 47, 50, 57}
EPOCH = datetime(1899, 12, 30)


def cell_ref_to_col(ref: str) -> int:
    """'B7' -> 1 (índice zero-based da coluna)."""
    letters = re.match(r"([A-Z]+)", ref)
    if not letters:
        return 0
    idx = 0
    for ch in letters.group(1):
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


def read_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    try:
        xml = zf.read("xl/sharedStrings.xml")
    except KeyError:
        return []
    root = ET.fromstring(xml)
    out = []
    for si in root.findall("main:si", NS):
        # rich text: concatena todas as <t>, ignorando <rPh>
        out.append("".join(t.text or "" for t in si.iter(f"{{{NS['main']}}}t")
                           if t is not None))
    return out


def read_date_style_ids(zf: zipfile.ZipFile) -> set[int]:
    """Devolve os índices de cellXfs cujo número está formatado como data/hora."""
    try:
        xml = zf.read("xl/styles.xml")
    except KeyError:
        return set()
    root = ET.fromstring(xml)

    custom_dates: set[int] = set()
    fmts = root.find("main:numFmts", NS)
    if fmts is not None:
        for fmt in fmts.findall("main:numFmt", NS):
            code = (fmt.get("formatCode") or "").lower()
            stripped = re.sub(r'"[^"]*"|\[[^\]]*\]', "", code)
            if re.search(r"[ymdhs]", stripped) and not re.fullmatch(r"[\s\W_]*", stripped):
                custom_dates.add(int(fmt.get("numFmtId")))

    date_styles: set[int] = set()
    cell_xfs = root.find("main:cellXfs", NS)
    if cell_xfs is not None:
        for i, xf in enumerate(cell_xfs.findall("main:xf", NS)):
            fmt_id = int(xf.get("numFmtId") or 0)
            if fmt_id in BUILTIN_DATE_FORMATS or fmt_id in custom_dates:
                date_styles.add(i)
    return date_styles


def excel_serial_to_str(value: str) -> str | None:
    try:
        serial = float(value)
    except ValueError:
        return None
    if not 1 <= serial <= 2958465:  # 1900-01-01 .. 9999-12-31
        return None
    dt = EPOCH + timedelta(days=serial)
    if dt.hour or dt.minute or dt.second:
        return dt.strftime("%Y-%m-%d %H:%M")
    return dt.strftime("%Y-%m-%d")


def read_sheet(zf: zipfile.ZipFile, path: str, shared: list[str],
               date_styles: set[int]) -> list[list[str]]:
    root = ET.fromstring(zf.read(path))
    rows: list[list[str]] = []
    for row in root.iter(f"{{{NS['main']}}}row"):
        cells: dict[int, str] = {}
        for c in row.findall("main:c", NS):
            ref = c.get("r") or "A1"
            col = cell_ref_to_col(ref)
            ctype = c.get("t")
            style = int(c.get("s") or -1)

            if ctype == "inlineStr":
                node = c.find("main:is", NS)
                value = "".join(t.text or "" for t in node.iter(f"{{{NS['main']}}}t")) if node is not None else ""
            else:
                v = c.find("main:v", NS)
                value = (v.text or "") if v is not None else ""

            if ctype == "s" and value:
                try:
                    value = shared[int(value)]
                except (ValueError, IndexError):
                    pass
            elif ctype == "b":
                value = "TRUE" if value == "1" else "FALSE"
            elif ctype in (None, "n") and value and style in date_styles:
                converted = excel_serial_to_str(value)
                if converted:
                    value = converted
            cells[col] = value

        if not cells:
            continue
        width = max(cells) + 1
        rows.append([cells.get(i, "") for i in range(width)])
    return rows


def sheet_targets(zf: zipfile.ZipFile) -> list[tuple[str, str]]:
    """[(nome da folha, caminho interno .xml), ...] pela ordem do workbook."""
    wb = ET.fromstring(zf.read("xl/workbook.xml"))
    rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
    rels = {
        rel.get("Id"): rel.get("Target", "")
        for rel in rels_root.findall("pr:Relationship", NS)
    }
    out = []
    for sheet in wb.findall("main:sheets/main:sheet", NS):
        rid = sheet.get(f"{{{NS['r']}}}id")
        target = rels.get(rid or "", "")
        target = target.lstrip("/")
        if not target.startswith("xl/"):
            target = "xl/" + target
        out.append((sheet.get("name") or "Sheet", target))
    return out


def load_workbook(path: Path) -> dict[str, list[list[str]]]:
    """Devolve {nome_da_folha: linhas} já com datas convertidas."""
    with zipfile.ZipFile(path) as zf:
        shared = read_shared_strings(zf)
        date_styles = read_date_style_ids(zf)
        sheets: dict[str, list[list[str]]] = {}
        for name, target in sheet_targets(zf):
            sheets[name] = read_sheet(zf, target, shared, date_styles)
        return sheets


def main() -> int:
    if len(sys.argv) > 1:
        src = Path(sys.argv[1]).expanduser()
    else:
        candidates = sorted(DATA_DIR.glob("*.xlsx")) + sorted(DATA_DIR.glob("*.xlsm"))
        if not candidates:
            print(f"Nenhum .xlsx em {DATA_DIR}. Exporta a Sheet para lá primeiro.")
            return 2
        src = candidates[0]

    if not src.exists():
        print(f"Ficheiro não encontrado: {src}")
        return 2

    print(f"A ler: {src}")
    with zipfile.ZipFile(src) as zf:
        shared = read_shared_strings(zf)
        date_styles = read_date_style_ids(zf)
        sheets: dict[str, list[list[str]]] = {}
        for name, target in sheet_targets(zf):
            try:
                rows = read_sheet(zf, target, shared, date_styles)
            except KeyError:
                print(f"  ! folha '{name}': XML em falta ({target})")
                continue
            sheets[name] = rows
            print(f"  - {name}: {len(rows)} linhas x {max((len(r) for r in rows), default=0)} colunas")

    DUMP_DIR.mkdir(parents=True, exist_ok=True)
    payload = {"file": src.name, "sheets": sheets}
    (ROOT / "data" / "dump.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    summary = [f"FONTE: {src.name}"]
    for name, rows in sheets.items():
        safe = re.sub(r"[^\w.-]+", "_", name)
        with (DUMP_DIR / f"{safe}.csv").open("w", newline="", encoding="utf-8") as fh:
            csv.writer(fh).writerows(rows)
        summary.append(f"\n=== {name} ({len(rows)} linhas) -> data/dump/{safe}.csv")
        for row in rows[:8]:
            summary.append("  | " + " | ".join(row[:10]))
        if len(rows) > 8:
            summary.append(f"  ... +{len(rows) - 8} linhas")
    (DUMP_DIR / "summary.txt").write_text("\n".join(summary) + "\n", encoding="utf-8")

    print(f"\nOK -> data/dump.json + {len(sheets)} CSV em data/dump/")
    print("Pré-visualização: data/dump/summary.txt")
    return 0


if __name__ == "__main__":
    sys.exit(main())
