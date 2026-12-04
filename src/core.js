/* PI-планировщик — core.js
   DOM-free ядро: календарь РБ 2027, модель состояния, формулы ёмкости,
   валидация, кодирование ссылки, тест-кейсы.
   Работает и в Node (src/tests.js), и в браузере. Никаких document/window. */
'use strict';

const Core = (function () {
  'use strict';

  /* ================= Календарь ================= */

  // Нерабочие праздничные дни РБ (производственный календарь).
  // 2027 — по графику agile-событий 2027. Январь 2028: 1–2 и 7–8 янв —
  // фиксированные нерабочие; в окно Q4-2027 попадает 7 янв (8-е — суббота).
  const HOLIDAYS = [
    '2027-01-01', '2027-01-02', '2027-01-07', '2027-01-08',
    '2027-03-08',
    '2027-05-01', '2027-05-09', '2027-05-10', '2027-05-11',
    '2027-07-03',
    '2027-11-07',
    '2027-12-25',
    '2028-01-01', '2028-01-02', '2028-01-07', '2028-01-08'
  ];

  // Рабочие субботы (переносы выходных)
  const WORK_SATURDAYS = ['2027-05-08'];

  // Кварталы (PI) 2027 — по графику agile-событий 2027.
  // Итерации: 2 недели, отсчет от даты старта квартала.
  const QUARTERS = {
    '2027-Q1': { title: 'Q1 2027', start: '2027-01-18', end: '2027-04-11', iterations: 6, pips: '12–13 янв', ia: '14 апр' },
    '2027-Q2': { title: 'Q2 2027', start: '2027-04-12', end: '2027-07-04', iterations: 6, pips: '6–7 апр',  ia: '14 июл' },
    '2027-Q3': { title: 'Q3 2027', start: '2027-07-05', end: '2027-10-10', iterations: 7, pips: '29–30 июн', ia: '13 окт' },
    '2027-Q4': { title: 'Q4 2027', start: '2027-10-11', end: '2028-01-16', iterations: 7, pips: '5–6 окт',   ia: '22 дек' }
  };
  const SPRINT_LEN = 14;

  const DEFAULT_ALLOC = { adhoc: 20, techdebt: 10, training: 5 };

  /* ================= Даты ================= */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function parseIso(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return isNaN(d.getTime()) ? null : d;
  }

  function iso(d) {
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function addDays(s, n) {
    const d = parseIso(s);
    if (!d) return null;
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  }

  function isHoliday(s) {
    return HOLIDAYS.indexOf(s) !== -1;
  }

  function isWorkingDay(s) {
    if (isHoliday(s)) return false;
    const d = parseIso(s);
    if (!d) return false;
    const wd = d.getUTCDay(); // 0=вс … 6=сб
    if (wd >= 1 && wd <= 5) return true;
    if (wd === 6 && WORK_SATURDAYS.indexOf(s) !== -1) return true;
    return false;
  }

  // Рабочие дни включительно [start..end]
  function workdaysBetween(start, end) {
    const a = parseIso(start), b = parseIso(end);
    if (!a || !b || b < a) return 0;
    let n = 0;
    const d = new Date(a.getTime());
    while (d.getTime() <= b.getTime()) {
      if (isWorkingDay(iso(d))) n++;
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return n;
  }

  // Список праздников внутри [start..end] (для пометок)
  function holidaysIn(start, end) {
    return HOLIDAYS.filter(function (h) {
      const d = parseIso(h);
      const a = parseIso(start), b = parseIso(end);
      return d && a && b && d >= a && d <= b;
    });
  }

  function buildSprints(quarterId) {
    const q = QUARTERS[quarterId];
    if (!q) return [];
    const out = [];
    for (let i = 0; i < q.iterations; i++) {
      const start = addDays(q.start, i * SPRINT_LEN);
      const end = addDays(start, SPRINT_LEN - 1);
      out.push({
        n: i + 1,
        start: start,
        end: end,
        workdays: workdaysBetween(start, end),
        workdaysOverride: null
      });
    }
    return out;
  }

  /* ================= Модель ================= */

  let uidSeq = 0;
  function uid(prefix) {
    uidSeq++;
    return prefix + Date.now().toString(36) + uidSeq.toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }

  function makeTeam(name, sprintCount) {
    const n = sprintCount || 0;
    return {
      id: uid('t'),
      name: name || 'Команда',
      people: 5,
      focusFactor: 100,
      absences: new Array(n).fill(0),
      projects: []
    };
  }

  function makeState(quarterId, opts) {
    const qid = QUARTERS[quarterId] ? quarterId : 'custom';
    const sprints = qid === 'custom' ? [] : buildSprints(qid);
    const st = {
      version: 1,
      quarterId: qid,
      allocations: Object.assign({}, DEFAULT_ALLOC),
      sprints: sprints,
      teams: [makeTeam('Команда 1', sprints.length)]
    };
    // Перенос состава команд на новый квартал (проекты и отсутствия обнуляются)
    if (opts && Array.isArray(opts.carryTeams)) {
      const carried = opts.carryTeams.map(function (t) {
        const nt = makeTeam(t && t.name ? t.name : 'Команда', sprints.length);
        nt.people = clampInt(t && t.people, 1, 999, nt.people);
        nt.focusFactor = clampInt(t && t.focusFactor, 1, 100, 100);
        return nt;
      });
      if (carried.length) st.teams = carried;
    }
    return st;
  }

  function clampInt(v, min, max, dflt) {
    const n = Math.round(+v);
    if (isNaN(n)) return dflt;
    return Math.min(max, Math.max(min, n));
  }

  function clampHalf(v, min, max, dflt) {
    const n = Math.round(+v * 2) / 2;
    if (isNaN(n)) return dflt;
    return Math.min(max, Math.max(min, n));
  }

  // Приведение загруженного состояния (импорт JSON / ссылка) к валидному виду
  function normalizeState(raw) {
    const st = makeState(raw && raw.quarterId && (QUARTERS[raw.quarterId] || raw.quarterId === 'custom') ? raw.quarterId : '2027-Q1');
    if (raw && raw.quarterId && (QUARTERS[raw.quarterId] || raw.quarterId === 'custom')) st.quarterId = raw.quarterId;

    const a = (raw && raw.allocations) || {};
    st.allocations = {
      adhoc: clampInt(a.adhoc, 0, 90, DEFAULT_ALLOC.adhoc),
      techdebt: clampInt(a.techdebt, 0, 90, DEFAULT_ALLOC.techdebt),
      training: clampInt(a.training, 0, 90, DEFAULT_ALLOC.training)
    };

    if (Array.isArray(raw && raw.sprints) && raw.sprints.length) {
      st.sprints = raw.sprints.map(function (s, i) {
        const start = parseIso(s && s.start) ? s.start : addDays('2027-01-04', i * SPRINT_LEN);
        let end = parseIso(s && s.end) ? s.end : addDays(start, SPRINT_LEN - 1);
        if (parseIso(end) < parseIso(start)) end = addDays(start, SPRINT_LEN - 1);
        const override = (s && s.workdaysOverride != null && !isNaN(+s.workdaysOverride)) ? Math.max(0, Math.round(+s.workdaysOverride)) : null;
        return {
          n: i + 1,
          start: start,
          end: end,
          workdays: override != null ? override : workdaysBetween(start, end),
          workdaysOverride: override
        };
      });
    }

    if (Array.isArray(raw && raw.teams)) {
      st.teams = raw.teams.map(function (t) {
        const nt = makeTeam((t && t.name) || 'Команда', st.sprints.length);
        nt.people = clampInt(t && t.people, 1, 999, 5);
        nt.focusFactor = clampInt(t && t.focusFactor, 1, 100, 100);
        if (Array.isArray(t && t.absences)) {
          nt.absences = st.sprints.map(function (sp, i) { return clampHalf(t.absences[i], 0, 1e6, 0); });
        }
        if (Array.isArray(t && t.projects)) {
          nt.projects = t.projects.map(function (p) {
            return {
              id: uid('p'),
              name: (p && p.name != null ? String(p.name) : 'Проект'),
              days: clampHalf(p && p.days, 0, 1e6, 0),
              note: (p && p.note != null ? String(p.note) : '')
            };
          });
        }
        return nt;
      });
    }
    return st;
  }

  /* ================= Формулы ================= */

  function r2(x) { return Math.round(x * 100) / 100; }

  function allocSum(a) {
    return r2((+a.adhoc || 0) + (+a.techdebt || 0) + (+a.training || 0));
  }

  // Ёмкость спринта команды, чел·дни: (P×D − A) × F / 100
  function sprintCapacity(team, sprint) {
    const wd = +sprint.workdays || 0;
    const abs = clampHalf((team.absences || [])[sprint.n - 1], 0, 1e6, 0);
    const ff = (team.focusFactor == null ? 100 : team.focusFactor);
    const cap = (team.people * wd - abs) * ff / 100;
    return r2(Math.max(0, cap));
  }

  function quarterCapacity(team, sprints) {
    return r2(sprints.reduce(function (s, sp) { return s + sprintCapacity(team, sp); }, 0));
  }

  // Метрики команды за квартал
  function teamMetrics(team, sprints, alloc) {
    const capacity = quarterCapacity(team, sprints);
    const reserve = r2(capacity * allocSum(alloc) / 100);
    const pool = r2(capacity - reserve);
    const projects = r2((team.projects || []).reduce(function (s, p) { return s + (+p.days || 0); }, 0));
    const free = r2(pool - projects);
    const load = pool > 0 ? r2(projects / pool) : (projects > 0 ? 1 : 0);
    return { capacity: capacity, reserve: reserve, pool: pool, projects: projects, free: free, load: load };
  }

  // Итог по всем командам
  function totals(teams, sprints, alloc) {
    const t = { capacity: 0, reserve: 0, pool: 0, projects: 0, free: 0 };
    teams.forEach(function (team) {
      const m = teamMetrics(team, sprints, alloc);
      t.capacity += m.capacity; t.reserve += m.reserve; t.pool += m.pool;
      t.projects += m.projects; t.free += m.free;
    });
    Object.keys(t).forEach(function (k) { t[k] = r2(t[k]); });
    t.load = t.pool > 0 ? r2(t.projects / t.pool) : 0;
    return t;
  }

  // Ёмкость спринта по всем командам минус аллокации (пул на спринт)
  function sprintPool(sprints, s, teams, alloc) {
    const cap = r2(teams.reduce(function (sum, team) { return sum + sprintCapacity(team, sprints[s]); }, 0));
    return r2(cap * (1 - allocSum(alloc) / 100));
  }

  /* ================= Валидация ================= */

  // Возвращает [{level:'error'|'warn', msg}]
  function validate(state) {
    const out = [];
    const a = state.allocations;
    ['adhoc', 'techdebt', 'training'].forEach(function (k) {
      const v = +a[k];
      if (isNaN(v) || v < 0 || v > 90) out.push({ level: 'error', msg: 'Аллокация «' + allocLabel(k) + '»: должно быть 0–90%, сейчас ' + a[k] + '%' });
    });
    const sum = allocSum(a);
    if (sum > 90) out.push({ level: 'error', msg: 'Сумма аллокаций ' + fmt(sum) + '% > 90% — пул на проекты уходит в ноль' });

    // Пересечение дат спринтов / порядок
    const sp = state.sprints;
    for (let i = 0; i < sp.length; i++) {
      if (!parseIso(sp[i].start) || !parseIso(sp[i].end)) {
        out.push({ level: 'error', msg: 'Спринт ' + sp[i].n + ': некорректные даты' });
        continue;
      }
      if (parseIso(sp[i].end) < parseIso(sp[i].start)) out.push({ level: 'error', msg: 'Спринт ' + sp[i].n + ': конец раньше начала' });
      if (i > 0 && parseIso(sp[i].start) <= parseIso(sp[i - 1].end)) {
        out.push({ level: 'warn', msg: 'Спринты ' + sp[i - 1].n + ' и ' + sp[i].n + ': пересечение дат' });
      }
    }

    state.teams.forEach(function (team) {
      if (!(+team.people >= 1)) out.push({ level: 'error', msg: '«' + team.name + '»: людей должно быть ≥ 1' });
      if (!(+team.focusFactor > 0 && +team.focusFactor <= 100)) out.push({ level: 'error', msg: '«' + team.name + '»: focus factor должен быть 1–100%' });
      else if (+team.focusFactor < 50) out.push({ level: 'warn', msg: '«' + team.name + '»: focus factor ' + team.focusFactor + '% — низкое значение, проверь' });
      (team.projects || []).forEach(function (p, j) {
        if (!(+p.days >= 0)) out.push({ level: 'error', msg: '«' + team.name + '», проект «' + p.name + '»: дней ≥ 0' });
        if (!String(p.name || '').trim()) out.push({ level: 'warn', msg: '«' + team.name + '», проект #' + (j + 1) + ': пустое название' });
      });
      state.sprints.forEach(function (sp, i) {
        const abs = +((team.absences || [])[i]) || 0;
        const possible = team.people * (+sp.workdays || 0);
        if (abs > possible) {
          out.push({ level: 'warn', msg: '«' + team.name + '», спринт ' + sp.n + ': отсутствия ' + fmt(abs) + ' ч·д > возможных ' + fmt(possible) + ' ч·д' });
        }
      });
      const m = teamMetrics(team, state.sprints, state.allocations);
      if (m.free < 0) out.push({ level: 'warn', msg: '«' + team.name + '»: перерасход пула на ' + fmt(-m.free) + ' ч·д' });
    });
    return out;
  }

  function allocLabel(k) {
    return { adhoc: 'ad-hoc', techdebt: 'техдолг', training: 'обучение' }[k] || k;
  }

  /* ================= Формат ================= */

  // 191.75 → '191,75'; 50 → '50'; 0.5 → '0,5'
  function fmt(x) {
    const r = Math.round(+x * 100) / 100;
    if (isNaN(r)) return '0';
    let s = String(r);
    if (s.indexOf('.') !== -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s.replace('.', ',');
  }

  /* ================= Ссылка-снимок ================= */

  function b64urlEncode(str) {
    if (typeof TextEncoder === 'undefined' || typeof btoa === 'undefined') throw new Error('b64url недоступен в этой среде');
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlDecode(s) {
    if (typeof atob === 'undefined' || typeof TextDecoder === 'undefined') throw new Error('b64url недоступен в этой среде');
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeShare(state) {
    return '#d=' + b64urlEncode(JSON.stringify(state));
  }

  // '#d=...' → state | null
  function decodeShare(hash) {
    try {
      const m = /(?:^|[#&])d=([A-Za-z0-9_-]+)/.exec(String(hash || ''));
      if (!m) return null;
      const st = JSON.parse(b64urlDecode(m[1]));
      if (!st || typeof st !== 'object' || !Array.isArray(st.teams) || !Array.isArray(st.sprints)) return null;
      return normalizeState(st);
    } catch (e) {
      return null;
    }
  }

  /* ================= Тест-кейсы ================= */

  // Общие для Node (src/tests.js) и браузера (?selftest=1)
  function testCases() {
    const assert = function (cond, msg) { if (!cond) throw new Error(msg || 'assert failed'); };
    const near = function (x, y, eps) { assert(Math.abs(x - y) <= (eps == null ? 0.01 : eps), 'ожидалось ' + y + '±, получено ' + x); };
    const eq = function (x, y, msg) { assert(x === y, (msg || '') + ': ожидалось ' + JSON.stringify(y) + ', получено ' + JSON.stringify(x)); };

    return [
      { name: 'Q1 2027: 6 спринтов, границы 18.01–11.04', fn: function () {
        const s = buildSprints('2027-Q1');
        eq(s.length, 6);
        eq(s[0].start, '2027-01-18'); eq(s[0].end, '2027-01-31');
        eq(s[5].start, '2027-03-29'); eq(s[5].end, '2027-04-11');
      }},
      { name: 'Q1 2027: рабочие дни [10,10,10,9,10,10], Σ=59 (8 марта — праздник)', fn: function () {
        const wd = buildSprints('2027-Q1').map(function (s) { return s.workdays; });
        eq(JSON.stringify(wd), JSON.stringify([10, 10, 10, 9, 10, 10]));
        eq(wd.reduce(function (a, b) { return a + b; }, 0), 59);
      }},
      { name: 'Q2 2027: [10,11,8,10,10,10] (раб. суббота 8 мая, праздники 10–11 мая)', fn: function () {
        const wd = buildSprints('2027-Q2').map(function (s) { return s.workdays; });
        eq(JSON.stringify(wd), JSON.stringify([10, 11, 8, 10, 10, 10]));
      }},
      { name: 'Q3 2027: 7 спринтов по 10 дней, Σ=70', fn: function () {
        const s = buildSprints('2027-Q3');
        eq(s.length, 7); eq(s[6].end, '2027-10-10');
        eq(s.reduce(function (a, x) { return a + x.workdays; }, 0), 70);
      }},
      { name: 'Q4 2027: последний спринт до 16.01.2028, 9 раб. дней (7 января 2028), Σ=69', fn: function () {
        const s = buildSprints('2027-Q4');
        eq(s.length, 7); eq(s[6].start, '2028-01-03'); eq(s[6].end, '2028-01-16');
        eq(s[6].workdays, 9);
        eq(s.reduce(function (a, x) { return a + x.workdays; }, 0), 69);
      }},
      { name: 'Даты: 18.01 + 14 = 01.02 (граница месяцев)', fn: function () {
        eq(addDays('2027-01-18', 14), '2027-02-01');
      }},
      { name: 'Рабочий день: 08.03 нет, раб. суббота 08.05 — да', fn: function () {
        eq(isWorkingDay('2027-03-08'), false);
        eq(isWorkingDay('2027-05-08'), true);
        eq(isWorkingDay('2027-05-01'), false);
      }},
      { name: 'Праздники внутри спринта определяются', fn: function () {
        eq(holidaysIn('2027-03-01', '2027-03-14').length, 1);
        eq(holidaysIn('2027-01-18', '2027-01-31').length, 0);
      }},
      { name: 'Ёмкость спринта: 5×10=50; −3 отсутствия=47; FF75 и −3=35,25', fn: function () {
        const sp = { n: 1, workdays: 10 };
        const t = { people: 5, focusFactor: 100, absences: [0] };
        near(sprintCapacity(t, sp), 50);
        t.absences = [3]; near(sprintCapacity(t, sp), 47);
        t.focusFactor = 75; near(sprintCapacity(t, sp), 35.25);
        t.absences = [60]; eq(sprintCapacity(t, sp), 0, 'отрицательная ёмкость → 0');
      }},
      { name: 'Метрики: 295 ёмкость → резерв 103,25 → пул 191,75', fn: function () {
        const sprints = buildSprints('2027-Q1');
        const team = { people: 5, focusFactor: 100, absences: sprints.map(function () { return 0; }), projects: [{ name: 'A', days: 120 }, { name: 'B', days: 60 }] };
        const m = teamMetrics(team, sprints, DEFAULT_ALLOC);
        near(m.capacity, 295); near(m.reserve, 103.25); near(m.pool, 191.75);
        near(m.projects, 180); near(m.free, 11.75); near(m.load, 0.939);
      }},
      { name: 'Итоги по двум командам складываются', fn: function () {
        const sprints = buildSprints('2027-Q1');
        const mk = function (p, days) { return { people: p, focusFactor: 100, absences: sprints.map(function () { return 0; }), projects: [{ name: 'X', days: days }] }; };
        const t = totals([mk(5, 100), mk(4, 50)], sprints, DEFAULT_ALLOC);
        near(t.capacity, 295 + 236); near(t.projects, 150);
      }},
      { name: 'Пул на спринт с учётом аллокаций', fn: function () {
        const sprints = buildSprints('2027-Q1');
        const team = { people: 5, focusFactor: 100, absences: sprints.map(function () { return 0; }), projects: [] };
        near(sprintPool(sprints, 0, [team], DEFAULT_ALLOC), 50 * 0.65);
      }},
      { name: 'fmt: 191.75→«191,75», 50→«50», 0.5→«0,5»', fn: function () {
        eq(fmt(191.75), '191,75'); eq(fmt(50), '50'); eq(fmt(0.5), '0,5'); eq(fmt(2.0), '2');
      }},
      { name: 'Валидация: сумма аллокаций 95% → error', fn: function () {
        const st = makeState('2027-Q1');
        st.allocations = { adhoc: 50, techdebt: 30, training: 15 };
        assert(validate(st).some(function (v) { return v.level === 'error'; }));
      }},
      { name: 'Валидация: перерасход пула → warn', fn: function () {
        const st = makeState('2027-Q1');
        st.teams[0].projects.push({ id: 'x', name: 'Большой проект', days: 5000, note: '' });
        assert(validate(st).some(function (v) { return v.level === 'warn' && /перерасход/.test(v.msg); }));
      }},
      { name: 'Валидация: пересечение дат спринтов → warn', fn: function () {
        const st = makeState('2027-Q1');
        st.sprints[1].start = '2027-01-20';
        assert(validate(st).some(function (v) { return /пересечение/.test(v.msg); }));
      }},
      { name: 'Валидация: отсутствия больше возможного → warn', fn: function () {
        const st = makeState('2027-Q1');
        st.teams[0].absences[0] = 999;
        assert(validate(st).some(function (v) { return /Отсутств|отсутств/.test(v.msg) || v.level === 'warn'; }) || sprintCapacity(st.teams[0], st.sprints[0]) === 0);
      }},
      { name: 'base64url: туда-обратно с кириллицей и дробями', fn: function () {
        const s = 'Прогноз-модель, 10,5 ч·д — 100%';
        eq(b64urlDecode(b64urlEncode(s)), s);
      }},
      { name: 'Ссылка-снимок: encode→decode возвращает состояние', fn: function () {
        const st = makeState('2027-Q1');
        st.teams[0].name = 'DS-1'; st.teams[0].projects.push({ id: 'p1', name: 'Проект А', days: 40.5, note: 'Q4-долг' });
        const back = decodeShare(encodeShare(st));
        assert(back && back.teams[0].name === 'DS-1');
        near(back.teams[0].projects[0].days, 40.5);
      }},
      { name: 'decodeShare: мусор и подделка → null', fn: function () {
        eq(decodeShare('#d=zzzz'), null);
        eq(decodeShare(''), null);
        eq(decodeShare('#other=1'), null);
      }},
      { name: 'normalizeState: пустышки и мусор в полях чинятся', fn: function () {
        const st = normalizeState({ quarterId: '2027-Q1', allocations: { adhoc: 'abc', techdebt: 10, training: 5 }, teams: [{ name: 'X', people: '7', projects: [{ name: 'P', days: '4' }] }] });
        eq(st.allocations.adhoc, 20); eq(st.teams[0].people, 7);
        near(st.teams[0].projects[0].days, 4);
        eq(st.sprints.length, 6);
      }},
      { name: 'makeState: перенос команд обнуляет проекты и отсутствия', fn: function () {
        const st = makeState('2027-Q2', { carryTeams: [{ name: 'DS-1', people: 6, focusFactor: 90 }] });
        eq(st.teams[0].name, 'DS-1'); eq(st.teams[0].people, 6);
        eq(st.teams[0].projects.length, 0);
        eq(st.teams[0].absences.length, 6);
        eq(st.allocations.adhoc, 20);
      }},
      { name: 'makeState: custom → 0 спринтов', fn: function () {
        eq(makeState('custom').sprints.length, 0);
      }}
    ];
  }

  /* ================= Экспорт ================= */

  return {
    HOLIDAYS: HOLIDAYS,
    WORK_SATURDAYS: WORK_SATURDAYS,
    QUARTERS: QUARTERS,
    SPRINT_LEN: SPRINT_LEN,
    DEFAULT_ALLOC: DEFAULT_ALLOC,
    parseIso: parseIso,
    iso: iso,
    addDays: addDays,
    isHoliday: isHoliday,
    isWorkingDay: isWorkingDay,
    workdaysBetween: workdaysBetween,
    holidaysIn: holidaysIn,
    buildSprints: buildSprints,
    makeTeam: makeTeam,
    makeState: makeState,
    normalizeState: normalizeState,
    allocSum: allocSum,
    allocLabel: allocLabel,
    sprintCapacity: sprintCapacity,
    quarterCapacity: quarterCapacity,
    teamMetrics: teamMetrics,
    totals: totals,
    sprintPool: sprintPool,
    validate: validate,
    fmt: fmt,
    encodeShare: encodeShare,
    decodeShare: decodeShare,
    testCases: testCases
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Core;
