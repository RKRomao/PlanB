#!/usr/bin/env python3
"""
PLAN B // build_finance_data.py
Extrai o modelo financeiro de data/expenses.xlsx para finance-data.json.

Este ficheiro é a ponte entre a Google Sheet (export .xlsx) e o site:
- lê as folhas "Plan B" e "Concorrentes";
- valida somas (CapEx, OpEx, projeções) e regista avisos;
- compara com os valores hardcoded em site-data.js (drift);
- não inclui nomes de pessoas (só agregados de equipa).

Uso:
    python3 scripts/build_finance_data.py [data/expenses.xlsx]
"""

import json
import math
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from xlsx_dump import load_workbook  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = ROOT / "finance-data.json"

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HOUR_RE = re.compile(r"^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$")
SECTION_RE = re.compile(r"^\d+\.\s")

WARNINGS: list[str] = []


# ---------------------------------------------------------------- helpers
def get(rows, r, c):
    if not (0 <= r < len(rows)):
        return ""
    row = rows[r]
    return (row[c] if 0 <= c < len(row) else "") or ""


def find(rows, needle, col=None, start=0):
    needle_l = needle.lower()
    for r in range(start, len(rows)):
        row = rows[r]
        cols = (col,) if col is not None else range(len(row))
        for c in cols:
            if c < len(row) and needle_l in (row[c] or "").lower():
                return r, c
    raise KeyError(f"não encontrei {needle!r} (col={col}, start={start})")


def next_filled(rows, col, start):
    for r in range(start, len(rows)):
        if get(rows, r, col).strip():
            return r
    return None


def num(value):
    s = str(value or "").strip().replace("€", "").replace("\u00a0", "").replace(" ", "")
    if not s:
        return None
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def warn(msg):
    if msg not in WARNINGS:
        WARNINGS.append(msg)


# ---------------------------------------------------------------- CapEx
def parse_capex_scenarios(rows):
    header, c0 = find(rows, "Lote de Investimento")
    lots, subtotal, contingency, total = [], None, None, None
    for r in range(header + 1, len(rows)):
        name = get(rows, r, c0).strip()
        if not name:
            continue
        low = name.lower()
        entry = {
            "name": name,
            "covilha": num(get(rows, r, c0 + 1)),
            "porto": num(get(rows, r, c0 + 2)),
            "sharePorto": num(get(rows, r, c0 + 3)),
            "notes": get(rows, r, c0 + 4),
        }
        if low.startswith("total geral"):
            total = entry
            break
        if low.startswith("subtotal"):
            subtotal = entry
        elif low.startswith("fundo de conting"):
            contingency = entry
        else:
            lots.append(entry)
    return {"lots": lots, "subtotalDirect": subtotal,
            "contingency": contingency, "total": total}


def parse_capex_lots(rows):
    r0, c0 = find(rows, "Detalhamento Integral dos 5 Lotes")
    start = next_filled(rows, c0, r0 + 1)
    out = []
    current = None
    if start is None:
        return out
    for r in range(start, len(rows)):
        name = get(rows, r, c0).strip()
        low = name.lower()
        if low.startswith("lote "):
            current = {"lot": name, "items": [], "subtotal": None}
            out.append(current)
            continue
        if low.startswith("subtotal lote"):
            if current is not None:
                current["subtotal"] = num(get(rows, r, c0 + 1))
            if "5" in name.split()[-1]:
                break
            continue
        if current is None:
            continue
        cost = num(get(rows, r, c0 + 1))
        if not name or cost is None:
            continue
        current["items"].append({
            "name": name,
            "cost": cost,
            "description": get(rows, r, c0 + 2),
            "category": get(rows, r, c0 + 3),
        })

    for lot in out:
        s = round(sum(i["cost"] for i in lot["items"]), 2)
        if lot["subtotal"] is not None and abs(s - lot["subtotal"]) > 0.01:
            warn(f"CapEx {lot['lot']}: soma dos itens {s} != subtotal {lot['subtotal']}")
        lot["itemsSum"] = s
        lot["itemCount"] = len(lot["items"])
    return out


