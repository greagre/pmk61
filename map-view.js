/* map-view.js v14 — рисование блок-схемы программы МК-61.
   Только картинка. Расчёт (участки, переходы, циклы) берёт из analyze61.js:
   an = { size, rows, blocks, edges, loops, warnings }
   rows[i]   = { addr, len, kind, text }
   blocks[i] = { n, start, end, fromIndex, toIndex }
   edges[i]  = { from, to, target, name, back, addr }

   Границы участка считаются по ПОСЛЕДНЕЙ ЗАНЯТОЙ ячейке, а не по адресу
   последней строки: участок с БП на адресе 02 подписывается 00–04.

   История:
   v3  подпись стрелки из текста строки; mermaid из того же layout().
   v4  участок из одной ячейки подписывается «06», а не «06–06».
   v5  строка-источник перехода ищется по addr, по цели в участке, по цели
       во всей программе.
   v6  поле name из analyze61 не используется для подписи.
   v7  схема помечена translate="no"; петля подписана командой.
   v8  метка времени в запросе файла — против кэша браузера.
   v9  labelFromText(): просмотр строк участка С НАЧАЛА; подпись берётся
       только из текста, name на экран не попадает.
   v10 прямые и обратные переходы разведены по колонкам COL_DOWN/COL_UP
       (подписи «F L0» и «БП» накладывались друг на друга и читались
       как «БП0»).
   v11 пунктирные связи «дальше» к следующему участку; у обратного
       перехода подписывается цель: «БП → 00».
   v12 УБРАНА подложка под подписями: белый прямоугольник был шире текста
       и накрывал соседнюю подпись, из-за чего текст выглядел выцветшим.
       Колонки разнесены сильнее (22 и 84). В mermaid снова выводятся
       обратные переходы: в v11 они терялись при добавлении «дальше».
   v13 ИСПРАВЛЕНО НАПРАВЛЕНИЕ ОСТРИЯ в drawOuts. Линия приходит к блоку
       слева направо (от колонки xm назад к x2), а вершина треугольника
       стояла в x2+12, то есть ПРАВЕЕ основания x2+2 — остриё смотрело
       навстречу линии, от блока. Теперь вершина в x2 (край рамки блока),
       основание в x2+10, линия заканчивается в x2+10 и не заходит под
       треугольник. Петли в drawArea не менялись — там направление было
       верным.
   v14 ИСПРАВЛЕН МАРШРУТ СВЯЗИ «ДАЛЬШЕ». В v13 остриё стало верным, но
       линия по-прежнему обходила блок справа и втыкалась в правую грань:
       блоки выровнены по левому краю и одинаковы по ширине, поэтому
       x1 === x2 и обход был лишним. Теперь пунктир «дальше» идёт
       вертикально от нижней грани источника в верхнюю грань цели по
       центру и подписан «↓ дальше» сбоку от линии. Колонки
       COL_DOWN/COL_UP остаются для настоящих переходов (БП, F x=0,
       F L0), где боковой обход оправдан. */

