/* map-view.js v11 — рисование блок-схемы программы МК-61.
   Только картинка. Расчёт (участки, переходы, циклы) берёт из analyze61.js:
   an = { size, rows, blocks, edges, loops, warnings }
   rows[i]   = { addr, len, kind, text }
   blocks[i] = { n, start, end, fromIndex, toIndex }
   edges[i]  = { from, to, target, name, back, addr }

   Границы участка считаются по ПОСЛЕДНЕЙ ЗАНЯТОЙ ячейке, а не по адресу
   последней строки: участок с БП на адресе 02 подписывается 00–04.

   Что нового в v3:
   1) подпись на стрелке берётся из ТЕКСТА строки, а не из name;
   2) mermaid собирается тем же layout(), что и картинка;
   3) render() возвращает готовый текст mermaid;
   4) справа оставлен запас под длинную подпись петли.

   Что нового в v4:
   5) участок из одной ячейки подписывается «00», а не «00–00».

   Что нового в v5:
   6) строка-источник перехода ищется тремя способами: по addr, по цели
      внутри участка и по цели во всей программе;
   7) version: 5 — видно в подвале страницы.

   Что нового в v6:
   8) поле name из analyze61 БОЛЬШЕ НЕ ИСПОЛЬЗУЕТСЯ для подписи;
   9) sourceRow(): строка ищется назад по участку, начиная с последней;
  10) version: 6.

   Что нового в v7:
  11) схема помечена translate="no" и классом notranslate;
  12) петля в графе подписана командой программы: «БП → 00»;
  13) version: 7.

   Что нового в v8:
  14) version: 8 — метка нужна, чтобы отличить свежий файл от копии из
      кэша браузера. Теперь страница запрашивает файл с меткой времени.

   Что нового в v9:
  15) labelFromText(): подпись берётся из ПЕРВОЙ строки участка со стрелкой;
  16) name из analyze61 не попадает на экран ни при каких условиях;
  17) у ребра два поля: name и text; рисуется text;
  18) labelSource: 'text' — видно, откуда взята подпись;
  19) version: 9.

   Что нового в v10:
  20) прямые и обратные переходы идут в РАЗНЫХ колонках (COL_DOWN, COL_UP):
      раньше у обоих был lane 0 и одинаковая середина, из-за чего подписи
      «F L0» и «БП» ложились друг на друга и читались как «БП0»;
  21) отдельные счётчики полос для прямых и обратных стрелок;
  22) под подписью рисуется полупрозрачная подложка;
  23) version: 10.

   Что нового в v11:
  24) связи «дальше» (fall-through): если последняя команда участка не
      безусловный переход, не К БП и не С/П, рисуется пунктирная стрелка
      к следующему участку. Из-за их отсутствия участок 03–04 («1, 2»)
      висел на схеме островом без единой связи;
  25) у обратного перехода к подписи добавлена цель: «БП → 00»;
  26) в mermaid связь «дальше» выводится как B0 -->|дальше| B1;
  27) version: 11. */
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  var ROW_H = 26;    /* высота строки листинга */
  var HEAD_H = 26;   /* заголовок участка */
  var PAD = 10;      /* поле внутри рамки */
  var GAP = 32;      /* промежуток между участками */
  var LOOP_W = 96;   /* вынос петли вправо (с запасом под запись) */
  var MIN_W = 236;   /* минимальная ширина рамки */
  var COL_DOWN = 22; /* колонка прямых переходов */
  var COL_UP = 66;   /* колонка обратных переходов */
  var LANE = 16;     /* расстояние между полосами внутри колонки */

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

  /* Подпись берётся из ТЕКСТА строки участка: первая строка со стрелкой,
     у которой совпадает цель. Служебные строки «адрес перехода» стрелки
     не содержат и потому поиск не сбивают. */
  function labelFromText(area, to) {
    var list = (area && area.rows) ? area.rows : [];
    var i, t, k, dest;
    for (i = 0; i < list.length; i++) {
      t = rowText(list[i]);
      k = t.indexOf('\u2192');
      if (k < 0) continue;
      dest = t.slice(k + 1).trim().split(/\s+/)[0];
      if (to < 0 || dest === pad2(to) || dest === String(to)) return shortCommand(t);
    }
    return null;
  }

  /* Строка участка, из которой выходит переход.
     Идём НАЗАД от конца участка: переход почти всегда в последней строке.
     Сначала ищем строку с нужной целью, потом — любую со стрелкой. */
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
     1) labelFromText() — первая строка участка со стрелкой;
     2) sourceRow() — последняя строка участка-источника со стрелкой;
     3) findJumpRow() по всей программе;
     4) «→ 05» — только цель.
     Поле name из analyze61 не используется: в нём встречаются
     искажённые имена вида «Б∨=0» вместо «F x=0» и «БП0» вместо «F L0». */
  function edgeLabel(an, e, area) {
    var target = num(e && e.target, -1);
    var fromText = labelFromText(area, target);
    if (fromText) return fromText;

    var r = sourceRow(area, e);
    if (!r && e && e.addr !== undefined) {
      var byAddr = rowByAddr(an, num(e.addr, -1));
      if (byAddr && jumpTargetOf(rowText(byAddr)) !== null) r = byAddr;
    }
    if (!r) r = findJumpRow(an, target, null);
    if (r) {
      var t = shortCommand(rowText(r));
      if (t && t !== '\u2014' && t !== '') return t;
    }
    if (target >= 0) return '\u2192 ' + pad2(target);
    return '\u043f\u0435\u0440\u0435\u0445\u043e\u0434';
  }

  /* последняя команда участка — по ней решается, есть ли путь «дальше» */
  function lastCommandOf(area) {
    var list = (area && area.rows) ? area.rows : [];
    if (!list.length) return '';
    return shortCommand(rowText(list[list.length - 1]));
  }

  /* управление не проваливается дальше после безусловного перехода и остановки */
  function isTerminal(text) {
    var c = String(text || '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!c) return true;
    if (/^\u0411\u041f/.test(c)) return true;          /* БП */
    if (/^\u041a ?\u0411\u041f/.test(c)) return true;   /* К БП */
    if (c.indexOf('\u0421/\u041f') >= 0) return true;   /* С/П */
    if (c.indexOf('\u0421\u0422\u041e\u041f') >= 0) return true; /* СТОП */
    return false;
  }

  function layout(an) {
    var blocks = blocksOf(an);
    var edges = edgesOf(an);
    var areas = [];
    var i, k;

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
      var target = num(e.target, -1);
      var text = labelFromText(areas[f], target);
      var label = edgeLabel(an, e, areas[f]);
      if (f === t) {
        areas[f].loops.push({
          name: label,
          text: text || label,
          target: num(e.target, areas[f].start)
        });
      } else if (areas[t]) {
        areas[f].outs.push({
          name: label,
          text: text || label,
          to: t,
          back: back,
          target: target
        });
      }
    }

    /* связи «дальше»: выполнив участок, программа идёт в следующий,
       если последняя команда не безусловный переход и не остановка.
       Без них участок 03–04 («1, 2») висел на схеме без единой связи. */
    for (i = 0; i < areas.length; i++) {
      var next = i + 1;
      if (!areas[next]) continue;
      var has = false;
      for (k = 0; k < areas[i].outs.length; k++) {
        if (areas[i].outs[k].to === next) has = true;
      }
      if (has) continue;
      if (isTerminal(lastCommandOf(areas[i]))) continue;
      areas[i].outs.push({
        name: '\u0434\u0430\u043b\u044c\u0448\u0435',
        text: '\u0434\u0430\u043b\u044c\u0448\u0435',
        to: next,
        back: false,
        dash: true,
        target: num(areas[next].start, -1)
      });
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
    }, area.name + ' \u00b7 ' + rng(area.start, area.end)));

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
      g.appendChild(el('text', {
        x: ax + 6, y: (ay + by) / 2 + 4, 'font-size': 11, fill: opts.loopColor
      }, '\u21ba ' + area.loops[L].name + ' \u2192 ' + pad2(area.loops[L].target)));
    }

    area._x = x; area._y = y; area._w = w; area._h = h;
    svg.appendChild(g);
    return h;
  }

  function drawOuts(svg, areas, opts) {
    var laneDown = 0;
    var laneUp = 0;
    for (var i = 0; i < areas.length; i++) {
      var from = areas[i];
      for (var k = 0; k < from.outs.length; k++) {
        var out = from.outs[k];
        var to = areas[out.to];
        if (!to || to._y === undefined) continue;
        var down = to._y > from._y;

        /* прямые и обратные переходы — в разных колонках, иначе их подписи
           ложатся в одну точку (так «F L0» и «БП» слипались в «БП0») */
        var lane = down ? laneDown++ : laneUp++;
        var col = down ? COL_DOWN : COL_UP;

        var y1 = down ? from._y + from._h - 12 : from._y + 12;
        var y2 = down ? to._y + 12 : to._y + to._h - 12;
        var x1 = from._x + from._w;
        var x2 = to._x + to._w;
        var xm = Math.max(x1, x2) + col + lane * LANE;
        var d = 'M' + x1 + ',' + y1 + ' H' + xm + ' V' + y2 + ' H' + (x2 + 12);

        svg.appendChild(el('path', {
          d: d, fill: 'none', stroke: opts.arrowColor, 'stroke-width': 2,
          'stroke-dasharray': out.dash ? '5 4' : null
        }));
        svg.appendChild(el('polygon', {
          points: (x2 + 12) + ',' + y2 + ' ' + (x2 + 2) + ',' + (y2 - 5) + ' ' + (x2 + 2) + ',' + (y2 + 5),
          fill: opts.arrowColor
        }));

        var cap = out.text || out.name || '';
        if (out.back && out.target >= 0 && cap.indexOf('\u2192') < 0) {
          cap = cap + ' \u2192 ' + pad2(out.target);
        }
        var caption = (down ? '\u2193 ' : '\u2191 ') + cap;
        var tx = xm + 4;
        var ty = (y1 + y2) / 2 + 4;
        svg.appendChild(el('rect', {
          x: tx - 4, y: ty - 12, width: caption.length * 6.6 + 8, height: 15, rx: 4,
          fill: opts.labelBg || '#ffffff', opacity: 0.88
        }));
        svg.appendChild(el('text', {
          x: tx, y: ty, 'font-size': 11, fill: opts.arrowColor
        }, caption));
      }
    }
  }

  function render(container, an, options) {
    var opts = {
      areaFill: '#ffffff', areaStroke: '#cfd4dc', titleColor: '#5b6270',
      textColor: '#1c1f24', mutedColor: '#9aa1ad', loopColor: '#d97a10',
      arrowColor: '#2f6fed', labelBg: '#ffffff', width: 0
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

    svg.setAttribute('viewBox', '0 0 ' + (14 + w + LOOP_W + 96) + ' ' + (y - GAP + 14));
    svg.setAttribute('width', '100%');
    svg.style.display = 'block';
    container.appendChild(svg);
    return { areas: areas, mermaid: text };
  }

  /* Текст графа. Собирается из layout(), поэтому диапазоны и связи всегда
     совпадают с рамками на схеме. */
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
        var lname = String(areas[i].loops[k].name || '').replace(/"/g, '');
        var ltail = lname ? lname + ' \u2192 ' + pad2(areas[i].loops[k].target) : '\u2192 ' + pad2(areas[i].loops[k].target);
        lines.push('  B' + i + ' -->|' + ltail + '| B' + i);
      }
      for (k = 0; k < areas[i].outs.length; k++) {
        var o = areas[i].outs[k];
        var ocap = String(o.text || o.name || '').replace(/"/g, '');
        lines.push('  B' + i + ' -->|' + ocap + '| B' + o.to);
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
    isTerminal: isTerminal,
    rng: rng,
    labelSource: 'text',
    version: 11
  };
})(typeof window !== 'undefined' ? window : this);