# ---------------------------------------------------------------- carta / merch / academia
def parse_catalog(rows, title, stop_prefixes, col_map, name_offset):
    r0, c0 = find(rows, title)
    header = next_filled(rows, c0 + name_offset, r0 + 1)
    items = []
    if header is None:
        return items
    for r in range(header + 1, len(rows)):
        name = get(rows, r, c0 + name_offset).strip()
        if any(name.lower().startswith(p.lower()) for p in stop_prefixes):
            break
        if not name:
            continue
        record = {}
        numeric = False
        for key, offset in col_map.items():
            raw = get(rows, r, c0 + offset).strip()
            if key in ("price", "cost", "pvp", "hours", "capacity"):
                record[key] = num(raw)
                numeric = numeric or record[key] is not None
            else:
                record[key] = raw
        if not numeric:
            continue
        if record.get("price") and record.get("cost") is not None:
            record["margin"] = round((record["price"] - record["cost"]) / record["price"], 4)
        if record.get("pvp") and record.get("cost") is not None:
            record["margin"] = round((record["pvp"] - record["cost"]) / record["pvp"], 4)
        items.append(record)
    return items


def parse_zones(rows):
    r0, c0 = find(rows, "2. Zonas de Trabalho")
    header = next_filled(rows, c0, r0 + 1)
    zones = []
    if header is None:
        return zones
    for r in range(header + 1, len(rows)):
        code = get(rows, r, c0).strip()
        label = get(rows, r, c0 + 1).strip()
        if any("preço médio" in get(rows, r, c).lower() for c in (c0, c0 + 1, c0 + 2)):
            break
        if not code.upper().startswith("ZONA"):
            continue
        zones.append({
            "zone": code,
            "designation": label,
            "accessPolicy": get(rows, r, c0 + 2),
            "pricePerHour": num(get(rows, r, c0 + 3)),
            "costPerHour": num(get(rows, r, c0 + 4)),
            "spec": get(rows, r, c0 + 5),
        })
    return zones


def parse_supplies(rows):
    r0, c0 = find(rows, "5. Custo da Matéria-Prima")
    header = next_filled(rows, c0, r0 + 1)
    items = []
    total = deviation = budget = None
    if header is None:
        return {"items": items, "monthlyTotal": None, "budget": None,
                "deviation": None, "itemsSum": 0}
    for r in range(header + 1, len(rows)):
        labels = [get(rows, r, c) for c in range(c0, c0 + 6)]
        joined = " ".join(labels).lower()
        if "total mensal" in joined:
            total = num(labels[5])
            continue
        if "desvio" in joined:
            deviation = num(labels[5])
            budget = num(labels[4])
            break
        label = labels[0].strip()
        if not label:
            continue
        items.append({
            "item": label,
            "unit": labels[1],
            "unitCost": num(labels[2]),
            "monthlyQty": num(labels[3]),
            "frequency": labels[4],
            "monthlyTotal": num(labels[5]),
        })
    s = round(sum(i["monthlyTotal"] or 0 for i in items), 2)
    if total is not None and abs(s - total) > 0.01:
        warn(f"Insumos: soma mensal {s} != total {total}")
    return {"items": items, "monthlyTotal": total, "budget": budget,
            "deviation": deviation, "itemsSum": s}


# ---------------------------------------------------------------- modelo financeiro
def parse_premises(rows):
    r0, c0 = find(rows, "1. Premissas Operacionais")
    header = next_filled(rows, c0, r0 + 1)
    out = []
    if header is None:
        return out
    for r in range(header + 1, len(rows)):
        label = get(rows, r, c0).strip()
        if not label or label.startswith("2."):
            break
        out.append({
            "label": label,
            "value": num(get(rows, r, c0 + 1)),
            "raw": get(rows, r, c0 + 1),
            "unit": get(rows, r, c0 + 2),
        })
    return out


def parse_kpis(rows, title, label_col, value_col, note_col=None):
    r0, _ = find(rows, title)
    start = next_filled(rows, label_col, r0 + 1)
    out = []
    if start is None:
        return out
    if get(rows, start, label_col).strip().lower() in {"indicador", "parâmetro"}:
        start += 1
    for r in range(start, len(rows)):
        label = get(rows, r, label_col).strip()
        if not label:
            break
        out.append({
            "label": label,
            "value": num(get(rows, r, value_col)),
            "note": get(rows, r, note_col) if note_col is not None else None,
        })
    return out


