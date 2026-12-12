'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const icons = {
    pen: 'M14 5l5 5m-4-6a3 3 0 0 1 5 5L8 21l-6 1 1-6z',
    columns: 'M3 4h18v16H3zM12 4v16',
    book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    text: 'M4 4h16M12 4v16M8 20h8M4 7V4M20 7V4',
    lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 15v2',
    export: 'M3 15v5h18v-5M12 3v12M7 10l5 5 5-5',
    copy: 'M8 8h13v13H8zM4 15H3V3h12v1',
    trash: 'M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3M10 10v7M14 10v7',
    file: 'M5 2h9l5 5v15H5zM14 2v5h5M9 12h6M9 16h6',
    up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.25',
    check: 'M4 13l5 5 11-12',
  };

  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    const attrs = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true };
    for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
    path.setAttribute('d', icons[name]);
    svg.append(path);
    return svg;
  }
  document.querySelectorAll('[data-icon]').forEach(el => el.replaceWith(icon(el.dataset.icon)));

  function element(tag, text, cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
  }
  function pressed(button, value) {
    button.setAttribute('aria-pressed', String(value));
  }
  let noticeTimer;
  function notify(text) {
    $('notice').textContent = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 3500);
  }

  const names = ['draft', 'revision'];
  let dual = false;
  let seededRevision = false;
  let active = 'draft';
  let audit;
  let filtered = [];
  let filter = '';
  let selected = 0;
  let timer;
  function activate(name) {
    active = name;
    const pane = active === 'draft' ? 'original draft' : 'revision';
    for (const id of ['clear', 'copy']) {
      const label = (id === 'clear' ? 'Clear ' : 'Copy ') + pane;
      $(id).title = label;
      $(id).setAttribute('aria-label', label);
    }
  }
  const options = () => ({ contextMode: $('mode').value, sourceMode: $('source').value });
  const texts = () => ({ draft: $('draft').value, revision: $('revision').value });
  const target = () => dual ? 'revision' : 'draft';

  function sync(name) {
    $(name + 'Ink').scrollTop = $(name).scrollTop;
    $(name + 'Ink').scrollLeft = $(name).scrollLeft;
  }

  function paint() {
    for (const name of names) {
      const ink = $(name + 'Ink');
      ink.replaceChildren();
      if (!audit?.[name] || !$('lights').checked) continue;
      const text = $(name).value;
      const chosen = name === target() ? filtered[selected] : null;
      const rows = audit[name].rows.filter(r => r.range && (!filter || name !== target() || filter === r.severity));
      let at = 0;
      for (const row of rows) {
        const { start, end } = row.range;
        if (start < at) continue;
        if (chosen?.range && row !== chosen && end > chosen.range.start && start < chosen.range.end) continue;
        const mark = element('mark', text.slice(start, end), row.severity);
        mark.classList.toggle('active', row === chosen);
        ink.append(text.slice(at, start), mark);
        at = end;
      }
      ink.append(text.slice(at) + '\u200b');
      sync(name);
    }
  }

  function navigate(index) {
    selected = index;
    renderRows();
    paint();
    const chosen = filtered[selected];
    const input = $(target());
    activate(target());
    const mark = $(target() + 'Ink').querySelector('mark.active');
    if (chosen?.range) {
      const { start, end } = chosen.range;
      input.setSelectionRange(start, end);
      if (mark) input.scrollTop = Math.max(0, mark.offsetTop - input.clientHeight / 3);
      else input.focus();
      if (matchMedia('(max-width:870px)').matches) input.scrollIntoView({ block: 'center' });
    }
    const item = $('results').querySelector('.selected');
    const list = item.closest('.scroll');
    const y = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (y < 0 || y + item.offsetHeight > list.clientHeight) list.scrollTop += y - 10;
    $('state').textContent = [chosen.label, chosen.text, chosen.advice].join('. ');
  }

  function renderRows() {
    const results = $('results');
    results.replaceChildren();
    $('prev').disabled = $('next').disabled = filtered.length < 2;
    if (!filtered.length) {
      const reason = audit[target()].reason;
      const panel = element('div', '', 'empty');
      panel.append(element('h3', reason ? 'Waiting for text' : 'No patterns flagged'),
        element('p', reason || 'Review facts and voice separately. The detector covers only a subset of writing patterns.'));
      results.append(panel);
    }
    filtered.forEach((row, i) => {
      const current = i === selected;
      const card = element('div', '', 'item ' + row.severity + (current ? ' selected' : ''));
      const button = element('button', '');
      button.setAttribute('aria-expanded', String(current));
      const meta = element('span', '', 'meta');
      meta.append(element('span', '', 'dot'), row.label + ' · ' + row.severity);
      button.append(element('span', row.text || row.label, 'excerpt'), meta, icon(current ? 'up' : 'down'));
      button.onclick = () => {
        if (!current) navigate(i);
        else { selected = -1; renderRows(); paint(); }
        if (matchMedia('(min-width:871px)').matches || !row.range || current)
          results.children[i].firstChild.focus({ preventScroll: true });
      };
      card.append(button);
      if (current) {
        if (row.advice) card.append(element('p', row.advice));
        if (row.suggestion) card.append(element('p', 'Consider “' + row.suggestion + '”', 'tip'));
        if (!row.range) card.append(element('p', 'No unique location in the text.', 'tip'));
      }
      results.append(card);
    });
  }

  function showChecks() {
    const box = $('preserve');
    box.replaceChildren();
    if (!dual) return;
    const check = audit.checks;
    const entries = check ? [...check.errors, ...check.warnings] : [];
    const panel = element('div', '', 'check' + (entries.length || !check ? ' warn' : ''));
    const title = element('strong', '');
    title.append(icon(entries.length || !check ? 'info' : 'check'), !check ? 'Preservation check paused'
      : entries.length ? 'Preservation review' : 'Mechanical checks passed');
    panel.append(title);
    for (const item of entries) {
      const line = element('p', '');
      line.append(element('b', check.errors.includes(item) ? 'Error · ' : 'Warning · '), item.message);
      panel.append(line);
    }
    panel.append(element('p', check ? 'Check meaning and attribution against the original.'
      : 'Enter both versions within the 10,000-word limit.'));
    box.append(panel);
  }

  function render() {
    const result = audit[target()];
    const rows = result.rows;
    if (!rows.some(row => row.severity === filter)) filter = '';
    filtered = rows.filter(row => !filter || filter === row.severity);
    $('duplicate').disabled = !$('draft').value || $('revision').value === $('draft').value;
    $('filters').replaceChildren();
    for (const level of ['', ...Playground.levels]) {
      const total = level ? rows.filter(row => row.severity === level).length : rows.length;
      if (!total) continue;
      const button = element('button', level ? level[0].toUpperCase() + level.slice(1) + ' ' + total : 'All', level);
      if (level) button.prepend(element('span', '', 'dot'));
      pressed(button, level === filter);
      button.onclick = () => {
        filter = level;
        selected = 0;
        render();
        $('filters').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
      };
      $('filters').append(button);
    }
    const count = result.reason ? '' : String(rows.length);
    $('count').textContent = count;
    $('title').textContent = dual ? 'Revision findings' : 'Findings';
    $('state').textContent = result.reason || count + ' findings';
    $('stats').textContent = dual
      ? 'Findings  ' + names.map(n => audit[n].reason ? '—' : audit[n].rows.length).join('  →  ')
      : result.words + ' words  ·  ' + ($(target()).value.trim().split(/\n\s*\n/).filter(Boolean).length) + ' paragraphs';
    $('baseCount').textContent = audit.draft.words + ' words';
    if (dual) $('newCount').textContent = result.words + ' words';
    showChecks();
    renderRows();
    paint();
  }

  function run() {
    clearTimeout(timer);
    try {
      audit = Playground.review(AIDetector, AIDetectorValidate, texts(), options(), dual);
      selected = 0;
      $('save').disabled = false;
      render();
    } catch (e) {
      $('save').disabled = true;
      for (const id of ['draftInk', 'revisionInk', 'count', 'filters', 'stats', 'preserve']) $(id).replaceChildren();
      $('prev').disabled = $('next').disabled = true;
      $('results').replaceChildren(element('p', 'Audit unavailable. Check the local scripts or try a shorter passage.', 'empty'));
      console.error(e);
    }
  }

  function switchView(compare) {
    dual = compare;
    activate(target());
    filter = '';
    $('workspace').classList.toggle('dual', dual);
    pressed($('compare'), dual);
    pressed($('single'), !dual);
    run();
    document.querySelector('.scroll').scrollTop = 0;
  }

  function loadExample() {
    seededRevision = true;
    for (const name of names) $(name).value = Playground.example[name];
    switchView(dual);
  }

  for (const name of names) {
    const input = $(name);
    input.onfocus = () => activate(name);
    input.onscroll = () => sync(name);
    input.oninput = () => {
      // Never compare a writer's new draft to the seeded revision.
      if (name === 'draft' && seededRevision && !dual) {
        $('revision').value = '';
        seededRevision = false;
      } else if (name === 'revision') {
        seededRevision = false;
      }
      $(name + 'Ink').replaceChildren();
      if (name === 'draft' && !$('revision').value) $('revisionInk').replaceChildren();
      clearTimeout(timer);
      timer = setTimeout(run, 200);
    };
  }
  $('prev').onclick = () => navigate(selected <= 0 ? filtered.length - 1 : selected - 1);
  $('next').onclick = () => navigate((selected + 1) % filtered.length);
  $('single').onclick = () => switchView(false);
  $('compare').onclick = () => switchView(true);
  $('mode').onchange = $('source').onchange = run;
  $('lights').onchange = paint;
  $('help').onclick = () => $('about').showModal();
  $('sample').onclick = () => {
    if (names.every(n => !$(n).value || $(n).value === Playground.example[n]) ||
        confirm('Replace both versions with the example?')) loadExample();
  };
  $('duplicate').onclick = () => {
    if ($('revision').value && !confirm('Replace the revision with a copy of your original?')) return;
    seededRevision = false;
    $('revision').value = $('draft').value;
    $('revision').focus();
    run();
    notify('Edit your copy in the revision pane.');
  };
  $('clear').onclick = () => {
    const field = $(active);
    if (field.value && !confirm('Clear the ' + (active === 'draft' ? 'original draft' : 'revision') + '?')) return;
    field.value = '';
    field.dispatchEvent(new Event('input'));
    field.focus();
    run();
  };
  $('copy').onclick = async () => {
    const field = $(active);
    if (!field.value) return notify('No text to copy.');
    try {
      await navigator.clipboard.writeText(field.value);
      notify('Copied ' + field.id + '.');
    } catch {
      field.focus();
      field.select();
      notify('Text selected. Use your device’s Copy command.');
    }
  };
  $('save').onclick = () => {
    run();
    if ($('save').disabled) return;
    const blob = new Blob([Playground.report(audit, options())], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.download = 'writing-audit.txt';
    link.href = URL.createObjectURL(blob);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  loadExample();
})();
