/* =========================================================
   pmk61 / map-button.js  (v1, 29.11.2026)

   КНОПКА «КАРТА ПРОГРАММЫ» В КАЛЬКУЛЯТОРЕ

   ЗАЧЕМ

   Станицы карты (Схема, Листинг, «Скопировать граф для чата») уже
   сделаны в program-map.html, но открыть их из калькулятора было
   нечем: приходилось помнить адрес и вставлять коды руками.

   Слой добавляет в шапку калькулятора кнопку ◫ рядом с библиотекой ☰.
   По нажатию он берёт программу ИЗ ПАМЯТИ калькулятора и открывает
   карту сразу с ней:

     program-map.html?code=01 02 51 00 00&fix=0

   ?fix=0 — потому что коды из памяти уже полные: адрес перехода
   занимает в них две отдельные ячейки, и «журнальный» разворот
   испортил бы программу.

   ЧТО БЕРЁТ ИЗ ПАМЯТИ

     MKUI.getCore()                 — текущее ядро (с выбранной моделью)
     MKAsmEditor.toFlat(ST.prog)    — плоский список всех страниц
     MKCodePanel.memCodes(flat)     — обрезка хвоста К НОП (0x54)

   Если MKAsmEditor или MKCodePanel ещё не загрузились, работает
   собственный запасной путь с теми же правилами: программа
   разворачивается в плоский вид, а хвост пустых шагов отрезается.
   Порядок скриптов в index.html менять не надо.

   ПОЧЕМУ ОТДЕЛЬНЫМ СЛОЕМ, А НЕ ВНУТРИ ui.js

   ui.js — 40 000 знаков, он пишется файлом целиком и синхронизируется
   с pmk52. Одна кнопка не стоит перезаписи такой страницы. Слой ничего
   не переписывает: он находит .top и #shelfOpen и вставляет свой узел.
   Снимается удалением одной строки подключения из index.html.

   ПОДКЛЮЧЕНИЕ (одна строка, последней в списке скриптов):

     <script src="map-button.js?v=1"></script>

   Ставится ПОСЛЕ collapse.js: слой работает поверх готовой разметки.
   ========================================================= */
(function (global) {
  'use strict';

  var VERSION = 1;
  var PAGE = 'program-map.html';
  var NOP = 0x54;
  var BTN_ID = 'mapBtn';
  var ICON = '◫';

  function hex2(n) {
    var s = ((Number(n) | 0) & 255).toString(16).toUpperCase();
    return s.length < 2 ? '0' + s : s;
  }

  function core() {
    return (global.MKUI && typeof global.MKUI.getCore === 'function')
      ? global.MKUI.getCore() : null;
  }

  /* Плоский список кодов всей памяти: все страницы подряд. */
  function flatProg(c) {
    if (!c || !c.ST || !Array.isArray(c.ST.prog)) return null;
    var prog = c.ST.prog;
    if (global.MKAsmEditor && typeof global.MKAsmEditor.toFlat === 'function') {
      try { return global.MKAsmEditor.toFlat(prog); } catch (e) { /* свой путь ниже */ }
    }
    var out = [];
    for (var i = 0; i < prog.length; i++) {
      var v = prog[i];
      out.push(Array.isArray(v) ? (Number(v[0]) | 0) : (Number(v) | 0));
    }
    return out;
  }

  /* Коды без хвоста пустых шагов: иначе карта рисовала бы 420 ячеек
     К НОП и считала их участками программы. */
  function codes() {
    var flat = flatProg(core());
    if (!flat) return null;

    if (global.MKCodePanel && typeof global.MKCodePanel.memCodes === 'function') {
      try { return global.MKCodePanel.memCodes(flat); } catch (e) { /* запасной путь */ }
    }

    var n = flat.length;
    while (n > 0 && ((flat[n - 1] & 255) === NOP)) n--;
    var out = [];
    for (var i = 0; i < n; i++) out.push(flat[i] & 255);
    return out;
  }

  function say(msg) {
    if (global.MKUI && typeof global.MKUI.toast === 'function') {
      try { global.MKUI.toast(msg, 'info', 6000); return; } catch (e) { /* ниже */ }
    }
    if (global.MKUI && typeof global.MKUI.hint === 'function') {
      try { global.MKUI.hint(msg); return; } catch (e) { /* молча */ }
    }
  }

  function buildUrl(list) {
    var parts = [];
    for (var i = 0; i < list.length; i++) parts.push(hex2(list[i]));
    return PAGE + '?code=' + encodeURIComponent(parts.join(' ')) + '&fix=0';
  }

  function openMap() {
    var list = codes();
    if (!list) {
      say('Память недоступна — калькулятор ещё не создан. Обнови страницу.');
      return;
    }
    if (!list.length) {
      say('В памяти пусто (везде К НОП) — карте нечего рисовать. Собери программу.');
      return;
    }
    var url = buildUrl(list);
    var w = null;
    try { w = global.open(url, '_blank'); } catch (e) { w = null; }
    if (!w) {
      /* Блокировщик всплывающих окон: уходим в том же окне.
         Память программы при этом сохранится — карта открывается
         с уже подставленными кодами. */
      try { global.location.href = url; } catch (e2) { /* ничего */ }
    }
  }

  function mount() {
    if (!document.getElementById(BTN_ID) && !document.querySelector('[data-mapbtn]')) {
      var shelf = document.getElementById('shelfOpen');
      var host = document.querySelector('.top') ||
                 (shelf && shelf.parentNode) || null;
      if (!host) return false;

      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'topbtn';
      b.id = BTN_ID;
      b.setAttribute('data-mapbtn', '1');
      b.title = 'Карта программы: схема, листинг и граф для чата';
      b.textContent = ICON;
      b.addEventListener('click', function () {
        try { openMap(); } catch (e) { /* молча */ }
        try { this.blur(); } catch (e2) {}
      });

      if (shelf && shelf.parentNode === host) {
        host.insertBefore(b, shelf.nextSibling);
      } else {
        host.appendChild(b);
      }
    }

    /* Подсказку в строке состояния ставим один раз: кнопка на виду,
       но что она делает — по значку не угадать. */
    if (global.MKUI && typeof global.MKUI.hint === 'function' && !global.__mapBtnHint) {
      global.__mapBtnHint = true;
      try {
        global.MKUI.hint('◫ — карта программы: схема, листинг и граф для чата ' +
          '(коды берутся из памяти)');
      } catch (e3) { /* молча */ }
    }
    return true;
  }

  function auto() {
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (mount()) { clearInterval(t); return; }
      if (tries > 40) clearInterval(t);
    }, 100);
  }

  global.MKMapButton = {
    version: VERSION,
    codes: codes,
    buildUrl: buildUrl,
    open: openMap,
    mount: mount
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', auto);
    } else {
      auto();
    }
  }
})(typeof window !== 'undefined' ? window : this);