def parse_projection(rows, title, col):
    r0, _ = find(rows, title)
    header = next_filled(rows, col, r0 + 1)
    months, total = [], None
    if header is None:
        return {"months": months, "total": total}
    if get(rows, header, col).strip().lower().startswith("mês"):
        header += 1
    for r in range(header, len(rows)):
        label = get(rows, r, col).strip()
        if not label:
            break
        if label.lower().startswith("total"):
            total = {
                "label": label,
                "seasonIndex": num(get(rows, r, col + 1)),
                "consumosDay": num(get(rows, r, col + 2)),
                "cafeRevenue": num(get(rows, r, col + 3)),
                "extras": num(get(rows, r, col + 4)),
                "totalRevenue": num(get(rows, r, col + 5)),
            }
            if col == 58:
                total.update({
                    "opexFixed": num(get(rows, r, col + 6)),
                    "varCosts": num(get(rows, r, col + 7)),
                    "margin": num(get(rows, r, col + 8)),
                    "cashflow": num(get(rows, r, col + 9)),
                })
            break
        if not DATE_RE.match(label):
            continue
        entry = {
            "month": label,
            "seasonIndex": num(get(rows, r, col + 1)),
            "consumosDay": num(get(rows, r, col + 2)),
            "cafeRevenue": num(get(rows, r, col + 3)),
            "extras": num(get(rows, r, col + 4)),
            "totalRevenue": num(get(rows, r, col + 5)),
        }
        if col == 58:
            entry.update({
                "opexFixed": num(get(rows, r, col + 6)),
                "varCosts": num(get(rows, r, col + 7)),
                "margin": num(get(rows, r, col + 8)),
                "cashflow": num(get(rows, r, col + 9)),
            })
        months.append(entry)

    if months:
        labels = [m["month"] for m in months]
        if len(set(labels)) != len(labels):
            warn(f"{title}: meses duplicados na projeção")
        if any(not x.endswith("-01") for x in labels):
            warn(
                f"{title}: datas da projeção não são o 1.º dia do mês "
                f"({labels[0]} ... {labels[-1]}) — provável preenchimento por dias"
            )
        s = round(sum(m["totalRevenue"] or 0 for m in months), 2)
        if total and total["totalRevenue"] and abs(s - total["totalRevenue"]) > 1:
            warn(
                f"{title}: soma das receitas mensais ({s}) != total da tabela "
                f"({total['totalRevenue']})"
            )
        if len(months) != 12:
            warn(f"{title}: {len(months)} meses em vez de 12")
    return {"months": months, "total": total}


def parse_opex(rows):
    blocks = []
    r = 0
    while True:
        try:
            r0, c0 = find(rows, "Rubrica de Custo", col=19, start=r)
        except KeyError:
            break
        lines, total = [], None
        rr = next_filled(rows, c0, r0 + 1)
        while rr is not None and rr < len(rows):
            label = get(rows, rr, c0).strip()
            if not label:
                break
            value = num(get(rows, rr, c0 + 1))
            if label.lower().startswith("total"):
                total = value
                break
            lines.append({"label": label, "value": value})
            rr = next_filled(rows, c0, rr + 1)
        blocks.append({
            "lines": lines,
            "total": total,
            "linesSum": round(sum(l["value"] or 0 for l in lines), 2),
        })
        if rr is None:
            break
        r = rr + 1
    return blocks


def parse_workforce(rows):
    blocks = []
    r = 0
    while True:
        try:
            r0, _ = find(rows, "Pessoa:", col=11, start=r)
        except KeyError:
            break
        gross = net = hours = 0.0
        people = 0
        rr = r0 + 1
        finished = False
        while rr < len(rows):
            name = get(rows, rr, 11).strip()
            if not name:
                break
            if name.lower() == "total":
                blocks.append({
                    "headcount": people,
                    "gross": round(gross, 2),
                    "net": round(net, 2),
                    "hoursWeek": hours,
                    "reportedTotals": {
                        "gross": num(get(rows, rr, 12)),
                        "net": num(get(rows, rr, 13)),
                        "grossYear": num(get(rows, rr, 14)),
                        "netYear": num(get(rows, rr, 15)),
                        "hoursWeek": num(get(rows, rr, 16)),
                    },
                })
                r = rr + 1
                finished = True
                break
            gross += num(get(rows, rr, 12)) or 0
            net += num(get(rows, rr, 13)) or 0
            hours += num(get(rows, rr, 16)) or 0
            people += 1
            rr += 1
        if not finished:
            break
    return blocks


