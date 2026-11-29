/* projtag.js v1 — строка проекта внизу лицевой панели калькулятора.
   Что это: одна мелкая строка под подсказкой «Готово» с именем проекта
   и отметкой, когда в него вошли или когда из него вышли.

   Как пользоваться (правится ТОЛЬКО блок ниже):
     вошли в проект  → STAMP = 'в работе с ДД.ММ.ГГГГ в ЧЧ:ММ'
     вышли из проекта → STAMP = 'завершено ДД.ММ.ГГГГ в ЧЧ:ММ'

   Ничего другого в файле менять не нужно. Слой сам:
   • добавляет стили (ни layout.css, ни index.html больше не трогаем);
   • вставляет div.projtag последним элементом внутрь .calc;
   • не мешает клавиатуре, панелям и перерисовкам ui.js. */
(function () {
  var NAME  = 'pmk61';
  var STAMP = 'в работе с 29.11.2026 в 04:03';

  function mount() {
    var calc = document.querySelector('.calc');
    if (!calc) return;
    var old = calc.querySelector('.projtag');
    if (old) old.parentNode.removeChild(old);

    var tag = document.createElement('div');
    tag.className = 'projtag';
    tag.id = 'projTag';
    tag.title = 'Проект и состояние работы: ' + NAME + ' — ' + STAMP;

    var name = document.createElement('b');
    name.textContent = NAME;
    tag.appendChild(name);
    tag.appendChild(document.createTextNode(' · ' + STAMP));

    calc.appendChild(tag);
  }

  function styles() {
    if (document.getElementById('pmk-projtag-style')) return;
    var st = document.createElement('style');
    st.id = 'pmk-projtag-style';
    st.textContent =
      '.projtag{margin:10px 0 4px;text-align:center;' +
      'font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;' +
      'letter-spacing:.04em;opacity:.85;' +
      'user-select:text;-webkit-user-select:text}' +
      '.projtag b{font-weight:600;opacity:1}';
    document.head.appendChild(st);
  }

  styles();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
