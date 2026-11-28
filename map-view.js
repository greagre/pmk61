/* map-view.js v10 — рисование блок-схемы программы МК-61.
   Только картинка. Расчёт (участки, переходы, циклы) берёт из analyze61.js:
   an = { size, rows, blocks, edges, loops, warnings }
   rows[i]   = { addr, len, kind, text }
   blocks[i] = { n, start, end, fromIndex, toIndex }
   edges[i]  = { from, to, target, name, back, addr }

   Границы участка считаются по ПОСЛЕДНЕЙ ЗАНЯТОЙ ячейке, а не по адресу
   последней строки: участок с БП на адресе 02 подписывается 00–04.

   Что нового в v9:
   1) labelFromText(area, to) — подпись берётся из ПЕРВОЙ строки участка со
      стрелкой, просмотр с начала; служебные строки «адрес перехода» стрелки
      не содержат и просто пропускаются;
   2) у ребра хранятся два поля: name и text; на экран попадает text;
   3) поле name из analyze61 не выводится никогда (там встречаются искажённые
      имена вида «БП0» для F L0).

   Что нового в v10:
   4) ГЛАВНОЕ: прямые (вниз) и обратные (вверх) переходы рисуются в РАЗНЫХ
      колонках и с разными счётчиками полос. Раньше оба брали lane=0 и одну
      и ту же середину (y1+y2)/2 — две подписи попадали в одну точку и
      накладывались друг на друга («F L0» + «БП» читались как «БП0»);
   5) подпись рисуется с полупрозрачной подложкой: даже если линии сойдутся,
      текст остаётся читаемым;
   6) резерв справа увеличен, чтобы крайняя колонка подписей не обрезалась;
   7) version: 10, labelSource: 'text'. */
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  var ROW_H = 26;    /* высота строки листинга */
  var HEAD_H = 26;   /* заголовок участка */
  var PAD = 10;      /* поле внутри рамки */
  var GAP = 32;      /* промежуток между участками */
  var LOOP_W = 96;   /* вынос петли вправо (с запасом под подпись) */
  var MIN_W = 236;   /* минимальная ширина рамки */
  var LANE = 16;     /* шаг между параллельными переходами */
  var COL_DOWN = 22; /* первая колонка: переходы вниз */
  var COL_UP = 66;   /* вторая колонка: переходы вверх, отдельно от первых */
  var RIGHT_PAD = 78;/* резерв справа под подписи */

  function pad2(v) {
    v = String(v);
    return v.length < 2 ? '0' + v : v;
  }
  function num(v, d) {
    var n = Number(v);
    return (v === undefined || v === null || v === '' || isNaN(n)) ? d : n;
  }
  /* диапазон адресов: 00–04, а для одной ячейки — просто 00 */
  function rng(a, b) {
    a = num(a, 0);
    b = num(b, a);
    return (a === b) ? pad2(a) : pad2(a) + '\u2013' + pad2(b);
  }
  function el(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k) && attrs[k] !== undefined && attrs[k] !== null) {
          n.setAttribute(k, attrs[k]);
        }
      }
    }
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  function rowsOf(an) { return (an && an.rows) || []; }
  function blocksOf(an) { return (an && an.blocks) || []; }
  function edgesOf(an) { return (an && an.edges) || []; }

  function rowAddr(r) { return num(r && r.addr, 0); }
  function rowLen(r) { var n = num(r && r.len, 1); return n > 0 ? n : 1; }
  function rowText(r) { return String((r && r.text) || '\u2014'); }

  /* строки, относящиеся к участку */
  function rowsInBlock(an, b) {
    var rows = rowsOf(an);
    if (b && b.fromIndex !== undefined && b.toIndex !== undefined) {
      return rows.slice(b.fromIndex, b.toIndex + 1);
    }
    var s = num(b && b.start, 0);
    var e = num(b && b.end, s);
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var a = rowAddr(rows[i]);
      if (a >= s && a <= e) out.push(rows[i]);
    }
    return out;
  }

  /* последняя занятая ячейка участка с учётом длины трёхбайтных команд */
  function lastCell(an, b, list) {
    list = list || rowsInBlock(an, b);
    var best = num(b && b.start, 0);
    for (var i = 0; i < list.length; i++) {
      var last = rowAddr(list[i]) + rowLen(list[i]) - 1;
      if (last > best) best = last;
    }
    return best;
  }

  function rowByAddr(an, addr) {
    var rows = rowsOf(an);
    for (var i = 0; i < rows.length; i++) {
      if (rowAddr(rows[i]) === addr) return rows[i];
    }
    return null;
  }

  /* из «F x=0 → 05» делаем «F x=0» — цель уже нарисована стрелкой */
  function shortCommand(text) {
    var t = String(text === undefined || text === null ? '' : text);
    var i = t.indexOf('\u2192');
    if (i > 0) t = t.slice(0, i);
    return t.replace(/\s+/g, ' ').trim();
  }

  /* цель перехода из текста строки: «F x=0 → 05» → 5, «БП → 00» → 0 */
  function jumpTargetOf(text) {
    var t = String(text === undefined || text === null ? '' : text);
    var i = t.indexOf('\u2192');
    if (i < 0) return null;
    var m = t.slice(i + 1).match(/-?\d+/);
    if (!m) return null;
    var n = Number(m[0]);
    return isNaN(n) ? null : n;
  }

  /* НОВОЕ в v9: подпись из текста строки, просмотр С НАЧАЛА участка.
     Служебные строки («02–04 адрес перехода») стрелки не содержат, поэтому
     просто пропускаются и не могут сорвать поиск, как было при проходе
     с конца в v6–v8. */
  function labelFromText(area, to) {
    var list = (area && area.rows) ? area.rows : [];
    var want = num(to, -1);
    var i, tt;
    for (i = 0; i < list.length; i++) {
      tt = jumpTargetOf(rowText(list[i]));
      if (tt === null) continue;
      if (want < 0 || tt === want) return shortCommand(rowText(list[i]));
    }
    for (i = 0; i < list.length; i++) {
      if (jumpTargetOf(rowText(list[i])) !== null) return shortCommand(rowText(list[i]));
    }
    return null;
  }

  /* Строка участка, из которой выходит переход (совместимость с v8). */
  function sourceRow(area, e) {
    var list = (area && area.rows) ? area.rows : [];
    var target = num(e && e.target, -1);
    var i, tt;
    for (i = list.length - 1; i >= 0; i--) {
      tt = jumpTargetOf(rowText(list[i]));
      if (tt === null) continue;
      if (target < 0 || tt === target) return list[i];
    }
    for (i = list.length - 1; i >= 0; i--) {
      if (jumpTargetOf(rowText(list[i])) !== null) return list[i];
    }
    return null;
  }

  /* строка, из которой выходит переход с такой целью (по всей программе) */
  function findJumpRow(an, target, area) {
    var list = (area && area.rows) ? area.rows : rowsOf(an);
    var i, tt;
    for (i = 0; i < list.length; i++) {
      tt = jumpTargetOf(rowText(list[i]));
      if (tt === null) continue;
      if (target < 0 || tt === target) return list[i];
    }
    if (list !== rowsOf(an)) return findJumpRow(an, target, null);
    return null;
  }

  /* Подпись перехода. Порядок:
     1) labelFromText() — текст строки участка-источника (главный путь);
     2) строка по адресу ребра;
     3) переход по всей программе;
     4) «→ 05» — только цель.
     Поле name из analyze61 не используется НИКОГДА. */
  function edgeLabel(an, e, area) {
    var target = num(e && e.target, -1);
    var t = labelFromText(area, target);
    if (t) return t;
    if (e && e.addr !== undefined) {
      var byAddr = rowByAddr(an, num(e.addr, -1));
      if (byAddr && jumpTargetOf(rowText(byAddr)) !== null) {
        var tb = shortCommand(rowText(byAddr));
        if (tb) return tb;
      }
    }
    var r = findJumpRow(an, target, null);
    if (r) {
      var tr = shortCommand(rowText(r));
      if (tr && tr !== '\u2014') return tr;
    }
    if (target >= 0) return '\u2192 ' + pad2(target);
    return '\u043f\u0435\u0440\u0435\u0445\u043e\u0434';
  }

  function layout(an) {
    var blocks = blocksOf(an);
    var edges = edgesOf(an);
    var areas = [];
    var i;

    for (i = 0; i < blocks.length; i++) {
      var list = rowsInBlock(an, blocks[i]);
      var start = num(blocks[i] && blocks[i].start, list.length ? rowAddr(list[0]) : 0);
      areas.push({
        index: i,
        name: 'Участок ' + (i + 1),
        start: start,
        end: lastCell(an, blocks[i], list),
        rows: list,
        loops: [],
        outs: []
      });
    }

    for (i = 0; i < edges.length; i++) {
      var e = edges[i] || {};
      var f = num(e.from, NaN);
      var t = num(e.to, NaN);
      if (!areas[f]) continue;
      var back = !!e.back || (f === t);
      e._area = areas[f];
      var label = edgeLabel(an, e, areas[f]);
      var fromText = labelFromText(areas[f], num(e.target, -1));
      if (f === t) {
        areas[f].loops.push({ name: label, text: fromText || label, target: num(e.target, areas[f].start) });
      } else if (areas[t]) {
        areas[f].outs.push({ name: label, text: fromText || label, to: t, back: back });
      }
    }

    return areas;
  }

  /* строки для рисования: команда + при трёхбайтной команде — серая строка адреса */
  function areaLines(area) {
    var lines = [];
    for (var i = 0; i < area.rows.length; i++) {
      var r = area.rows[i];
      var ad = rowAddr(r);
      var len = rowLen(r);
      lines.push({ kind: 'cmd', addr: ad, last: ad + len - 1, len: len, text: rowText(r) });
      if (len > 1) {
        var has = false;
        for (var k = 0; k < area.rows.length; k++) {
          if (rowAddr(area.rows[k]) === ad + 1) has = true;
        }
        if (!has) lines.push({ kind: 'addr', addr: ad + 1, last: ad + len - 1 });
      }
    }
    return lines;
  }

  function drawArea(svg, area, x, y, w, opts) {
    var g = el('g', { 'class': 'area' });
    var lines = areaLines(area);
    var h = HEAD_H + PAD + lines.length * ROW_H + PAD / 2;

    g.appendChild(el('rect', {
      x: x, y: y, width: w, height: h, rx: 10, ry: 10,
      fill: opts.areaFill, stroke: opts.areaStroke, 'stroke-width': 2
    }));

    g.appendChild(el('text', {
      x: x + PAD, y: y + 18, 'font-size': 13, 'font-weight': 700, fill: opts.titleColor
    }, area.name + ' · ' + rng(area.start, area.end)));

    var ty = y + HEAD_H;
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      ty += ROW_H;
      if (ln.kind === 'addr') {
        g.appendChild(el('text', {
          x: x + PAD + 34, y: ty - 7, 'font-size': 12, fill: opts.mutedColor
        }, rng(ln.addr, ln.last) + '  \u0430\u0434\u0440\u0435\u0441 \u043f\u0435\u0440\u0435\u0445\u043e\u0434\u0430'));
        continue;
      }
      g.appendChild(el('text', {
        x: x + PAD, y: ty - 7, 'font-size': 13, fill: opts.mutedColor,
        'font-family': 'ui-monospace, Menlo, Consolas, monospace'
      }, pad2(ln.addr)));
      g.appendChild(el('text', {
        x: x + PAD + 34, y: ty - 7, 'font-size': 13, fill: opts.textColor
      }, ln.text));
      if (ln.len > 1) {
        g.appendChild(el('text', {
          x: x + PAD + 34, y: ty + 7, 'font-size': 11, fill: opts.mutedColor
        }, '(' + rng(ln.addr, ln.last) + ')'));
      }
    }

    /* петля назад — справа от рамки */
    for (var L = 0; L < area.loops.length; L++) {
      var ax = x + w;
      var off = L * 18;
      var ay = y + h - 14;
      var by = y + 14 + off;
      var loopW = LOOP_W - off;
      var path = 'M' + ax + ',' + ay + ' H' + (ax + loopW) + ' V' + by + ' H' + (ax + 8);
      g.appendChild(el('path', { d: path, fill: 'none', stroke: opts.loopColor, 'stroke-width': 2 }));
      g.appendChild(el('polygon', {
        points: (ax + 8) + ',' + by + ' ' + (ax + 18) + ',' + (by - 5) + ' ' + (ax + 18) + ',' + (by + 5),
        fill: opts.loopColor
      }));
      var lt = '\u21ba ' + (area.loops[L].text || area.loops[L].name) + ' \u2192 ' + pad2(area.loops[L].target);
      g.appendChild(el('rect', {
        x: ax + 3, y: (ay + by) / 2 - 7, width: lt.length * 6.2 + 6, height: 14, rx: 4,
        fill: opts.areaFill, 'fill-opacity': 0.92
      }));
      g.appendChild(el('text', {
        x: ax + 6, y: (ay + by) / 2 + 4, 'font-size': 11, fill: opts.loopColor
      }, lt));
    }

    area._x = x; area._y = y; area._w = w; area._h = h;
    svg.appendChild(g);
    return h;
  }

  /* Подписи прямых и обратных переходов в РАЗНЫХ колонках (v10).
     Раньше у прямого и обратного ребра совпадали и lane, и середина
     (y1+y2)/2 — две подписи ложились в одну точку и накладывались. */
  function drawOuts(svg, areas, opts) {
    var lanesDown = 0;
    var lanesUp = 0;
    for (var i = 0; i < areas.length; i++) {
      var from = areas[i];
      for (var k = 0; k < from.outs.length; k++) {
        var out = from.outs[k];
        var to = areas[out.to];
        if (!to || to._y === undefined) continue;
        var down = to._y > from._y;
        var lane = down ? lanesDown++ : lanesUp++;
        var col = down ? COL_DOWN : COL_UP;
        var y1 = down ? from._y + from._h - 12 : from._y + 12;
        var y2 = down ? to._y + 12 : to._y + to._h - 12;
        var x1 = from._x + from._w;
        var x2 = to._x + to._w;
        var xm = Math.max(x1, x2) + col + lane * LANE;
        var d = 'M' + x1 + ',' + y1 + ' H' + xm + ' V' + y2 + ' H' + (x2 + 12);
        svg.appendChild(el('path', { d: d, fill: 'none', stroke: opts.arrowColor, 'stroke-width': 2 }));
        svg.appendChild(el('polygon', {
          points: (x2 + 12) + ',' + y2 + ' ' + (x2 + 2) + ',' + (y2 - 5) + ' ' + (x2 + 2) + ',' + (y2 + 5),
          fill: opts.arrowColor
        }));
        var cap = (down ? '\u2193 ' : '\u2191 ') + (out.text || out.name);
        var ly = (y1 + y2) / 2 + 4 + (down ? 0 : 0);
        svg.appendChild(el('rect', {
          x: xm + 1, y: ly - 11, width: cap.length * 6.2 + 6, height: 15, rx: 4,
          fill: opts.areaFill, 'fill-opacity': 0.92
        }));
        svg.appendChild(el('text', {
          x: xm + 4, y: ly, 'font-size': 11, fill: opts.arrowColor
        }, cap));
      }
    }
  }

  function render(container, an, options) {
    var opts = {
      areaFill: '#ffffff', areaStroke: '#cfd4dc', titleColor: '#5b6270',
      textColor: '#1c1f24', mutedColor: '#9aa1ad', loopColor: '#d97a10',
      arrowColor: '#2f6fed', width: 0
    };
    if (options) {
      for (var k in options) if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];
    }

    container.classList.add('notranslate');
    container.setAttribute('translate', 'no');

    while (container.firstChild) container.removeChild(container.firstChild);

    var areas = layout(an);
    var text = mermaid(an);
    if (!areas.length) {
      var empty = document.createElement('div');
      empty.className = 'msg';
      empty.textContent = '\u0423\u0447\u0430\u0441\u0442\u043a\u043e\u0432 \u043d\u0435\u0442.';
      container.appendChild(empty);
      return { areas: areas, mermaid: text };
    }

    var avail = num(opts.width, 0) || (container.clientWidth || 320);
    var w = Math.max(MIN_W, avail - LOOP_W - 34);
    var svg = el('svg', {
      xmlns: NS, 'class': 'map notranslate', 'translate': 'no',
      preserveAspectRatio: 'xMinYMin meet'
    });

    var y = 14;
    for (var i = 0; i < areas.length; i++) {
      var h = drawArea(svg, areas[i], 14, y, w, opts);
      y += h + GAP;
    }
    drawOuts(svg, areas, opts);

    svg.setAttribute('viewBox', '0 0 ' + (14 + w + LOOP_W + RIGHT_PAD) + ' ' + (y - GAP + 14));
    svg.setAttribute('width', '100%');
    svg.style.display = 'block';
    container.appendChild(svg);
    return { areas: areas, mermaid: text };
  }

  /* Текст графа. Собирается из layout(), поэтому диапазоны всегда совпадают
     с рамками на схеме: 00–02 для F x=0, 05–07 для БП. */
  function mermaid(an) {
    var areas = layout(an);
    var lines = ['graph TD'];
    if (!areas.length) return lines.join('\n');
    var i, k;
    for (i = 0; i < areas.length; i++) {
      var a = areas[i];
      var parts = [];
      for (k = 0; k < a.rows.length; k++) parts.push(shortCommand(rowText(a.rows[k])));
      var cap = rng(a.start, a.end) + ': ' + (parts.join(', ') || '\u2014');
      if (cap.length > 52) cap = cap.slice(0, 51) + '\u2026';
      lines.push('  B' + i + '["' + cap.replace(/"/g, '') + '"]');
    }
    for (i = 0; i < areas.length; i++) {
      for (k = 0; k < areas[i].loops.length; k++) {
        var lp = areas[i].loops[k];
        var lname = String(lp.text || lp.name || '').replace(/"/g, '');
        var ltail = lname ? lname + ' \u2192 ' + pad2(lp.target) : '\u2192 ' + pad2(lp.target);
        lines.push('  B' + i + ' -->|' + ltail + '| B' + i);
      }
      for (k = 0; k < areas[i].outs.length; k++) {
        var o = areas[i].outs[k];
        var tail = String(o.text || o.name).replace(/"/g, '');
        lines.push('  B' + i + ' -->|' + tail + '| B' + o.to);
      }
    }
    return lines.join('\n');
  }

  global.MKMap = {
    render: render,
    layout: layout,
    mermaid: mermaid,
    edgeLabel: edgeLabel,
    labelFromText: labelFromText,
    sourceRow: sourceRow,
    shortCommand: shortCommand,
    jumpTargetOf: jumpTargetOf,
    findJumpRow: findJumpRow,
    lastCell: lastCell,
    rng: rng,
    labelSource: 'text',
    version: 10
  };
})(typeof window !== 'undefined' ? window : this);