# ---------------------------------------------------------------- localizações
def parse_locations(rows):
    _, c0 = find(rows, "1. Custos de Obras")

    def table(title, value_offsets):
        rr, _ = find(rows, title, col=c0)
        header = next_filled(rows, c0, rr + 1)
        out = []
        if header is None:
            return out
        for r in range(header + 1, len(rows)):
            label = get(rows, r, c0).strip()
            values = {name: num(get(rows, r, c0 + off)) for name, off in value_offsets.items()}
            if label and SECTION_RE.match(label):
                break
            if not label and not any(v is not None for v in values.values()):
                break
            out.append({"label": label or None, **values})
        return out

    return {
        "rentAndWorks": table("1. Custos de Obras", {
            "area": 1, "worksMin": 2, "worksMax": 3, "worksAvg": 4,
            "rentMin": 5, "rentMax": 6, "rentAvg": 7,
        }),
        "worksBreakdown": table("2. Detalhe das 7 Rubricas", {
            "portoLx": 1, "shareLot1": 2, "covilhaEstimate": 3,
        }),
        "crossCafeOnly": table("3. Cruzamento Financeiro", {
            "worksAvg": 1, "capexTotal": 2, "opexMonth": 3,
            "marginYear": 4, "breakEvenDay": 5, "roiYear": 6, "payback": 7,
        }),
        "crossFullPlan": table("4. Cruzamento Financeiro", {
            "worksAvg": 1, "capexTotal": 2, "opexMonth": 3,
            "marginYear": 4, "breakEvenDay": 5, "roiYear": 6, "payback": 7,
        }),
        "executiveSummary": table("5. Resumo Executivo", {
            "cafeOnly": 1, "fullPlan": 2,
        }),
    }


def parse_alternative(rows):
    capex = []
    r0, _ = find(rows, "1. CapEx Ajustado")
    start = next_filled(rows, 58, r0 + 1)
    if start is not None:
        for r in range(start, len(rows)):
            name = get(rows, r, 58).strip()
            if not name:
                break
            capex.append({
                "name": name,
                "cafeOnly": num(get(rows, r, 59)),
                "fullPlan": num(get(rows, r, 60)),
                "savings": num(get(rows, r, 61)),
            })

    premises = []
    rr, _ = find(rows, "2. Premissas Operacionais")
    start = next_filled(rows, 58, rr + 1)
    if start is not None:
        for r in range(start, len(rows)):
            label = get(rows, r, 58).strip()
            if not label:
                break
            premises.append({"label": label, "value": num(get(rows, r, 59)),
                             "unit": get(rows, r, 60)})

    return {
        "capex": capex,
        "premises": premises,
        "kpis": parse_kpis(rows, "3. KPIs de Viabilidade", 65, 66, 67),
        "projection": parse_projection(rows, "4. Projeção Financeira Mensal", 58),
    }


# ---------------------------------------------------------------- concorrência
def parse_competitors(sheet):
    venues = []
    name_row = None
    for r, row in enumerate(sheet):
        label = get(sheet, r, 1).strip()
        if label.lower() == "horas":
            venue = None
            probe = name_row if name_row is not None else r - 1
            candidate = get(sheet, probe, 1).strip()
            if candidate and "horas" not in candidate.lower():
                venue = candidate
            days = [get(sheet, r, c).strip() for c in range(2, 9)]
            hours = []
            for rr in range(r + 1, len(sheet)):
                h = get(sheet, rr, 1).strip()
                if not HOUR_RE.match(h):
                    break
                hours.append({"hour": h, "values": [num(get(sheet, rr, c)) for c in range(2, 9)]})
            if venue and hours:
                day_totals = []
                for i, day in enumerate(days):
                    vals = [h["values"][i] for h in hours
                            if i < len(h["values"]) and h["values"][i] is not None]
                    day_totals.append({"day": day, "avg": round(sum(vals) / len(vals), 2) if vals else None})
                flat = [(h["hour"], i, v) for h in hours for i, v in enumerate(h["values"]) if v is not None]
                peak = max(flat, key=lambda t: t[2]) if flat else None
                venues.append({
                    "venue": venue,
                    "days": days,
                    "hours": hours,
                    "dayAverages": day_totals,
                    "overallAvg": round(sum(v for _, _, v in flat) / len(flat), 2) if flat else None,
                    "peak": {"hour": peak[0], "dayIndex": peak[1], "value": peak[2]} if peak else None,
                })
            name_row = None
            continue
        if label:
            name_row = r
    return venues


# ---------------------------------------------------------------- equipa / cenários
# Fundadores que auferem salário desde o primeiro mês (os restantes entram ao mês 4).
FOUNDERS = ("Romão", "Andreia")
TSU = 0.2375          # Segurança Social, entidade empregadora
EXTRAS_VAR_SHARE = 0.15


