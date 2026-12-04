/* AC:NH Notes, plain JavaScript with no build step and no dependencies.
 * Data comes from js/data.js (window.ACNH).
 * Progress is kept in localStorage under the same key and shape the old Vue build used ("vuex"),
 * so existing caught lists and todos carry over. */
(function () {
  'use strict';

  var DATA = window.ACNH;
  var STORAGE_KEY = 'vuex';
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DAILY_RESET_HOUR = 5;

  var FILTERS = [
    { id: 'active', label: 'Now' },
    { id: 'active_soon', label: 'This month' },
    { id: 'leaving', label: 'Leaving' },
    { id: 'coming', label: 'Arriving' },
    { id: 'all', label: 'All' }
  ];

  var ICONS = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    shadow: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><ellipse cx="12" cy="13" rx="9" ry="5" opacity=".7"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
  };

  /* ---------- Helpers ---------- */

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function $(selector, root) { return (root || document).querySelector(selector); }

  function formatHour(h) {
    h = ((h % 24) + 24) % 24;
    var suffix = h >= 12 ? 'PM' : 'AM';
    var hour = h % 12 === 0 ? 12 : h % 12;
    return hour + ' ' + suffix;
  }

  function formatClock(date) {
    var h = date.getHours();
    var m = date.getMinutes();
    return (h % 12 === 0 ? 12 : h % 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h >= 12 ? 'PM' : 'AM');
  }

  function formatDuration(minutes) {
    minutes = Math.max(1, Math.round(minutes));
    if (minutes < 60) return minutes + 'm';
    var h = Math.floor(minutes / 60);
    var m = minutes % 60;
    return m ? h + 'h ' + m + 'm' : h + 'h';
  }

  function formatBells(n) {
    return Number(n).toLocaleString('en-US');
  }

  function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /* ---------- Storage ---------- */

  function defaultCritterProfile() {
    return { filters: { active: 'active_soon', hemisphere: 'northern', hidden: [], show_hidden: false, sort: 'name' } };
  }

  function loadProfile() {
    var profile = null;
    try {
      var stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (stored && stored.profile) profile = stored.profile;
    } catch (e) { /* ignore broken storage */ }

    profile = profile || {};
    ['bugs', 'fish'].forEach(function (type) {
      var base = defaultCritterProfile();
      var existing = profile[type] || {};
      var filters = Object.assign(base.filters, existing.filters || {});
      if (!Array.isArray(filters.hidden)) filters.hidden = [];
      profile[type] = Object.assign({}, existing, { filters: filters });
    });
    if (!Array.isArray(profile.todos)) profile.todos = [];
    profile.flower = profile.flower || 'roses';
    return profile;
  }

  var profile = loadProfile();

  function saveProfile() {
    ['bugs', 'fish'].forEach(function (type) {
      profile[type].uncaught = uncaughtCount(type);
    });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ initialized: true, profile: profile }));
    } catch (e) { /* private mode or full storage */ }
  }

  function hemisphere() {
    return profile.bugs.filters.hemisphere === 'southern' ? 'southern' : 'northern';
  }

  function setHemisphere(value) {
    profile.bugs.filters.hemisphere = value;
    profile.fish.filters.hemisphere = value;
    saveProfile();
  }

  /* ---------- Critter timing ---------- */

  function parseHour(text) {
    var m = /(\d{1,2})\s*(AM|PM)/i.exec(text);
    if (!m) return 0;
    var h = parseInt(m[1], 10) % 12;
    if (m[2].toUpperCase() === 'PM') h += 12;
    return h;
  }

  var rangeCache = {};
  function ranges(item) {
    if (rangeCache[item.time]) return rangeCache[item.time];
    var result;
    if (/all day/i.test(item.time)) {
      result = [[0, 24]];
    } else {
      result = item.time.split('&').map(function (part) {
        var bits = part.split('-');
        return [parseHour(bits[0]), parseHour(bits[1])];
      });
    }
    rangeCache[item.time] = result;
    return result;
  }

  function inRange(hour, range) {
    var s = range[0], e = range[1];
    if (e - s === 24) return true;
    return s < e ? hour >= s && hour < e : hour >= s || hour < e;
  }

  function monthsFor(item) {
    return hemisphere() === 'southern' ? item.south : item.north;
  }

  function availableInMonth(item, monthIndex) {
    return monthsFor(item).indexOf(monthIndex + 1) !== -1;
  }

  function isAllDay(item) {
    return /all day/i.test(item.time);
  }

  /* Minutes from now until the given hour of the day (always in the future, up to 24h). */
  function minutesUntilHour(now, hour) {
    var target = new Date(now);
    target.setHours(hour % 24, 0, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    return (target - now) / 60000;
  }

  function critterState(item, now) {
    var month = now.getMonth();
    var hour = now.getHours() + now.getMinutes() / 60;
    var thisMonth = availableInMonth(item, month);
    var nextMonth = availableInMonth(item, (month + 1) % 12);
    var state = { thisMonth: thisMonth, nextMonth: nextMonth, active: false, minutes: Infinity };

    if (!thisMonth) {
      var months = monthsFor(item);
      for (var i = 1; i <= 12; i++) {
        var idx = (month + i) % 12;
        if (months.indexOf(idx + 1) !== -1) {
          state.text = i === 1 ? 'Arrives next month' : 'Back in ' + MONTH_NAMES[idx];
          break;
        }
      }
      state.cls = i === 1 ? 'later' : '';
      return state;
    }

    if (isAllDay(item)) {
      state.active = true;
      state.text = nextMonth ? 'Here all day' : 'All day · leaves after ' + MONTH_NAMES[month];
      state.cls = nextMonth ? 'now' : 'soon';
      return state;
    }

    var current = ranges(item).filter(function (r) { return inRange(hour, r); })[0];
    if (current) {
      var left = minutesUntilHour(now, current[1]);
      state.active = true;
      state.minutes = left;
      if (left <= 45) {
        state.cls = 'urgent';
        state.text = 'Leaves in ' + formatDuration(left);
      } else if (left <= 150) {
        state.cls = 'soon';
        state.text = 'Leaves in ' + formatDuration(left);
      } else {
        state.cls = 'now';
        state.text = 'Here until ' + formatHour(current[1]);
      }
      return state;
    }

    var next = Infinity, nextHour = 0;
    ranges(item).forEach(function (r) {
      var m = minutesUntilHour(now, r[0]);
      if (m < next) { next = m; nextHour = r[0]; }
    });
    state.minutes = 10000 + next;
    state.cls = next <= 150 ? 'later' : '';
    state.text = next <= 150 ? 'Arrives in ' + formatDuration(next) : 'Arrives at ' + formatHour(nextHour);
    return state;
  }

  function isCaught(type, item) {
    return profile[type].filters.hidden.indexOf(item.id) !== -1;
  }

  function uncaughtCount(type) {
    var hidden = profile[type].filters.hidden;
    return DATA[type].filter(function (item) { return hidden.indexOf(item.id) === -1; }).length;
  }

  function visibleCritters(type, now) {
    var filters = profile[type].filters;
    var query = (ui.query[type] || '').trim().toLowerCase();

    var list = DATA[type].map(function (item) {
      return { item: item, state: critterState(item, now), caught: isCaught(type, item) };
    });

    list = list.filter(function (row) {
      var s = row.state;
      switch (filters.active) {
        case 'active': if (!s.active) return false; break;
        case 'active_soon': if (!s.thisMonth) return false; break;
        case 'leaving': if (!(s.thisMonth && !s.nextMonth)) return false; break;
        case 'coming': if (!(!s.thisMonth && s.nextMonth)) return false; break;
      }
      if (!filters.show_hidden && row.caught) return false;
      if (query) {
        var hay = (row.item.name + ' ' + row.item.location).toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });

    var sort = filters.sort || 'name';
    list.sort(function (a, b) {
      if (sort === 'price') return b.item.price - a.item.price || a.item.name.localeCompare(b.item.name);
      if (sort === 'time') return a.state.minutes - b.state.minutes || a.item.name.localeCompare(b.item.name);
      return a.item.name.localeCompare(b.item.name);
    });
    return list;
  }

  function imageFor(type, item) {
    return 'assets/images/' + type + '/' + (item.image || item.id) + '.png';
  }

  /* ---------- UI state ---------- */

  var ui = {
    route: 'bugs',
    query: { bugs: '', fish: '' }
  };

  var ROUTES = {
    bugs: { title: 'Bugs', icon: 'assets/images/tools/net.png', render: function () { return renderCritters('bugs'); } },
    fish: { title: 'Fish', icon: 'assets/images/tools/fishing-rod.png', render: function () { return renderCritters('fish'); } },
    flowers: { title: 'Flowers', icon: 'assets/images/flowers/tulips-red.png', render: renderFlowers },
    todos: { title: 'Todos', icon: 'assets/images/tools/watering-can.png', render: renderTodos }
  };

  /* ---------- Rendering: header & tabs ---------- */

  function renderClock() {
    var now = new Date();
    var day = now.toLocaleDateString('en-US', { weekday: 'short' });
    var date = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    var h = now.getHours();
    $('#clock').innerHTML =
      '<span class="clock-badge" aria-hidden="true">' + (h >= 6 && h < 18 ? '☀️' : '🌙') + '</span>' +
      '<span><span class="clock-time fink">' + esc(formatClock(now)) + '</span><br>' +
      '<span class="clock-date">' + esc(day + ' · ' + date) + '</span></span>';
  }

  function renderHemisphere() {
    var current = hemisphere();
    $('#hemisphere').innerHTML = ['northern', 'southern'].map(function (h) {
      return '<button type="button" data-hemisphere="' + h + '" aria-pressed="' + (current === h) + '">' +
        (h === 'northern' ? 'North' : 'South') + '</button>';
    }).join('');
  }

  function undoneTodos() {
    return DATA.todos.filter(function (t) { return !todoDoneAt(t.id); }).length;
  }

  function renderTabs() {
    var counts = { bugs: uncaughtCount('bugs'), fish: uncaughtCount('fish'), todos: undoneTodos() };
    $('#tabs').innerHTML = Object.keys(ROUTES).map(function (key) {
      var r = ROUTES[key];
      var count = counts[key];
      var label = count !== undefined ? (key === 'todos' ? count + ' left today' : count + ' uncaught') : '';
      return '<a class="tab" href="#/' + key + '"' + (ui.route === key ? ' aria-current="page"' : '') + '>' +
        '<img src="' + r.icon + '" alt="" width="30" height="30">' +
        '<span>' + r.title + '</span>' +
        (count !== undefined ? '<span class="count" title="' + label + '"><span class="visually-hidden">(' + label + ')</span><span aria-hidden="true">' + count + '</span></span>' : '') +
        '</a>';
    }).join('');
  }

  /* ---------- Rendering: critters ---------- */

  function renderCritters(type) {
    var filters = profile[type].filters;
    var noun = type === 'bugs' ? 'bugs' : 'fish';
    var total = DATA[type].length;
    var caught = total - uncaughtCount(type);

    var html =
      '<section class="panel">' +
      '<h1 class="panel-label fink">' + capitalize(noun) + '</h1>' +
      '<div class="progress">' +
        '<span>' + caught + ' / ' + total + ' caught</span>' +
        '<div class="progress-track" role="progressbar" aria-label="' + capitalize(noun) + ' caught" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + caught + '">' +
          '<div class="progress-fill" style="width:' + (caught / total * 100).toFixed(1) + '%"></div>' +
        '</div>' +
      '</div>' +
      '<div class="toolbar">' +
        '<label class="search"><span class="visually-hidden">Search ' + noun + '</span>' + ICONS.search +
          '<input type="search" id="search" placeholder="Search ' + noun + ' or places…" value="' + esc(ui.query[type]) + '" autocomplete="off"></label>' +
        '<label><span class="visually-hidden">Sort</span><select class="select" id="sort">' +
          [['name', 'A → Z'], ['price', 'Most bells'], ['time', 'Leaving soonest']].map(function (o) {
            return '<option value="' + o[0] + '"' + (filters.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
        '</select></label>' +
        '<label class="toggle"><input type="checkbox" id="show-caught"' + (filters.show_hidden ? ' checked' : '') + '><span class="switch"></span>Show caught</label>' +
        '<div class="segmented" role="group" aria-label="Show">' +
          FILTERS.map(function (f) {
            return '<button type="button" data-filter="' + f.id + '" aria-pressed="' + (filters.active === f.id) + '">' + f.label + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="grid" id="critter-grid" aria-live="polite"></div>' +
      (type === 'fish'
        ? '<p class="tip">Rivers and ponds can appear on every cliff level. A pond with a waterfall counts as a river. Sea fish can also be caught from the pier.</p>'
        : '') +
      '</section>';
    return html;
  }

  function renderCritterGrid(type, quiet) {
    var grid = $('#critter-grid');
    if (!grid) return;
    var now = new Date();
    var list = visibleCritters(type, now);
    var month = now.getMonth();
    var noun = type === 'bugs' ? 'bugs' : 'fish';

    var focusedId = document.activeElement && grid.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null;
    var focusedAction = focusedId ? document.activeElement.getAttribute('data-action') : null;

    grid.classList.toggle('quiet', !!quiet);

    if (!list.length) {
      var hint = ui.query[type] ? 'Try another search, or switch to “All”.' : 'Try another filter, or turn on “Show caught”.';
      grid.innerHTML = '<div class="empty"><span class="fink">No ' + noun + ' here!</span>' + hint + '</div>';
      return;
    }

    grid.innerHTML = list.map(function (row, i) {
      var item = row.item, s = row.state;
      var months = monthsFor(item);
      var classes = 'critter' + (s.active ? '' : ' is-away') + (row.caught ? ' is-caught' : '');
      return '<article class="' + classes + '" style="animation-delay:' + Math.min(i, 16) * 18 + 'ms">' +
        '<button type="button" class="thumb" data-action="preview" data-id="' + esc(item.id) + '" aria-label="View image of ' + esc(item.name) + '">' +
          '<img src="' + imageFor(type, item) + '" alt="" loading="lazy" width="56" height="56"></button>' +
        '<div class="critter-head"><h2 class="critter-name">' + esc(item.name) +
          (item.rare ? '<span class="rare">Rare</span>' : '') + '</h2>' +
          '<span class="bells" title="Sells for ' + formatBells(item.price) + ' bells">' + formatBells(item.price) + '</span></div>' +
        '<span class="status ' + (s.cls || '') + '">' + esc(s.text) + '</span>' +
        '<div class="meta">' +
          '<span>' + ICONS.pin + esc(item.location) + '</span>' +
          '<span>' + ICONS.clock + esc(item.time) + '</span>' +
          (item.shadow ? '<span>' + ICONS.shadow + 'Shadow ' + esc(item.shadow) + '</span>' : '') +
        '</div>' +
        '<div class="months" aria-label="Available months: ' + months.map(function (m) { return MONTH_NAMES[m - 1]; }).join(', ') + '">' +
          MONTHS.map(function (m, idx) {
            var cls = (months.indexOf(idx + 1) !== -1 ? 'on' : '') + (idx === month ? ' current' : '');
            return '<span class="' + cls + '" aria-hidden="true">' + m.charAt(0) + '</span>';
          }).join('') +
        '</div>' +
        '<button type="button" class="catch-btn" data-action="toggle-caught" data-id="' + esc(item.id) + '" aria-pressed="' + row.caught + '">' +
          '<img src="' + (type === 'bugs' ? 'assets/images/tools/net.png' : 'assets/images/tools/fishing-rod.png') + '" alt="">' +
          (row.caught ? 'Caught!' : 'Mark as caught') +
        '</button>' +
      '</article>';
    }).join('');

    if (focusedId) {
      var again = grid.querySelector('[data-id="' + focusedId + '"][data-action="' + focusedAction + '"]');
      if (again) again.focus();
    }
  }

  /* ---------- Rendering: flowers ---------- */

  function flowerImage(flower, color) {
    return 'assets/images/flowers/' + flower.name + '-' + color.replace(/ .*/, '') + '.png';
  }

  function bloom(flower, color, isResult) {
    var hybrid = color.indexOf('(bred)') !== -1;
    var name = color.replace(/ \(bred\)/, '');
    return '<div class="bloom' + (isResult ? ' result' : '') + '">' +
      '<img src="' + flowerImage(flower, color) + '" alt="" loading="lazy">' +
      (isResult && color === 'gold' ? '<img class="can" src="assets/images/tools/golden-watering-can.png" alt="" title="Use the golden watering can">' : '') +
      '<span>' + esc(name) + '</span>' +
      (hybrid ? '<span class="hybrid-tag">hybrid</span>' : '') +
      '</div>';
  }

  function renderFlowers() {
    var current = DATA.flowers.filter(function (f) { return f.name === profile.flower; })[0] || DATA.flowers[0];
    var sorted = DATA.flowers.slice().sort(function (a, b) { return a.name.localeCompare(b.name); });

    return '<section class="panel">' +
      '<h1 class="panel-label fink">Flowers</h1>' +
      '<p class="panel-note" style="margin-bottom:14px">Water flowers and plant them next to each other for a chance at hybrid colours. A <strong>hybrid</strong> tag means that parent has to be bred itself, not bought as seeds.</p>' +
      '<div class="flower-picker" role="group" aria-label="Flower type">' +
        sorted.map(function (f) {
          return '<button type="button" class="flower-chip" data-flower="' + f.name + '" aria-pressed="' + (f === current) + '">' +
            '<img src="' + flowerImage(f, f.colors[0]) + '" alt="">' + capitalize(f.name) + '</button>';
        }).join('') +
      '</div>' +
      '<div class="colors-row"><span>Seed colours:</span>' +
        current.colors.map(function (c) {
          return '<span class="pill"><img src="' + flowerImage(current, c) + '" alt="">' + esc(c) + '</span>';
        }).join('') +
      '</div>' +
      '<div class="breeds">' +
        current.breeding.map(function (b, i) {
          return '<div class="breed" style="animation-delay:' + i * 30 + 'ms" aria-label="' + esc(b.color_1 + ' plus ' + b.color_2 + ' gives ' + b.result) + '">' +
            bloom(current, b.color_1) + '<span class="op" aria-hidden="true">+</span>' +
            bloom(current, b.color_2) + '<span class="op" aria-hidden="true">=</span>' +
            bloom(current, b.result, true) +
            '</div>';
        }).join('') +
      '</div>' +
      (current.name === 'roses' ? '<p class="tip">Gold roses need black roses watered with the golden watering can.</p>' : '') +
      '</section>';
  }

  /* ---------- Rendering: todos ---------- */

  function todoRecord(id) {
    return profile.todos.filter(function (t) { return t.id === id; })[0];
  }

  function todoDoneAt(id) {
    var rec = todoRecord(id);
    return rec && rec.done_at ? new Date(rec.done_at) : null;
  }

  function setTodo(id, done) {
    var rec = todoRecord(id);
    if (!rec) {
      var source = DATA.todos.filter(function (t) { return t.id === id; })[0];
      rec = { name: source ? source.name : id, done_at: null, id: id };
      profile.todos.push(rec);
    }
    rec.done_at = done ? new Date().toISOString() : null;
    saveProfile();
  }

  function lastReset(now) {
    var boundary = new Date(now);
    boundary.setHours(DAILY_RESET_HOUR, 0, 0, 0);
    if (now < boundary) boundary.setDate(boundary.getDate() - 1);
    return boundary;
  }

  /* Clears todos ticked before the most recent 5 AM. Returns true if anything changed. */
  function autoResetTodos() {
    var boundary = lastReset(new Date());
    var changed = false;
    profile.todos.forEach(function (t) {
      if (t.done_at && new Date(t.done_at) < boundary) { t.done_at = null; changed = true; }
    });
    if (changed) saveProfile();
    return changed;
  }

  function renderTodos() {
    var total = DATA.todos.length;
    var done = total - undoneTodos();
    var now = new Date();
    var next = lastReset(now);
    next.setDate(next.getDate() + 1);

    return '<section class="panel">' +
      '<h1 class="panel-label fink">Daily todos</h1>' +
      '<div class="todo-head">' +
        '<p class="panel-note">Resets every day at <strong>5 AM</strong>, in ' + formatDuration((next - now) / 60000) + '.</p>' +
        '<button type="button" class="btn" data-action="reset-todos"' + (done ? '' : ' disabled') + '>Reset now</button>' +
      '</div>' +
      '<div class="progress">' +
        '<span>' + done + ' / ' + total + ' done</span>' +
        '<div class="progress-track" role="progressbar" aria-label="Todos done" aria-valuemin="0" aria-valuemax="' + total + '" aria-valuenow="' + done + '">' +
          '<div class="progress-fill" style="width:' + (done / total * 100).toFixed(1) + '%"></div>' +
        '</div>' +
      '</div>' +
      (done === total ? '<div class="all-done"><span class="fink">All done for today!</span>Time to relax on the beach.</div>' : '') +
      '<ul class="todo-list">' +
        DATA.todos.map(function (t) {
          var at = todoDoneAt(t.id);
          return '<li><button type="button" class="todo' + (at ? ' done' : '') + '" data-todo="' + esc(t.id) + '" aria-pressed="' + !!at + '">' +
            '<span class="check">' + ICONS.check + '</span>' +
            '<span class="label">' + esc(t.name) + '</span>' +
            (at ? '<span class="when">' + esc(formatClock(at)) + '</span>' : '') +
            '</button></li>';
        }).join('') +
      '</ul>' +
      '</section>';
  }

  /* ---------- Router ---------- */

  function currentRoute() {
    var key = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
    return ROUTES[key] ? key : 'bugs';
  }

  function render() {
    ui.route = currentRoute();
    var route = ROUTES[ui.route];
    document.title = route.title + ' · AC:NH Notes';
    renderTabs();
    renderHemisphere();
    $('#view').classList.remove('quiet');
    $('#view').innerHTML = route.render();
    if (ui.route === 'bugs' || ui.route === 'fish') renderCritterGrid(ui.route);
  }

  /* Re-render only the current view without entrance animations and keep the scroll position. */
  function refresh() {
    renderTabs();
    if (ui.route === 'bugs' || ui.route === 'fish') {
      var progress = $('#view .progress');
      var fresh = document.createElement('div');
      fresh.innerHTML = renderCritters(ui.route);
      var newProgress = fresh.querySelector('.progress');
      if (progress && newProgress) progress.replaceWith(newProgress);
      renderCritterGrid(ui.route, true);
    } else {
      var active = document.activeElement;
      var key = active && (active.getAttribute('data-todo') || active.getAttribute('data-flower'));
      $('#view').innerHTML = ROUTES[ui.route].render();
      $('#view').classList.add('quiet');
      if (key) {
        var again = $('[data-todo="' + key + '"], [data-flower="' + key + '"]');
        if (again) again.focus();
      }
    }
  }

  /* ---------- Events ---------- */

  function openPreview(type, id) {
    var item = DATA[type].filter(function (x) { return x.id === id; })[0];
    if (!item) return;
    var dialog = $('#preview');
    dialog.innerHTML =
      '<button type="button" class="close" data-action="close-preview" aria-label="Close">×</button>' +
      '<img src="' + imageFor(type, item) + '" alt="' + esc(item.name) + '">' +
      '<h2 class="fink">' + esc(item.name) + '</h2>' +
      '<p>' + esc(item.location) + ' · ' + formatBells(item.price) + ' bells</p>';
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closePreview() {
    var dialog = $('#preview');
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  document.addEventListener('click', function (e) {
    var t = e.target;

    var hemi = t.closest('[data-hemisphere]');
    if (hemi) { setHemisphere(hemi.getAttribute('data-hemisphere')); renderHemisphere(); refresh(); return; }

    var filter = t.closest('[data-filter]');
    if (filter) {
      profile[ui.route].filters.active = filter.getAttribute('data-filter');
      saveProfile();
      Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
        b.setAttribute('aria-pressed', String(b === filter));
      });
      renderCritterGrid(ui.route);
      return;
    }

    var action = t.closest('[data-action]');
    if (action) {
      var name = action.getAttribute('data-action');
      var id = action.getAttribute('data-id');
      if (name === 'preview') openPreview(ui.route, id);
      if (name === 'close-preview') closePreview();
      if (name === 'toggle-caught') {
        var hidden = profile[ui.route].filters.hidden;
        var idx = hidden.indexOf(id);
        if (idx === -1) hidden.push(id); else hidden.splice(idx, 1);
        saveProfile();
        refresh();
      }
      if (name === 'reset-todos') {
        profile.todos.forEach(function (rec) { rec.done_at = null; });
        saveProfile();
        refresh();
      }
      return;
    }

    var flower = t.closest('[data-flower]');
    if (flower) { profile.flower = flower.getAttribute('data-flower'); saveProfile(); refresh(); $('#view').classList.remove('quiet'); return; }

    var todo = t.closest('[data-todo]');
    if (todo) { var tid = todo.getAttribute('data-todo'); setTodo(tid, !todoDoneAt(tid)); refresh(); return; }

    if (t.id === 'preview') closePreview(); /* click on the backdrop */
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'search') {
      ui.query[ui.route] = e.target.value;
      renderCritterGrid(ui.route, true);
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'sort') {
      profile[ui.route].filters.sort = e.target.value;
      saveProfile();
      renderCritterGrid(ui.route);
    }
    if (e.target.id === 'show-caught') {
      profile[ui.route].filters.show_hidden = e.target.checked;
      saveProfile();
      renderCritterGrid(ui.route);
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && (ui.route === 'bugs' || ui.route === 'fish') && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      $('#search').focus();
    }
  });

  window.addEventListener('hashchange', function () { render(); window.scrollTo(0, 0); });

  /* Every minute (checked every 10 seconds): update the clock, the critter timers and the daily reset. */
  var lastMinute = -1;
  setInterval(function () {
    var now = new Date();
    if (now.getMinutes() === lastMinute) return;
    lastMinute = now.getMinutes();
    renderClock();
    var reset = autoResetTodos();
    var typing = document.activeElement && document.activeElement.id === 'search';
    if (ui.route === 'bugs' || ui.route === 'fish') { if (!typing) renderCritterGrid(ui.route, true); renderTabs(); }
    else if (ui.route === 'todos' || reset) refresh();
  }, 10000);

  /* ---------- Boot ---------- */

  autoResetTodos();
  saveProfile();
  renderClock();
  render();
})();