(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  var ROW_H = 26;      /* высота строки листинга */
  var HEAD_H = 26;     /* заголовок участка */
  var PAD = 10;        /* поле внутри рамки */
  var GAP = 32;        /* промежуток между участками */
  var LOOP_W = 96;     /* вынос петли вправо */
  var MIN_W = 236;     /* минимальная ширина рамки */
  var COL_DOWN = 22;   /* колонка прямых переходов */
  var COL_UP = 84;     /* колонка обратных переходов — дальше, чтобы подписи не слипались */
  var LANE = 16;       /* шаг между линиями в одной колонке */
  var ARROW = 10;      /* длина острия перехода */

  function pad2(v) {
    v = String(v);
    return v.length < 2 ? '0' + v : v;
  }
  function num(v, d) {
    var n = Number(v);
    return (v === undefined || v === null || v === '' || isNaN(n)) ? d : n;
  }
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

  function shortCommand(text) {
    var t = String(text === undefined || text === null ? '' : text);
    var i = t.indexOf('\u2192');
    if (i > 0) t = t.slice(0, i);
    return t.replace(/\s+/g, ' ').trim();
  }

  function jumpTargetOf(text) {
    var t = String(text === undefined || text === null ? '' : text);
    var i = t.indexOf('\u2192');
    if (i < 0) return null;
    var m = t.slice(i + 1).match(/-?\d+/);
    if (!m) return null;
    var n = Number(m[0]);
    return isNaN(n) ? null : n;
  }

  /* Подпись перехода по ТЕКСТУ строки участка.
     Просмотр С НАЧАЛА: служебные строки «01–02 адрес перехода» идут после
     команды и стрелки не содержат, поэтому просто пропускаются.
     Если цель задана — берём первую строку, ведущую именно туда. */
  function labelFromText(area, to) {
    var list = (area && area.rows) ? area.rows : [];
    var i, t, k, dest, any = null;
    for (i = 0; i < list.length; i++) {
      t = rowText(list[i]);
      k = t.indexOf('\u2192');
      if (k < 0) continue;
      dest = t.slice(k + 1).trim().split(/\s+/)[0];
      if (!any) any = shortCommand(t);
      if (to < 0 || dest === pad2(to) || Number(dest) === to) return shortCommand(t);
    }
    return any;
  }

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
     1) labelFromText() — текст первой строки участка со стрелкой;
     2) sourceRow() — последняя строка участка-источника со стрелкой;
     3) findJumpRow() по всей программе;
     4) «→ 05» — только цель.
     Поле name из analyze61 не используется никогда. */
  function edgeLabel(an, e, area) {
    var target = num(e && e.target, -1);
    var t = labelFromText(area, target);
    if (t) return t;
    var r = sourceRow(area, e);
    if (!r && e && e.addr !== undefined) {
      var byAddr = rowByAddr(an, num(e.addr, -1));
      if (byAddr && jumpTargetOf(rowText(byAddr)) !== null) r = byAddr;
    }
    if (!r) r = findJumpRow(an, target, null);
    if (r) {
      t = shortCommand(rowText(r));
      if (t && t !== '\u2014' && t !== '') return t;
    }
    if (target >= 0) return '\u2192 ' + pad2(target);
    return '\u043f\u0435\u0440\u0435\u0445\u043e\u0434';
  }

  /* Команда завершает участок безусловно: БП, К БП, С/П, СТОП.
     Для F x=0 / F x≠0 / F L0 проваливание в следующий участок есть. */
  function isStop(text) {
    var c = shortCommand(text).toUpperCase();
    if (!c) return true;
    if (c.indexOf('\u0421/\u041f') >= 0) return true;
    if (c.indexOf('\u0421\u0422\u041e\u041f') === 0) return true;
    if (c.indexOf('\u041a \u0411\u041f') === 0) return true;
    if (c === '\u0411\u041f') return true;
    if (c.indexOf('\u0411\u041f ') === 0) return true;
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
        name: '\u0423\u0447\u0430\u0441\u0442\u043e\u043a ' + (i + 1),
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
      var target = num(e.target, -1);
      var label = edgeLabel(an, e, areas[f]);
      var shown = labelFromText(areas[f], target) || label;
      if (f === t) {
        areas[f].loops.push({ name: shown, target: target >= 0 ? target : areas[f].start });
      } else if (areas[t]) {
        areas[f].outs.push({ name: label, text: shown, to: t, target: target, back: back, dash: false });
      }
    }

    /* Связи «дальше»: если последняя команда участка не БП/С/П и к
       следующему участку явного перехода нет — рисуем пунктир. */
    for (i = 0; i < areas.length - 1; i++) {
      var a = areas[i];
      var hasNext = false;
      for (k = 0; k < a.outs.length; k++) {
        if (a.outs[k].to === i + 1) hasNext = true;
      }
      if (hasNext) continue;
      var last = a.rows.length ? a.rows[a.rows.length - 1] : null;
      if (!last || isStop(rowText(last))) continue;
      a.outs.push({ name: '\u0434\u0430\u043b\u044c\u0448\u0435', text: '\u0434\u0430\u043b\u044c\u0448\u0435', to: i + 1, target: -1, back: false, dash: true });
    }

    return areas;
  }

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

  /* Подписи рисуются БЕЗ подложки: белый прямоугольник в v10–v11 был шире
     текста и накрывал соседнюю подпись, из-за чего текст «выцветал».

     v13: линия приходит к цели СПРАВА НАЛЕВО (от колонки xm к блоку), и
     остриё должно смотреть в блок, то есть влево. Вершина треугольника
     ставится на правый край рамки блока (x2), основание — на ARROW правее.
     Линия заканчивается в x2 + ARROW, поэтому под треугольник не заходит.

     v14: связь «дальше» больше не обходит блок сбоку. Она идёт вертикально
     по центру от нижней грани источника к верхней грани цели, вершина
     острия — точно на грани цели. */
  function drawOuts(svg, areas, opts) {
    var lanesDown = 0;
    var lanesUp = 0;
    for (var i = 0; i < areas.length; i++) {
      var from = areas[i];
      for (var k = 0; k < from.outs.length; k++) {
        var out = from.outs[k];
        var to = areas[out.to];
        if (!to || to._y === undefined) continue;

        if (out.dash) {
          var cx = from._x + from._w / 2;
          var downDash = to._y > from._y;
          var yStart = downDash ? from._y + from._h : from._y;
          var yTipDash = downDash ? to._y : to._y + to._h;
          var yBaseDash = downDash ? (yTipDash - ARROW) : (yTipDash + ARROW);
          svg.appendChild(el('path', {
            d: 'M' + cx + ',' + yStart + ' V' + yBaseDash,
            fill: 'none', stroke: opts.arrowColor, 'stroke-width': 2,
            'stroke-dasharray': '5 4'
          }));
          svg.appendChild(el('polygon', {
            points: cx + ',' + yTipDash + ' ' + (cx - 5) + ',' + yBaseDash + ' ' + (cx + 5) + ',' + yBaseDash,
            fill: opts.arrowColor
          }));
          svg.appendChild(el('text', {
            x: cx + 8, y: (yStart + yBaseDash) / 2 + 4, 'font-size': 11, fill: opts.arrowColor
          }, (downDash ? '\u2193 ' : '\u2191 ') + (out.text || out.name)));
          continue;
        }

        var down = to._y > from._y;
        var lane = down ? lanesDown++ : lanesUp++;
        var col = down ? COL_DOWN : COL_UP;
        var x1 = from._x + from._w;
        var x2 = to._x + to._w;
        var xm = Math.max(x1, x2) + col + lane * LANE;
        var y1 = down ? from._y + from._h - 12 : from._y + 12;
        var y2 = down ? to._y + 12 : to._y + to._h - 12;
        var d = 'M' + x1 + ',' + y1 + ' H' + xm + ' V' + y2 + ' H' + (x2 + ARROW);
        svg.appendChild(el('path', {
          d: d, fill: 'none', stroke: opts.arrowColor, 'stroke-width': 2,
          'stroke-dasharray': out.dash ? '5 4' : null
        }));
        svg.appendChild(el('polygon', {
          points: x2 + ',' + y2 + ' ' + (x2 + ARROW) + ',' + (y2 - 5) + ' ' + (x2 + ARROW) + ',' + (y2 + 5),
          fill: opts.arrowColor
        }));
        var cap = (down ? '\u2193 ' : '\u2191 ') + (out.text || out.name);
        if (!out.dash && out.back && out.target >= 0) cap += ' \u2192 ' + pad2(out.target);
        svg.appendChild(el('text', {
          x: xm + 4, y: (y1 + y2) / 2 + 4, 'font-size': 11, fill: opts.arrowColor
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

    var right = Math.max(COL_DOWN, COL_UP) + LANE * (areas.length + 2) + 24;
    svg.setAttribute('viewBox', '0 0 ' + (14 + w + right) + ' ' + (y - GAP + 14));
    svg.setAttribute('width', '100%');
    svg.style.display = 'block';
    container.appendChild(svg);
    return { areas: areas, mermaid: text };
  }

  /* Граф для чата. Все связи из outs выводятся в обычном виде:
     пунктир -.-> приложение не рисует, поэтому «дальше» тоже стрелка. */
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
        if (!areas[o.to]) continue;
        var lab = String(o.text || o.name || '').replace(/"/g, '');
        if (!o.dash && o.back && o.target >= 0) lab += ' \u2192 ' + pad2(o.target);
        lines.push('  B' + i + ' -->|' + lab + '| B' + o.to);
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
    isStop: isStop,
    lastCell: lastCell,
    rng: rng,
    labelSource: 'text',
    version: 14
  };
})(typeof window !== 'undefined' ? window : this);