def parse_workforce_people(rows):
    blocks = []
    r = 0
    while True:
        try:
            r0, _ = find(rows, "Pessoa:", col=11, start=r)
        except KeyError:
            break
        people = []
        rr = r0 + 1
        done = False
        while rr < len(rows):
            name = get(rows, rr, 11).strip()
            if not name:
                break
            if name.lower() == "total":
                blocks.append({"people": people, "totals": {
                    "gross": num(get(rows, rr, 12)),
                    "net": num(get(rows, rr, 13)),
                    "grossYear": num(get(rows, rr, 14)),
                    "netYear": num(get(rows, rr, 15)),
                }})
                r = rr + 1
                done = True
                break
            people.append({
                "name": name,
                "gross": num(get(rows, rr, 12)),
                "net": num(get(rows, rr, 13)),
                "grossYear": num(get(rows, rr, 14)),
                "hoursWeek": num(get(rows, rr, 16)),
            })
            rr += 1
        if not done:
            break
    return blocks


def staff_totals(block, names=None, mode="net"):
    """mode: net | gross | employer (bruto anual c/ 13.º/14.º + TSU)."""
    sel = [p for p in block["people"] if names is None or p["name"] in names]
    gross = sum(p["gross"] or 0 for p in sel)
    net = sum(p["net"] or 0 for p in sel)
    gross_year = sum(p["grossYear"] or 0 for p in sel)
    if mode == "net":
        monthly = net
    elif mode == "gross":
        monthly = gross
    elif mode == "employer":
        monthly = gross_year * (1 + TSU) / 12
    else:
        raise ValueError(mode)
    return {
        "headcount": len(sel),
        "grossMonth": round(gross, 2),
        "netMonth": round(net, 2),
        "grossYear": round(gross_year, 2),
        "monthlyCost": round(monthly, 2),
    }


def scenario_calc(sid, label, months, *, extras, capex, fixed_nonstaff,
                  cogs_per_consumo, staff_month, ticket, days):
    rows = []
    cumulative = -capex
    payback = None
    for i, m in enumerate(months, start=1):
        cons = m.get("consumosDay") or 0
        cafe = cons * ticket * days
        cogs = cogs_per_consumo * cons * days
        var_extras = extras * EXTRAS_VAR_SHARE
        staff = staff_month(i)
        margin = cafe + extras - cogs - var_extras - fixed_nonstaff - staff
        cumulative += margin
        rows.append({
            "month": m.get("month"),
            "consumosDay": round(cons, 2),
            "cafeRevenue": round(cafe, 2),
            "extras": round(extras, 2),
            "cogs": round(cogs, 2),
            "varExtras": round(var_extras, 2),
            "fixed": round(fixed_nonstaff, 2),
            "staff": round(staff, 2),
            "margin": round(margin, 2),
            "cumulative": round(cumulative, 2),
        })
        if payback is None and cumulative >= 0:
            payback = i
    staff_last = staff_month(len(months))
    fixed_run = fixed_nonstaff + staff_last
    be = fixed_run / ((ticket - cogs_per_consumo) * days) if ticket > cogs_per_consumo else None
    margin_year = round(sum(r["margin"] for r in rows), 2)
    payback_extended = None
    if payback is None and cumulative < 0 and rows:
        tail = [r["margin"] for r in rows[-9:]]
        avg_tail = sum(tail) / len(tail)
        if avg_tail > 0:
            payback_extended = len(rows) + math.ceil(-cumulative / avg_tail)
    return {
        "id": sid,
        "label": label,
        "capex": capex,
        "opexRunRate": round(fixed_run, 2),
        "breakEvenConsumosDay": round(be, 1) if be else None,
        "marginYear1": margin_year,
        "avgMarginMonth": round(margin_year / len(rows), 2) if rows else None,
        "paybackMonth": payback,
        "paybackMonthExtended": payback_extended,
        "simplePaybackMonths": round(capex / (margin_year / len(rows)), 1) if margin_year > 0 else None,
        "endCumulative": round(cumulative, 2),
        "months": rows,
    }


