/**
 * PLAN B — Google Sheet sync (Web App)
 *
 * Instalação (na Google Sheet):
 * 1. Extensões → Apps Script
 * 2. Cola este ficheiro (substitui o Code.gs)
 * 3. Implementar → Nova implementação → Tipo: Aplicação Web
 *    - Executar como: Eu
 *    - Quem tem acesso: Qualquer pessoa
 * 4. Copia o URL que termina em /exec e cola no editor (separador Publicar).
 *
 * O editor envia: { type: "planb_finance_sync", finance: <finance-data.json> }
 * Este script atualiza (por cabeçalho, não por posição fixa):
 *  - CapEx: "Comparativo de despesa de capital..." (colunas Covilhã / Porto ou Lisboa)
 *  - OpEx: bloco "Rubrica de Custo" (primeiro bloco = 2026)
 *  - Premissas: "1. Premissas Operacionais" (coluna Valor)
 *
 * Seguro para re-executar. Não apaga linhas que não reconhece.
 */

function doPost(e) {
  try {
    var body = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(body);
    if (payload.type !== 'planb_finance_sync' || !payload.finance) {
      return json_({ ok: false, error: 'payload inválido (esperado type=planb_finance_sync)' });
    }
    var finance = payload.finance;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('Plan B') || ss.getSheets()[0];

    var updated = [];
    updated = updated.concat(updateCapex_(sheet, finance));
    updated = updated.concat(updateOpex_(sheet, finance));
    updated = updated.concat(updatePremises_(sheet, finance));
    updated.push(setMeta_(sheet, finance));

    return json_({ ok: true, updated: updated.filter(Boolean), at: new Date().toISOString() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.stack || err) });
  }
}

function doGet() {
  return json_({ ok: true, service: 'planb_sheet_sync', hint: 'POST finance-data.json here' });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function findRow_(sheet, needle, col) {
  var values = sheet.getDataRange().getValues();
  var n = String(needle).toLowerCase();
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    var cols = col ? [col - 1] : row.map(function(_, i){ return i; });
    for (var k = 0; k < cols.length; k++) {
      var c = cols[k];
      var v = row[c];
      if (v && String(v).toLowerCase().indexOf(n) !== -1) return r + 1; // 1-based
    }
  }
  return null;
}

function headerCols_(sheet, headerRow) {
  var last = sheet.getLastColumn();
  var headers = sheet.getRange(headerRow, 1, 1, last).getValues()[0];
  var map = {};
  headers.forEach(function(h, i) {
    var key = String(h || '').trim().toLowerCase();
    if (key) map[key] = i + 1;
  });
  return map;
}

function colByIncludes_(map, needle) {
  var n = needle.toLowerCase();
  for (var k in map) if (k.indexOf(n) !== -1) return map[k];
  return null;
}

function updateCapex_(sheet, finance) {
  var lots = (finance.capex && finance.capex.lots) || [];
  var cont = (finance.capex && finance.capex.contingency) || null;
  var total = (finance.capex && finance.capex.total) || null;
  if (!lots.length) return [];

  var anchor = findRow_(sheet, 'Lote de Investimento');
  if (!anchor) anchor = findRow_(sheet, 'Comparativo de despesa de capital');
  if (!anchor) return ['capex: âncora não encontrada'];
  // if the anchor is the title row, header is next
  var headerRow = anchor;
  var probe = String(sheet.getRange(anchor, 1).getValue() || '').toLowerCase();
  if (probe.indexOf('lote de investimento') === -1) headerRow = anchor + 1;

  var cols = headerCols_(sheet, headerRow);
  var nameCol = colByIncludes_(cols, 'lote') || 1;
  var covCol = colByIncludes_(cols, 'covil');
  var portoCol = colByIncludes_(cols, 'porto') || colByIncludes_(cols, 'lisboa');
  var notesCol = colByIncludes_(cols, 'nota') || colByIncludes_(cols, 'observ');
  if (!covCol || !portoCol) return ['capex: colunas Covilhã/Porto não encontradas'];

  var out = [];
  var row = headerRow + 1;
  var max = headerRow + 60;
  // build lookup by normalized name
  var byName = {};
  lots.forEach(function(l){ byName[norm_(l.name)] = l; });

  while (row <= max) {
    var name = String(sheet.getRange(row, nameCol).getValue() || '').trim();
    if (!name) { row++; continue; }
    var low = name.toLowerCase();
    if (low.indexOf('total geral') !== -1) {
      if (total) {
        sheet.getRange(row, covCol).setValue(total.covilha);
        sheet.getRange(row, portoCol).setValue(total.porto);
        out.push('capex: total');
      }
      break;
    }
    if (low.indexOf('subtotal') !== -1) { row++; continue; }
    if (low.indexOf('conting') !== -1 || low.indexOf('reserva') !== -1) {
      if (cont) {
        sheet.getRange(row, covCol).setValue(cont.covilha);
        sheet.getRange(row, portoCol).setValue(cont.porto);
        out.push('capex: contingência');
      }
      row++; continue;
    }
    var match = byName[norm_(name)] || matchLot_(lots, name);
    if (match) {
      sheet.getRange(row, covCol).setValue(match.covilha);
      sheet.getRange(row, portoCol).setValue(match.porto);
      if (notesCol && match.notes) sheet.getRange(row, notesCol).setValue(match.notes);
      out.push('capex: ' + name);
    }
    row++;
  }
  return out;
}

