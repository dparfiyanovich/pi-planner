/* PI-планировщик — ui.js
   Рендер, события, SVG-диаграммы, localStorage, ссылка-снимок.
   Требует подключённый Core (src/core.js) и DOM. */
'use strict';

(function () {
  const PREFIX = 'pi-planner:';
  const LAST_KEY = 'pi-planner:lastQuarter';
  const DEFAULT_Q = '2027-Q1';

  let state = null;        // данные квартала (чистые, без runtime-полей)
  let activeTab = 'summary';
  let _fromLink = false;   // состояние загружено из ссылки-снимка
  let saveTimer = null;
  let renderTimer = null;
  const advOpen = {};      // открытые <details> по индексу команды

  const $ = function (sel) { return document.querySelector(sel); };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------- localStorage (безопасно и вне https) ---------- */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  /* ---------- Хранение состояния ---------- */

  function cleanState() {
    const copy = JSON.parse(JSON.stringify(state));
    return copy;
  }

  function save() {
    lsSet(PREFIX + state.quarterId, JSON.stringify(cleanState()));
    lsSet(LAST_KEY, state.quarterId);
    const t = new Date();
    const hh = (t.getHours() < 10 ? '0' : '') + t.getHours();
    const mm = (t.getMinutes() < 10 ? '0' : '') + t.getMinutes();
    const chip = $('#savechip');
    if (chip) { chip.textContent = 'Сохранено ' + hh + ':' + mm; chip.hidden = false; }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
  }

  /* ---------- Рендер ---------- */

  function renderAll() {
    renderQuarterSelect();
    renderBadge();
    renderBanner();
    renderTabs();
    renderView();
  }

  function renderQuarterSelect() {
    const sel = $('#quarter');
    let html = '';
    Object.keys(Core.QUARTERS).forEach(function (qid) {
      html += '<option value="' + qid + '">' + esc(Core.QUARTERS[qid].title) + '</option>';
    });
    html += '<option value="custom">Свой период</option>';
    sel.innerHTML = html;
    sel.value = (Core.QUARTERS[state.quarterId] || state.quarterId === 'custom') ? state.quarterId : DEFAULT_Q;
  }

  function renderBadge() {
    const q = Core.QUARTERS[state.quarterId];
    const el = $('#qbadge');
    if (q) el.textContent = 'ПИП ' + q.pips + ' · ' + q.iterations + ' итер. · I&A ' + q.ia;
    else el.textContent = 'произвольный период';
  }

  function renderBanner() {
    const b = $('#banner');
    if (_fromLink) {
      b.hidden = false;
      b.innerHTML = '📋 Показаны данные из ссылки (снимок на момент копирования). ' +
        '<button data-action="save-local" class="primary">Сохранить локально</button>' +
        '<span class="muted">иначе правки не сохранятся в этом браузере</span>';
    } else {
      b.hidden = true; b.innerHTML = '';
    }
  }

  function renderTabs() {
    document.querySelectorAll('#tabs .tab').forEach(function (el) {
      el.classList.toggle('active', el.getAttribute('data-tab') === activeTab);
    });
  }

  function renderView() {
    const focus = captureFocus();
    const y = window.scrollY;
    const view = $('#view');
    if (view.dataset.selftest === '1') { return; }
    if (activeTab === 'summary') view.innerHTML = renderSummary();
    else if (activeTab === 'teams') view.innerHTML = renderTeams();
    else view.innerHTML = renderSprints();
    window.scrollTo(0, y);
    restoreFocus(focus);
  }

  /* ---------- Сводка ---------- */

  function loadBadge(load, free) {
    let cls = free < 0 || load > 0.9 ? 'bad' : load > 0.7 ? 'warn' : 'ok';
    return '<span class="badge ' + cls + '">' + Core.fmt(Math.round(load * 100)) + '%' + (free < 0 ? ' ⚠' : '') + '</span>';
  }

  function renderSummary() {
    const alloc = state.allocations;
    const sum = Core.allocSum(alloc);
    const teams = state.teams;
    const tot = Core.totals(teams, state.sprints, alloc);
    let h = '';

    // Аллокации
    h += '<section class="card"><div class="alloc-row">'
      + '<span class="lbl">ad-hoc</span><input type="number" min="0" max="90" step="1" data-path="alloc.adhoc" value="' + esc(alloc.adhoc) + '">%'
      + '<span class="lbl">техдолг</span><input type="number" min="0" max="90" step="1" data-path="alloc.techdebt" value="' + esc(alloc.techdebt) + '">%'
      + '<span class="lbl">обучение</span><input type="number" min="0" max="90" step="1" data-path="alloc.training" value="' + esc(alloc.training) + '">%'
      + '<span class="alloc-sum">Σ ' + Core.fmt(sum) + '% → на проекты ' + Core.fmt(100 - sum) + '%</span>'
      + '</div><p class="hint">Фиксированных цифр в SAFe нет — 20/10/5 это калибровка команды, значения можно менять. Не планируй команды на 100% пула. <a href="TZ-pi-planner.html" target="_blank">обоснование в ТЗ</a></p></section>';

    // Проблемы
    const problems = Core.validate(state);
    if (problems.length) {
      h += '<ul class="warnings">' + problems.map(function (p) {
        return '<li class="' + p.level + '">' + esc(p.msg) + '</li>';
      }).join('') + '</ul>';
    }

    // Таблица сводки
    if (!teams.length) {
      h += '<section class="card muted">Команд нет — добавь первую на вкладке «Команды и проекты».</section>';
    } else {
      h += '<div class="tblwrap"><table class="summary"><thead><tr>'
        + '<th>Команда</th><th>Люди</th><th>Ёмкость, ч·д</th><th>Резерв ' + Core.fmt(sum) + '%, ч·д</th><th>Пул, ч·д</th><th>Проекты, ч·д</th><th>Свободно, ч·д</th><th>Загрузка пула</th>'
        + '</tr></thead><tbody>';
      teams.forEach(function (team, i) {
        const m = Core.teamMetrics(team, state.sprints, alloc);
        h += '<tr><td>' + esc(team.name) + '</td>'
          + '<td>' + esc(team.people) + '</td>'
          + '<td>' + Core.fmt(m.capacity) + '</td>'
          + '<td>' + Core.fmt(m.reserve) + '</td>'
          + '<td>' + Core.fmt(m.pool) + '</td>'
          + '<td>' + Core.fmt(m.projects) + '</td>'
          + '<td>' + (m.free < 0 ? '<span class="badge bad">' + Core.fmt(m.free) + ' ⚠</span>' : Core.fmt(m.free)) + '</td>'
          + '<td>' + loadBadge(m.load, m.free) + '</td></tr>';
      });
      h += '</tbody><tfoot><tr>'
        + '<td>Итого</td><td>' + Core.fmt(teams.reduce(function (s, t) { return s + (+t.people || 0); }, 0)) + '</td>'
        + '<td>' + Core.fmt(tot.capacity) + '</td><td>' + Core.fmt(tot.reserve) + '</td>'
        + '<td>' + Core.fmt(tot.pool) + '</td><td>' + Core.fmt(tot.projects) + '</td>'
        + '<td>' + Core.fmt(tot.free) + '</td><td>' + loadBadge(tot.load, tot.free) + '</td></tr></tfoot></table></div>';

      h += renderBars(teams, alloc, sum);
    }
    return h;
  }

  /* ---------- SVG stacked bars ---------- */

  const COLORS = { adhoc: '#a3aec3', tech: '#e2a33b', train: '#5b8def', proj: '#3f9d63', free: '#e4eaf3' };

  function renderBars(teams, alloc, sum) {
    let h = '<section class="card"><div class="legend">'
      + '<span><i class="sw" style="background:' + COLORS.adhoc + '"></i>ad-hoc ' + Core.fmt(alloc.adhoc) + '%</span>'
      + '<span><i class="sw" style="background:' + COLORS.tech + '"></i>техдолг ' + Core.fmt(alloc.techdebt) + '%</span>'
      + '<span><i class="sw" style="background:' + COLORS.train + '"></i>обучение ' + Core.fmt(alloc.training) + '%</span>'
      + '<span><i class="sw" style="background:' + COLORS.proj + '"></i>проекты</span>'
      + '<span><i class="sw" style="background:' + COLORS.free + '"></i>свободно</span>'
      + '</div>';
    teams.forEach(function (team) {
      const m = Core.teamMetrics(team, state.sprints, alloc);
      const cap = m.capacity || 1;
      const seg = [
        { v: m.reserve * alloc.adhoc / (sum || 1), c: COLORS.adhoc, t: 'ad-hoc: ' + Core.fmt(m.reserve * alloc.adhoc / (sum || 1)) + ' ч·д' },
        { v: m.reserve * alloc.techdebt / (sum || 1), c: COLORS.tech, t: 'техдолг: ' + Core.fmt(m.reserve * alloc.techdebt / (sum || 1)) + ' ч·д' },
        { v: m.reserve * alloc.training / (sum || 1), c: COLORS.train, t: 'обучение: ' + Core.fmt(m.reserve * alloc.training / (sum || 1)) + ' ч·д' },
        { v: m.projects, c: COLORS.proj, t: 'проекты: ' + Core.fmt(m.projects) + ' ч·д' },
        { v: Math.max(0, m.free), c: COLORS.free, t: 'свободно: ' + Core.fmt(Math.max(0, m.free)) + ' ч·д' }
      ];
      let rects = '';
      let x = 0;
      seg.forEach(function (s) {
        const w = s.v / cap * 100;
        if (w > 0.01) {
          rects += '<rect x="' + x.toFixed(2) + '" y="0" width="' + w.toFixed(2) + '" height="12" fill="' + s.c + '"><title>' + esc(team.name) + ' — ' + esc(s.t) + '</title></rect>';
          x += w;
        }
      });
      const overflow = m.projects > m.pool ? '<span class="badge bad">перерасход ' + Core.fmt(m.projects - m.pool) + ' ч·д ⚠</span>' : '';
      h += '<div class="bar-row"><span class="nm" title="' + esc(team.name) + '">' + esc(team.name) + '</span>'
        + '<svg class="bar" viewBox="0 0 100 12" preserveAspectRatio="none" role="img" aria-label="' + esc(team.name) + ': распределение ёмкости">' + rects + '</svg>'
        + '<span>' + loadBadge(m.load, m.free) + ' ' + overflow + '</span></div>';
    });
    h += '</section>';
    return h;
  }

  /* ---------- Команды и проекты ---------- */

  function renderTeams() {
    let h = '';
    state.teams.forEach(function (team, i) {
      const m = Core.teamMetrics(team, state.sprints, state.allocations);
      const absSum = (team.absences || []).reduce(function (s, x) { return s + (+x || 0); }, 0);
      h += '<section class="card team">'
        + '<div class="team-head">'
        + '<input class="team-name" data-path="t' + i + '.name" value="' + esc(team.name) + '" title="Название команды">'
        + '<label class="muted">люди <input type="number" min="1" max="999" step="1" data-path="t' + i + '.people" value="' + esc(team.people) + '"></label>'
        + '<span class="muted">ёмкость ' + Core.fmt(m.capacity) + ' ч·д · пул ' + Core.fmt(m.pool) + ' ч·д</span>'
        + '<button class="ghost danger" data-action="del-team" data-team="' + i + '" title="Удалить команду">🗑 удалить</button>'
        + '</div>';

      // Расширенное: focus factor + отсутствия (доп-функционал, свёрнуто)
      h += '<details class="adv" data-team="' + i + '"' + (advOpen[i] ? ' open' : '') + '>'
        + '<summary>Расширенное — focus factor и отсутствия <span class="muted">(FF ' + Core.fmt(team.focusFactor) + '% · отсутствия ' + Core.fmt(absSum) + ' ч·д)</span></summary>'
        + '<div class="alloc-row" style="margin-top:8px">'
        + '<label class="muted">focus factor, % <input type="number" min="1" max="100" step="1" data-path="t' + i + '.ff" value="' + esc(team.focusFactor) + '"></label>'
        + '<span class="hint">SAFe-практика: 70–80% дня — продуктивные часы. По умолчанию 100%: накладные расходы уже учтены в аллокациях, не занижай дважды.</span>'
        + '</div>'
        + '<div class="abs-grid"><span class="muted">Отсутствия по спринтам, ч·д (отпуска/больничные):</span>';
      state.sprints.forEach(function (sp, s) {
        h += '<label>S' + sp.n + ' <input type="number" min="0" step="0.5" data-path="t' + i + '.abs' + s + '" value="' + esc((team.absences || [])[s] || 0) + '"></label>';
      });
      h += '<span class="muted">Σ ' + Core.fmt(absSum) + ' ч·д</span></div>'
        + '<p class="hint">Доп-функционал: заполняется, когда известен отпускной график. Уменьшает ёмкость соответствующего спринта.</p>'
        + '</details>';

      // Проекты
      h += '<div class="tblwrap" style="border:none"><table class="projects"><thead><tr><th style="width:40%">Проект (вычитается из пула команды)</th><th>ч·д</th><th style="width:30%">Примечание</th><th></th></tr></thead><tbody>';
      if (!team.projects.length) {
        h += '<tr><td colspan="4" class="muted">Проектов нет — добавь первый.</td></tr>';
      }
      team.projects.forEach(function (p, j) {
        h += '<tr>'
          + '<td><input style="width:100%" data-path="t' + i + '.p' + j + '.name" value="' + esc(p.name) + '" placeholder="Название проекта"></td>'
          + '<td class="num"><input type="number" min="0" step="0.5" data-path="t' + i + '.p' + j + '.days" value="' + esc(p.days) + '"></td>'
          + '<td><input style="width:100%" data-path="t' + i + '.p' + j + '.note" value="' + esc(p.note) + '" placeholder="необязательно"></td>'
          + '<td class="num"><button class="ghost" data-action="dup-proj" data-team="' + i + '" data-proj="' + j + '" title="Дублировать">⧉</button> '
          + '<button class="ghost danger" data-action="del-proj" data-team="' + i + '" data-proj="' + j + '" title="Удалить">✕</button></td>'
          + '</tr>';
      });
      const projPct = m.pool > 0 ? Core.fmt(Math.round(m.projects / m.pool * 100)) + '% пула' : '';
      h += '</tbody></table></div>'
        + '<div class="alloc-row" style="margin-top:8px">'
        + '<button data-action="add-proj" data-team="' + i + '">+ проект</button>'
        + '<span class="team-sum">Проекты: <b>' + Core.fmt(m.projects) + ' ч·д</b> из пула ' + Core.fmt(m.pool) + ' ч·д (' + projPct + ') · свободно <b>' + Core.fmt(m.free) + ' ч·д</b>'
        + (m.free < 0 ? ' <span class="badge bad">перерасход ⚠</span>' : '')
        + '</span></div>'
        + '</section>';
    });
    h += '<button data-action="add-team">+ команда</button>';
    return h;
  }

  /* ---------- Спринты ---------- */

  function renderSprints() {
    const alloc = state.allocations;
    let h = '<div class="tblwrap"><table class="sprints"><thead><tr>'
      + '<th>№</th><th>Даты</th><th>Раб. дни</th>';
    state.teams.forEach(function (t) { h += '<th>' + esc(t.name) + ', ч·д</th>'; });
    h += '<th>Пул Σ (−' + Core.fmt(Core.allocSum(alloc)) + '% аллок.), ч·д</th><th></th></tr></thead><tbody>';

    state.sprints.forEach(function (sp, s) {
      const hols = Core.holidaysIn(sp.start, sp.end);
      const holTitle = hols.length ? ' title="Праздник: ' + esc(hols.map(humanDate).join(', ')) + '"' : '';
      h += '<tr><td>' + sp.n + '</td>'
        + '<td><input type="date" data-path="s' + s + '.start" value="' + esc(sp.start) + '"> — <input type="date" data-path="s' + s + '.end" value="' + esc(sp.end) + '">'
        + (hols.length ? '<span class="hol"' + holTitle + '> ●</span>' : '') + '</td>'
        + '<td><input type="number" min="0" max="31" step="1" data-path="s' + s + '.wd" value="' + esc(sp.workdays) + '">'
        + (sp.workdaysOverride != null ? ' <button class="mini" data-action="wd-auto" data-sprint="' + s + '" title="Вернуть авторасчёт по календарю">авто</button>' : '')
        + '</td>';
      state.teams.forEach(function (team) {
        h += '<td>' + Core.fmt(Core.sprintCapacity(team, sp)) + '</td>';
      });
      h += '<td><b>' + Core.fmt(Core.sprintPool(state.sprints, s, state.teams, alloc)) + '</b></td>'
        + '<td><button class="ghost danger" data-action="del-sprint" data-sprint="' + s + '" title="Удалить спринт">✕</button></td></tr>';
    });

    h += '</tbody><tfoot><tr><td colspan="2">Итого</td>';
    const wdSum = state.sprints.reduce(function (acc, sp) { return acc + (+sp.workdays || 0); }, 0);
    h += '<td>' + Core.fmt(wdSum) + '</td>';
    state.teams.forEach(function (team) {
      h += '<td>' + Core.fmt(Core.quarterCapacity(team, state.sprints)) + '</td>';
    });
    h += '<td>' + Core.fmt(Core.totals(state.teams, state.sprints, alloc).pool) + '</td><td></td></tr></tfoot></table></div>';

    h += '<p class="hint">Рабочие дни считаются автоматически по производственному календарю РБ 2027 (праздники, перенос — раб. суббота 08.05). Правка поля отключает авторасчёт для спринта. Даты правятся вручную — при пересечении появится предупреждение на «Сводке».</p>'
      + '<button data-action="add-sprint">+ спринт (14 дней)</button>';
    return h;
  }

  const MONTHS_RU = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  function humanDate(s) {
    const d = Core.parseIso(s);
    if (!d) return s;
    return d.getUTCDate() + ' ' + MONTHS_RU[d.getUTCMonth()];
  }

  /* ---------- Фокус и скролл при перерисовке ---------- */

  function captureFocus() {
    const el = document.activeElement;
    if (!el || !el.dataset || !el.dataset.path) return null;
    let ss = null, se = null;
    try { ss = el.selectionStart; se = el.selectionEnd; } catch (e) { /* number input */ }
    return { path: el.dataset.path, ss: ss, se: se };
  }

  function restoreFocus(f) {
    if (!f) return;
    const el = document.querySelector('[data-path="' + f.path.replace(/"/g, '\\"') + '"]');
    if (!el) return;
    el.focus();
    if (f.ss != null && el.setSelectionRange) { try { el.setSelectionRange(f.ss, f.se); } catch (e) { /* number */ } }
  }

  /* ---------- Изменения из полей ---------- */

  function applyInput(path, raw) {
    let m;
    if ((m = /^alloc\.(\w+)$/.exec(path))) {
      const v = parseInt(raw, 10);
      if (!isNaN(v)) state.allocations[m[1]] = Math.min(90, Math.max(0, v));
      return;
    }
    if ((m = /^t(\d+)\.name$/.exec(path))) { if (state.teams[+m[1]]) state.teams[+m[1]].name = raw; return; }
    if ((m = /^t(\d+)\.people$/.exec(path))) { const v = parseInt(raw, 10); if (!isNaN(v)) state.teams[+m[1]].people = Math.min(999, Math.max(1, v)); return; }
    if ((m = /^t(\d+)\.ff$/.exec(path))) { const v = parseInt(raw, 10); if (!isNaN(v)) state.teams[+m[1]].focusFactor = Math.min(100, Math.max(1, v)); return; }
    if ((m = /^t(\d+)\.abs(\d+)$/.exec(path))) {
      const team = state.teams[+m[1]]; const v = parseFloat(raw);
      if (team && !isNaN(v)) {
        const idx = +m[2];
        while (team.absences.length <= idx) team.absences.push(0);
        team.absences[idx] = Math.max(0, Math.round(v * 2) / 2);
      }
      return;
    }
    if ((m = /^t(\d+)\.p(\d+)\.(name|note)$/.exec(path))) {
      const team = state.teams[+m[1]];
      if (team && team.projects[+m[2]]) team.projects[+m[2]][m[3]] = raw;
      return;
    }
    if ((m = /^t(\d+)\.p(\d+)\.days$/.exec(path))) {
      const team = state.teams[+m[1]]; const v = parseFloat(raw);
      if (team && team.projects[+m[2]] && !isNaN(v)) team.projects[+m[2]].days = Math.max(0, Math.round(v * 2) / 2);
      return;
    }
    if ((m = /^s(\d+)\.(start|end)$/.exec(path))) {
      const sp = state.sprints[+m[1]];
      if (sp && Core.parseIso(raw)) {
        sp[m[2]] = raw;
        if (sp.workdaysOverride == null) sp.workdays = Core.workdaysBetween(sp.start, sp.end);
      }
      return;
    }
    if ((m = /^s(\d+)\.wd$/.exec(path))) {
      const sp = state.sprints[+m[1]];
      const v = parseInt(raw, 10);
      if (sp && !isNaN(v)) { sp.workdaysOverride = Math.max(0, v); sp.workdays = sp.workdaysOverride; }
      return;
    }
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderView, 0);
  }

  function afterChange() { scheduleSave(); scheduleRender(); }

  /* ---------- Действия ---------- */

  function findTeam(i) { return state.teams[i]; }

  function doAction(btn) {
    const a = btn.getAttribute('data-action');
    const ti = btn.getAttribute('data-team');
    const pj = btn.getAttribute('data-proj');
    const si = btn.getAttribute('data-sprint');
    const tab = btn.getAttribute('data-tab');

    switch (a) {
      case 'tab':
        activeTab = tab; renderTabs(); renderView(); break;

      case 'add-team':
        state.teams.push(Core.makeTeam('Команда ' + (state.teams.length + 1), state.sprints.length));
        afterChange(); break;

      case 'del-team':
        if (confirm('Удалить команду «' + (findTeam(+ti) || {}).name + '» со всеми проектами?')) {
          state.teams.splice(+ti, 1); afterChange();
        }
        break;

      case 'add-proj':
        (findTeam(+ti) || { projects: [] }).projects.push({ id: 'p' + Date.now(), name: '', days: 0, note: '' });
        afterChange(); break;

      case 'dup-proj': {
        const team = findTeam(+ti);
        if (team && team.projects[+pj]) {
          const src = team.projects[+pj];
          team.projects.splice(+pj + 1, 0, { id: 'p' + Date.now(), name: src.name, days: src.days, note: src.note });
          afterChange();
        }
        break;
      }
      case 'del-proj':
        (findTeam(+ti) || { projects: [] }).projects.splice(+pj, 1);
        afterChange(); break;

      case 'add-sprint': {
        const last = state.sprints[state.sprints.length - 1];
        const start = last ? Core.addDays(last.end, 1) : (Core.QUARTERS[state.quarterId] ? Core.QUARTERS[state.quarterId].start : Core.iso(new Date()));
        const end = Core.addDays(start, Core.SPRINT_LEN - 1);
        state.sprints.push({ n: state.sprints.length + 1, start: start, end: end, workdays: Core.workdaysBetween(start, end), workdaysOverride: null });
        state.teams.forEach(function (t) { t.absences.push(0); });
        afterChange(); break;
      }
      case 'del-sprint':
        if (confirm('Удалить спринт ' + (+si + 1) + '?')) {
          state.sprints.splice(+si, 1);
          state.sprints.forEach(function (sp, i) { sp.n = i + 1; });
          state.teams.forEach(function (t) { t.absences.splice(+si, 1); });
          afterChange();
        }
        break;

      case 'wd-auto': {
        const sp = state.sprints[+si];
        if (sp) { sp.workdaysOverride = null; sp.workdays = Core.workdaysBetween(sp.start, sp.end); afterChange(); }
        break;
      }
      case 'save-local':
        _fromLink = false; save(); renderBanner(); break;

      case 'copy-link': {
        const url = location.origin + location.pathname + Core.encodeShare(cleanState());
        const done = function () {
          btn.textContent = 'Скопировано ✓';
          setTimeout(function () { btn.textContent = 'Скопировать ссылку'; }, 2000);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(done).catch(function () { prompt('Скопируй ссылку вручную:', url); });
        } else {
          prompt('Скопируй ссылку вручную:', url);
        }
        break;
      }
      case 'export': {
        const blob = new Blob([JSON.stringify(cleanState(), null, 2)], { type: 'application/json' });
        const aEl = document.createElement('a');
        aEl.href = URL.createObjectURL(blob);
        aEl.download = 'pi-planner-' + state.quarterId + '.json';
        document.body.appendChild(aEl); aEl.click(); aEl.remove();
        setTimeout(function () { URL.revokeObjectURL(aEl.href); }, 3000);
        break;
      }
      case 'import':
        $('#importFile').click();
        break;

      case 'reset-quarter':
        if (confirm('Сбросить квартал «' + state.quarterId + '» к исходному виду? Введённые данные будут удалены.')) {
          state = Core.makeState(state.quarterId);
          _fromLink = false;
          save(); renderAll();
        }
        break;
    }
  }

  /* ---------- Шапка ---------- */

  function wireHeader() {
    $('#quarter').addEventListener('change', function (e) {
      const qid = e.target.value;
      if (qid === state.quarterId) return;
      const q = Core.QUARTERS[qid];
      const msg = q
        ? 'Перейти на ' + q.title + '? Состав команд перенесётся, проекты и отсутствия обнулятся. Текущий квартал останется сохранённым под своим ключом.'
        : 'Перейти на свой период? Спринты настраиваются вручную на вкладке «Спринты».';
      if (!confirm(msg)) { e.target.value = state.quarterId; return; }
      state = Core.makeState(qid, { carryTeams: state.teams });
      _fromLink = false;
      activeTab = 'summary';
      save();
      renderAll();
    });

    $('#importFile').addEventListener('change', function (e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const st = Core.normalizeState(JSON.parse(reader.result));
          state = st; _fromLink = false;
          save(); renderAll();
        } catch (err) {
          alert('Не удалось импортировать: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Кнопки (шапка, баннер) и вкладки — делегирование на документ;
    // кнопки внутри #view попадают сюда же, отдельный listener не нужен.
    document.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-action]');
      if (btn) doAction(btn);
    });
  }

  /* ---------- Самотест ---------- */

  function renderSelfTest() {
    const view = $('#view');
    view.dataset.selftest = '1';
    document.querySelectorAll('#tabs .tab').forEach(function (el) { el.disabled = true; });
    const cases = Core.testCases();
    let pass = 0;
    const rows = cases.map(function (c) {
      try { c.fn(); pass++; return '<li class="testok">✓ ' + esc(c.name) + '</li>'; }
      catch (e) { return '<li class="testfail">✗ ' + esc(c.name) + ' — ' + esc(e.message) + '</li>'; }
    });
    view.innerHTML = '<section class="card"><h2 style="margin-top:0">Самотест: ' + pass + '/' + cases.length + '</h2>'
      + '<ul style="list-style:none;padding:0;line-height:1.9">' + rows.join('') + '</ul>'
      + '<p><a href="./">← к дашборду</a></p></section>';
    $('#savechip').hidden = true;
  }

  /* ---------- Старт ---------- */

  function init() {
    if (/(?:\?|&)selftest=1/.test(location.search) || location.search.indexOf('selftest=1') !== -1) {
      renderSelfTest();
      return;
    }

    const fromHash = Core.decodeShare(location.hash);
    if (fromHash) {
      state = fromHash;
      _fromLink = true;
    } else {
      const last = lsGet(LAST_KEY) || DEFAULT_Q;
      const raw = lsGet(PREFIX + last);
      state = raw ? Core.normalizeState(JSON.parse(raw)) : Core.makeState(last);
    }

    wireHeader();
    const view = $('#view');
    view.addEventListener('input', function (e) {
      const path = e.target.dataset && e.target.dataset.path;
      if (!path) return;
      applyInput(path, e.target.value);
      afterChange();
    });
    view.addEventListener('toggle', function (e) {
      if (e.target.matches && e.target.matches('details.adv')) advOpen[e.target.getAttribute('data-team')] = e.target.open;
    }, true);

    renderAll();
  }

  init();
})();