def build_scenarios(plan, model, alternative, cogs_per_consumo):
    people = parse_workforce_people(plan)
    if not people:
        return {"assumptions": {}, "default": None, "list": []}
    block = people[0]  # 2026, ano 1
    all_staff = {
        "net": staff_totals(block, mode="net")["monthlyCost"],
        "employer": staff_totals(block, mode="employer")["monthlyCost"],
    }
    founders = {
        "net": staff_totals(block, FOUNDERS, mode="net")["monthlyCost"],
        "employer": staff_totals(block, FOUNDERS, mode="employer")["monthlyCost"],
    }
    premises = {p["label"]: p["value"] for p in model["premises"]}
    ticket = premises.get("Ticket Médio (Cafetaria & Pastelaria)") or 2.9
    days = premises.get("Dias de Operação / Mês") or 26.0
    extras = sum(v or 0 for k, v in premises.items() if k.startswith("Receita Mensal"))
    months = model["projection"]["months"]
    cogs = cogs_per_consumo

    capex_covilha = 62400.0
    fixed_nonstaff = 1850.0   # renda 750 + eletricidade 600 + fibra 180 + software 320
    insumos = 1800.0

    def staff_net(_i):
        return all_staff["net"]

    def staff_employer(_i):
        return all_staff["employer"]

    def staff_employer_ramp(i, ramp=3):
        return founders["employer"] if i <= ramp else all_staff["employer"]

    out = [
        scenario_calc(
            "sheet", "Sheet atual (líquidos, insumos fixos, 6 desde mês 1)",
            months, extras=extras, capex=capex_covilha,
            fixed_nonstaff=fixed_nonstaff + insumos, cogs_per_consumo=0.0,
            staff_month=staff_net, ticket=ticket, days=days,
        ),
        scenario_calc(
            "break-even-coerente",
            "Líquidos, mas insumos como custo variável (COGS da carta)",
            months, extras=extras, capex=capex_covilha,
            fixed_nonstaff=fixed_nonstaff, cogs_per_consumo=cogs,
            staff_month=staff_net, ticket=ticket, days=days,
        ),
        scenario_calc(
            "custo-empresa",
            "Custo empresa (TSU 23,75% + 13.º/14.º), 6 desde mês 1",
            months, extras=extras, capex=capex_covilha,
            fixed_nonstaff=fixed_nonstaff, cogs_per_consumo=cogs,
            staff_month=staff_employer, ticket=ticket, days=days,
        ),
        scenario_calc(
            "custo-empresa-rampa",
            "Custo empresa + rampa (só fundadores nos 3 primeiros meses)",
            months, extras=extras, capex=capex_covilha,
            fixed_nonstaff=fixed_nonstaff, cogs_per_consumo=cogs,
            staff_month=staff_employer_ramp, ticket=ticket, days=days,
        ),
    ]

    alt_months = alternative.get("projection", {}).get("months", [])
    if alt_months:
        out.append(scenario_calc(
            "alt-cafe-rampa",
            "Apenas Café & Leitura + rampa (CapEx 50.240 €)",
            alt_months, extras=600.0, capex=50240.0,
            fixed_nonstaff=fixed_nonstaff, cogs_per_consumo=cogs,
            staff_month=staff_employer_ramp, ticket=ticket, days=days,
        ))

    return {
        "assumptions": {
            "ticketMedio": ticket,
            "diasOperacaoMes": days,
            "extrasMes": extras,
            "extrasVarShare": EXTRAS_VAR_SHARE,
            "fixedNonStaff": fixed_nonstaff,
            "insumosFixos": insumos,
            "cogsPerConsumo": cogs,
            "tsu": TSU,
            "foundersCount": len(FOUNDERS),
            "foundersOnlyMonths": 3,
            "staffNet": all_staff["net"],
            "staffEmployer": all_staff["employer"],
            "foundersEmployer": founders["employer"],
            "capexCovilha": capex_covilha,
            "note": "Rampa: fundadores desde o mês 1; restantes 4 pessoas a partir do mês 4.",
        },
        "default": "custo-empresa-rampa",
        "list": out,
    }