function matchLot_(lots, name) {
  var n = norm_(name);
  for (var i = 0; i < lots.length; i++) {
    var ln = norm_(lots[i].name);
    if (ln === n) return lots[i];
    // match by leading "1." / "lote 1"
    var a = (n.match(/^(\d+)/) || [])[1];
    var b = (ln.match(/^(\d+)/) || [])[1];
    if (a && b && a === b) return lots[i];
  }
  return null;
}

function updateOpex_(sheet, finance) {
  var block = finance.opex && finance.opex.blocks && finance.opex.blocks[0];
  if (!block || !block.lines || !block.lines.length) return [];
  var header = findRow_(sheet, 'Rubrica de Custo', 20); // col T = 20 in our sheet
  if (!header) header = findRow_(sheet, 'Rubrica de Custo');
  if (!header) return ['opex: âncora não encontrada'];
  var labelCol = 20; // T
  var valueCol = 21; // U
  // detect actual columns by reading header row
  var last = sheet.getLastColumn();
  var headers = sheet.getRange(header, 1, 1, last).getValues()[0];
  for (var i = 0; i < headers.length; i++) {
    var h = String(headers[i] || '').toLowerCase();
    if (h.indexOf('rubrica') !== -1) labelCol = i + 1;
    if (h.indexOf('valor') !== -1 || h.indexOf('mensal') !== -1) valueCol = i + 1;
  }
  var byName = {};
  block.lines.forEach(function(l){ byName[norm_(l.label)] = l; });
  var out = [];
  var row = header + 1;
  while (row < header + 40) {
    var name = String(sheet.getRange(row, labelCol).getValue() || '').trim();
    if (!name) break;
    if (name.toLowerCase().indexOf('total') !== -1) {
      sheet.getRange(row, valueCol).setValue(block.total != null ? block.total : block.linesSum);
      out.push('opex: total');
      break;
    }
    var match = byName[norm_(name)];
    if (match) {
      sheet.getRange(row, valueCol).setValue(match.value);
      out.push('opex: ' + name);
    }
    row++;
  }
  return out;
}

function updatePremises_(sheet, finance) {
  var premises = (finance.model && finance.model.premises) || [];
  if (!premises.length) return [];
  var anchor = findRow_(sheet, '1. Premissas Operacionais');
  if (!anchor) anchor = findRow_(sheet, 'Premissas Operacionais');
  if (!anchor) return ['premissas: âncora não encontrada'];
  // find header row (next row containing "Parâmetro")
  var headerRow = anchor + 1;
  for (var r = anchor; r < anchor + 5; r++) {
    var v = String(sheet.getRange(r, 48).getValue() || '').toLowerCase();
    if (v.indexOf('par') !== -1) { headerRow = r; break; }
  }
  var labelCol = 48; // AV
  var valueCol = 49; // AW
  var byName = {};
  premises.forEach(function(p){ byName[norm_(p.label)] = p; });
  var out = [];
  var row = headerRow + 1;
  while (row < headerRow + 40) {
    var name = String(sheet.getRange(row, labelCol).getValue() || '').trim();
    if (!name) break;
    var match = byName[norm_(name)];
    if (match && match.value != null && match.value !== '') {
      sheet.getRange(row, valueCol).setValue(match.value);
      out.push('premissa: ' + name);
    }
    row++;
  }
  return out;
}

function setMeta_(sheet, finance) {
  // write a small sync stamp to a named note-like cell if it exists; otherwise no-op.
  try {
    var anchor = findRow_(sheet, '1. Premissas Operacionais');
    if (!anchor) return null;
    // put stamp in the note of the anchor cell
    var cell = sheet.getRange(anchor, 48);
    var stamp = 'Sync editor: ' + new Date().toISOString() + ' (fonte: finance-data.json)';
    cell.setNote(stamp);
    return 'meta: nota de sync';
  } catch (e) {
    return null;
  }
}

function norm_(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[áàâã]/g,'a').replace(/[éê]/g,'e').replace(/[í]/g,'i')
    .replace(/[óôõ]/g,'o').replace(/[ú]/g,'u').replace(/[ç]/g,'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