def site_drift(sheet_model, scenarios):
    site_file = ROOT / "site-data.js"
    if not site_file.exists():
        return []
    text = site_file.read_text(encoding="utf-8")
    drift = []

    def site_number(key):
        m = re.search(rf"{key}:\s*\"€\s*([\d.\s]+)\"", text)
        if not m:
            return None
        # no site os milhares usam ponto ("€ 137.330")
        return float(m.group(1).replace(" ", "").replace(".", ""))

    default = next((s for s in scenarios["list"] if s["id"] == scenarios["default"]), None)
    months = sheet_model["projection"]["months"]
    rev_month = round(sum(m["totalRevenue"] or 0 for m in months) / len(months), 2) if months else None

    capex_site = site_number("capexTotal")
    if capex_site is not None and default:
        if abs(capex_site - 137330.0) < 1 and abs(capex_site - default["capex"]) > 1:
            drift.append({
                "field": "CapEx total",
                "site": capex_site,
                "sheet": default["capex"],
                "note": "site mostra o total Porto/Lisboa, mas OpEx e break-even do mesmo bloco são de Covilhã",
            })
        elif abs(capex_site - default["capex"]) > 1:
            drift.append({"field": "CapEx total", "site": capex_site, "sheet": default["capex"]})

    opex_site = site_number("opexMonth")
    if opex_site is not None and default and abs(opex_site - default["opexRunRate"]) > 50:
        drift.append({
            "field": "OpEx mensal",
            "site": opex_site,
            "sheet": default["opexRunRate"],
            "note": "cenário base: custo empresa + rampa de equipa",
        })

    rev_site = site_number("revenueMonth")
    if rev_site is not None and rev_month and abs(rev_site - rev_month) > 50:
        drift.append({"field": "Faturação mensal", "site": rev_site,
                      "sheet": rev_month, "note": "média da projeção de 12 meses"})

    if default:
        pb = default["paybackMonth"] or default["paybackMonthExtended"]
        m = re.search(r"payback:\s*\"([^\"]+)\"", text)
        site_pb = m.group(1) if m else None
        rng = [int(x) for x in re.findall(r"\d+", site_pb or "")]
        if pb and len(rng) == 2:
            if not (rng[0] <= pb <= rng[1]):
                drift.append({"field": "Payback (meses)", "site": site_pb, "sheet": pb})
        elif pb:
            drift.append({"field": "Payback (meses)", "site": site_pb, "sheet": pb})

        site_be = re.search(r"Break-Even Diário:.*?~(\d+)\s*clientes", text, re.S)
        site_be_v = int(site_be.group(1)) if site_be else None
        if site_be_v is not None and abs(site_be_v - default["breakEvenConsumosDay"]) > 5:
            drift.append({
                "field": "Break-even (consumos/dia)",
                "site": site_be_v,
                "sheet": default["breakEvenConsumosDay"],
                "note": "cenário base com custo empresa (site ignora TSU e 13.º/14.º)",
            })
    return drift


# ---------------------------------------------------------------- main
def main() -> int:
    src = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DATA / "expenses.xlsx"
    if not src.is_absolute():
        src = (ROOT / src).resolve()
    if not src.exists():
        print(f"Ficheiro não encontrado: {src}")
        return 2

    print(f"A ler: {src}")
    sheets = load_workbook(src)
    plan = sheets.get("Plan B")
    if plan is None:
        print("Folha 'Plan B' não encontrada.")
        return 2

    capex = parse_capex_scenarios(plan)
    capex["lotsDetail"] = parse_capex_lots(plan)

    for lot, detail in zip(capex["lots"], capex["lotsDetail"]):
        if detail["subtotal"] is not None and lot["porto"] is not None:
            if abs(detail["subtotal"] - lot["porto"]) > 0.01:
                warn(f"CapEx: '{lot['name']}' comparativo {lot['porto']} != detalhe {detail['subtotal']}")

    menu = parse_catalog(
        plan, "1. Carta de Cafetaria", ["Preço Médio", "Média:"],
        {"id": 0, "category": 1, "item": 2, "price": 3, "cost": 4, "spec": 5}, name_offset=2,
    )
    merch = parse_catalog(
        plan, "3. Linha Oficial de Merchandising", ["Preço Médio"],
        {"id": 0, "category": 1, "item": 2, "pvp": 3, "cost": 4, "spec": 5}, name_offset=2,
    )
    academy = parse_catalog(
        plan, "4. Academia Prática", ["Média por Módulo"],
        {"id": 0, "module": 1, "hours": 2, "capacity": 3, "cost": 4, "content": 5}, name_offset=1,
    )

    try:
        gr, gc = find(plan, "Preço Médio Geral")
        claimed = re.search(r"\((\d+)\s*itens", get(plan, gr, gc), re.I)
    except KeyError:
        claimed = None
    if claimed and int(claimed.group(1)) != len(menu):
        warn(f"Carta: tabela anuncia {claimed.group(1)} itens, extraídos {len(menu)}")
    missing_cost = [i["id"] for i in menu if i.get("cost") is None]
    if missing_cost:
        warn(f"Carta: itens sem custo de produção: {', '.join(missing_cost)}")

    model = {
        "premises": parse_premises(plan),
        "kpis": parse_kpis(plan, "2. KPIs de Break-Even", 51, 52, 53),
        "projection": parse_projection(plan, "3. Projeção Financeira", 47),
    }

    opex = parse_opex(plan)
    for i, block in enumerate(opex, 1):
        if block["total"] is not None:
            diff = round(block["total"] - block["linesSum"], 2)
            if abs(diff) > 0.01:
                warn(
                    f"OpEx bloco {i}: total {block['total']} - rubricas {block['linesSum']} = "
                    f"{diff} (provável custo de equipa não listado)"
                )

    workforce = parse_workforce(plan)
    for i, block in enumerate(workforce, 1):
        reported = block["reportedTotals"]["gross"]
        if reported is not None and abs(block["gross"] - reported) > 0.01:
            warn(f"Equipa bloco {i}: soma bruta {block['gross']} != total {reported}")

    locations = parse_locations(plan)
    for row in locations["rentAndWorks"]:
        if row["label"] is None and row["worksAvg"] is not None:
            warn("Localizações: linha de imóvel sem nome (apenas valores)")

    proj_total = (model["projection"]["total"] or {}).get("totalRevenue")
    kpi_year = next((k["value"] for k in model["kpis"]
                     if k["label"].lower().startswith("faturação anual")), None)
    if proj_total and kpi_year and abs(proj_total - kpi_year) > 1:
        warn(f"Projeção: soma anual {proj_total} != KPI anual {kpi_year}")

    competitors = parse_competitors(sheets.get("Concorrentes", []))
    if not competitors:
        warn("Folha 'Concorrentes': nenhuma loja reconhecida")

    costed = [i for i in menu if i.get("cost") is not None]
    cogs = round(sum(i["cost"] for i in costed) / len(costed), 4) if costed else 0.0
    insumos_budget = next((x["value"] for x in model["premises"]
                           if x["label"].startswith("Consumos / Dia")), None)
    if insumos_budget:
        implied = round(cogs * insumos_budget * 26, 2)
        if implied > 1800 * 1.1:
            warn(
                f"Insumos: orçamento mensal 1.800 € vs COGS implícito ~{implied} € "
                f"({insumos_budget:.0f} consumos/dia × € {cogs:.3f}) — orçamento de matéria-prima subestimado"
            )

    alternative = parse_alternative(plan)
    scenarios = build_scenarios(plan, model, alternative, cogs)

    payload = {
        "meta": {
            "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "sourceFile": src.name,
            "sheets": sorted(sheets.keys()),
            "currency": "EUR",
            "note": "Gerado por scripts/build_finance_data.py a partir do export da Google Sheet.",
        },
        "warnings": WARNINGS,
        "capex": capex,
        "opex": {"scenario": "Covilhã (UBI)", "blocks": opex},
        "workforce": workforce,
        "menu": {"items": menu, "count": len(menu)},
        "zones": parse_zones(plan),
        "merch": {"items": merch, "count": len(merch)},
        "academy": {"modules": academy, "count": len(academy)},
        "supplies": parse_supplies(plan),
        "model": model,
        "alternative": alternative,
        "scenarios": scenarios,
        "locations": locations,
        "competitors": competitors,
    }
    payload["siteDrift"] = site_drift(model, scenarios)

    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("\n--- RESUMO ---")
    print(f"CapEx: {len(capex['lots'])} lotes | total Porto {capex['total']['porto']} "
          f"| Covilhã {capex['total']['covilha']}")
    print(f"CapEx detalhe: {sum(l['itemCount'] for l in capex['lotsDetail'])} itens "
          f"em {len(capex['lotsDetail'])} lotes")
    print(f"Carta: {len(menu)} itens | Merch: {len(merch)} | Academia: {len(academy)} "
          f"| Zonas: {len(payload['zones'])}")
    print(f"Insumos: mensal {payload['supplies']['monthlyTotal']} "
          f"(desvio {payload['supplies']['deviation']})")
    print(f"Projeção: {len(model['projection']['months'])} meses | total {proj_total}")
    print(f"Concorrentes: {len(competitors)} lojas")
    print(f"OpEx: {[b['total'] for b in opex]} | Equipa: {[w['headcount'] for w in workforce]}")
    print("\n--- CENÁRIOS (CapEx Covilhã 62.400 €) ---")
    for s in scenarios["list"]:
        pb = s["paybackMonth"] or f"~{s['paybackMonthExtended']}" if (s["paybackMonth"] or s["paybackMonthExtended"]) else "—"
        print(f" {s['id']:<22} OpEx/mês {s['opexRunRate']:>8.2f} | BE {s['breakEvenConsumosDay']:>6.1f}/dia "
              f"| margem ano1 {s['marginYear1']:>10.2f} | payback mês {str(pb):>4} "
              f"| fim ano1 {s['endCumulative']:>10.2f}")
    if WARNINGS:
        print(f"\n--- AVISOS ({len(WARNINGS)}) ---")
        for w in WARNINGS:
            print(" ! " + w)
    if payload["siteDrift"]:
        print(f"\n--- DRIFT SITE vs SHEET ({len(payload['siteDrift'])}) ---")
        for d in payload["siteDrift"]:
            print(f" ~ {d['field']}: site={d['site']} sheet={d['sheet']} {d.get('note', '')}")
    print(f"\nOK -> {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
