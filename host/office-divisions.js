/* My AI Company host (new file, 2026-12-07) — Unified AI Office, phase 1.
 * Three rooms on one bridge, ALL drawn as the 2D isometric pixel-art room with every bot visible live (Alex's rule):
 *   My Office / Friend Office — that division's agents, its own AI director in the boss seat;
 *   Unified AI HQ — the same room with ALL agents (both directors on the command platform), plus a side panel
 *   (bottom sheet on phones) with the shared registry (each agent once + division badge), approvals, the bus,
 *   shared knowledge and consumption (visibility only, no budgets or limits). The panel never covers the room.
 * Works by filtering the loaded office.json per room before the engine / top bar / panel see it. */
(function (PO) {
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var ROOM_KEY = 'uao.room', ALIAS = { my: 'my-office', friend: 'friend-office', hq: 'hq' };
  var FULL = null, ROOM = null, extra = { messages: null, knowledge: null, at: 0 };
  var q = new URLSearchParams(location.search);
  ROOM = ALIAS[q.get('room')] || q.get('room') || (function () { try { return localStorage.getItem(ROOM_KEY); } catch (e) { return null; } })() || 'my-office';

  function divisions(d) { return (d && d.divisions) || []; }
  function divOf(d, id) { return divisions(d).find(function (x) { return x.id === id; }); }
  function divClass(id) { return id === 'friend-office' ? 'fo' : id === 'my-office' ? 'mo' : 'xx'; }
  function shortDiv(d, id) { var x = divOf(d, id); return x ? x.name : id || '—'; }

  /* the per-room view: agents of that division only, its director in the boss seat */
  function view(full) {
    if (!full || !divisions(full).length) return full;
    var room = ROOM === 'hq' || divOf(full, ROOM) ? ROOM : 'my-office';
    var dv = divOf(full, room), mine = divOf(full, 'my-office');
    var dirs = divisions(full).map(function (x) { return x.directorId; });
    var agents = full.agents.filter(function (a) { return room === 'hq' || (a.division || 'my-office') === room; }).map(function (a) {
      var v = Object.assign({}, a);
      if (room === 'hq') {
        v.isBoss = !!(mine && a.id === mine.directorId);
        v.coBoss = !v.isBoss && dirs.indexOf(a.id) >= 0;           // the other division's director shares the platform
        if ((a.division || 'my-office') !== 'my-office') v.seat = null; // desks are numbered per division: re-assign in HQ
      } else { v.isBoss = !!(dv && a.id === dv.directorId); v.coBoss = false; }
      return v;
    });
    var office = Object.assign({}, full.office);
    if (room === 'friend-office' && dv) office.name = dv.name + ' · ' + (dv.goal || '');
    if (room === 'hq') office.name = 'Unified AI HQ';
    return Object.assign({}, full, { office: office, agents: agents, room: room });
  }

  var origLoad = PO.data.load;
  PO.data.load = async function (cfg, last) {
    var r = await origLoad(cfg, last && FULL ? Object.assign({}, last, { data: FULL }) : last);
    if (!r.error || !FULL) FULL = r.data;
    return Object.assign({}, r, { data: view(FULL) });
  };

  var lastHQ = null;
  function relayout() {
    var inHQ = ROOM === 'hq'; document.body.classList.toggle('in-hq', inHQ);
    if (lastHQ !== inHQ + '|' + document.body.classList.contains('hq-min')) {
      lastHQ = inHQ + '|' + document.body.classList.contains('hq-min');
      window.dispatchEvent(new Event('resize'));
      setTimeout(function () { PO.app && PO.app.engine && PO.app.engine.fit && PO.app.engine.fit(); }, 60);
    }
  }
  function setRoom(room, opts) {
    if (room === 'hq' && ROOM !== 'hq' && window.matchMedia && matchMedia('(max-width:720px)').matches) document.body.classList.add('hq-min');  // phones: room first, summary on demand
    ROOM = room; try { localStorage.setItem(ROOM_KEY, room); } catch (e) {}
    var app = PO.app; if (!app || !FULL) { paintBar(); return; }
    PO.ui.close && PO.ui.close();
    app.engine.chars = {};                // homes (boss seat / desks) are per room
    app.data = view(FULL); app.src = Object.assign({}, app.src, { data: app.data });
    app.reapply && app.reapply();
    if (!(opts && opts.noFit)) setTimeout(function () { app.engine.fit && app.engine.fit(); }, 30);
    paintBar(); paintHQ(); relayout();
  }

  /* ---------- room bar ---------- */
  function ensureBar() {
    if ($('rooms')) return;
    var bar = document.createElement('div'); bar.id = 'rooms'; bar.setAttribute('role', 'tablist');
    document.body.appendChild(bar);
    var hq = document.createElement('section'); hq.id = 'hq'; hq.setAttribute('aria-label', 'Unified AI HQ');
    document.body.appendChild(hq);
    var place = function () { var t = $('top'); var h = t ? t.getBoundingClientRect().height : 48; document.documentElement.style.setProperty('--top-h', Math.round(h) + 'px'); };
    place(); window.addEventListener('resize', place); if (window.ResizeObserver && $('top')) new ResizeObserver(place).observe($('top'));
  }
  function paintBar() {
    ensureBar();
    var d = FULL, bar = $('rooms');
    if (!d || !divisions(d).length) { bar.style.display = 'none'; return; }
    bar.style.display = '';
    var SHORT = { 'my-office': 'My', 'friend-office': 'Friend', hq: 'HQ' };
    var rooms = divisions(d).map(function (x) { return { id: x.id, name: x.name, n: d.agents.filter(function (a) { return (a.division || 'my-office') === x.id; }).length, cls: divClass(x.id) }; });
    rooms.push({ id: 'hq', name: 'Unified AI HQ', n: d.agents.length, cls: 'hq' });
    bar.innerHTML = rooms.map(function (r) {
      return '<button role="tab" class="room r-' + r.cls + (ROOM === r.id ? ' on' : '') + '" data-room="' + esc(r.id) + '" aria-selected="' + (ROOM === r.id) + '">' +
        '<i class="px"></i><span class="ln">' + esc(r.name) + '</span><span class="sn">' + esc(SHORT[r.id] || r.name) + '</span> <b>' + r.n + '</b></button>';
    }).join('');
    bar.querySelectorAll('button').forEach(function (b) { b.onclick = function () { if (b.dataset.room !== ROOM) setRoom(b.dataset.room); }; });
    relayout();
  }

  /* ---------- HQ ---------- */
  async function fetchExtra(force) {
    if (!force && Date.now() - extra.at < 14000) return;
    extra.at = Date.now();
    try { var r = await fetch('/api/messages?t=' + Date.now(), { credentials: 'same-origin', cache: 'no-store' }); if (r.ok) extra.messages = (await r.json()).items || []; } catch (e) {}
    try { var k = await fetch('/api/knowledge?limit=8&t=' + Date.now(), { credentials: 'same-origin', cache: 'no-store' }); if (k.ok) extra.knowledge = (await k.json()).items || []; } catch (e) {}
  }
  function badgeHtml(a) {
    var d = FULL; if (!d || !divisions(d).length) return '';
    var id = a.division || 'my-office';
    return ' <span class="dbadge d-' + divClass(id) + '" title="Divisione">' + esc(shortDiv(d, id)) + '</span>';
  }
  function stateOf(a) {
    if (a.connection === 'not_connected') return ['unplugged', PO.i18n.t('st_unplugged')];
    var m = PO.ui.modeOf(a, PO.app && PO.app.meeting); return [m, PO.i18n.t('st_' + m)];
  }
  function fmt(iso) { return PO.ui && PO.ui.fmt ? PO.ui.fmt(iso) : iso || ''; }
  function nameOf(id) { var a = FULL && FULL.agents.find(function (x) { return x.id === id; }); return a ? a.name : id; }
  function divOfAgent(id) { var a = FULL && FULL.agents.find(function (x) { return x.id === id; }); return a ? (a.division || 'my-office') : null; }

  function paintHQ() {
    ensureBar();
    var el = $('hq'), d = FULL;
    if (ROOM !== 'hq' || !d) { el.classList.remove('on'); return; }
    el.classList.add('on');
    var collapsed = document.body.classList.contains('hq-min');
    var divs = divisions(d), owners = d.owners || [], usage = d.usage || [];
    var h = '<button class="hq-tog" aria-expanded="' + !collapsed + '">' + (collapsed ? '▴ Riepilogo HQ' : '▾ Riepilogo HQ') + '</button><div class="hq-in">';
    // directors
    h += '<h2 class="px-h">🧭 AI Director</h2><div class="dirs">' + divs.map(function (dv) {
      var a = d.agents.find(function (x) { return x.id === dv.directorId; }) || { name: dv.directorId || '—' };
      var st = a.id ? stateOf(a) : ['offline', '—'], own = owners.find(function (o) { return o.id === dv.ownerId; });
      return '<article class="card dir d-' + divClass(dv.id) + '"><div class="ct"><span class="dbadge d-' + divClass(dv.id) + '">' + esc(dv.name) + '</span> <span class="badge m-' + esc(st[0]) + '">' + esc(st[1]) + '</span></div>' +
        '<div class="nm">' + esc(a.name) + '</div><div class="sub">' + esc(a.role || '') + '</div>' +
        '<div class="goal">🎯 ' + esc(dv.goal || '—') + '</div>' + (own ? '<div class="sub">👤 ' + esc(own.name) + ' · admin</div>' : '') +
        (a.currentTask && a.connection !== 'not_connected' ? '<div class="sub">⌨ ' + esc(a.currentTask) + '</div>' : '') + '</article>';
    }).join('') + '</div>';
    // owners
    h += '<div class="owners">👥 Proprietari, stessi diritti: ' + owners.map(function (o) { return '<span class="own">' + esc(o.name) + ' <small>admin · ' + esc(shortDiv(d, o.division)) + '</small></span>'; }).join(' ') + '</div>';
    // approvals (pending, both divisions; either owner may answer)
    var pend = [], answered = [];
    d.agents.forEach(function (a) { (a.tasks || []).forEach(function (t) { (t.confirms || []).forEach(function (c) { if (c.closed) return; (c.status === 'pending' ? pend : answered).push([a, t, c]); }); }); });
    h += '<h2 class="px-h">❗ Approvazioni <small>(Alex Sensei o Alex Bodiu)</small></h2>';
    h += pend.length ? '<ul class="list">' + pend.map(function (p, i) { return '<li><span class="dbadge d-' + divClass(p[0].division) + '">' + esc(shortDiv(d, p[0].division)) + '</span> <b>' + esc(p[0].name) + '</b>: ' + esc(p[2].question) + ' <button class="go" data-agent="' + esc(p[0].id) + '">Apri</button></li>'; }).join('') + '</ul>' : '<div class="emp">Nessuna richiesta in attesa.</div>';
    if (answered.length) h += '<details class="list"><summary>✓ Risposte: ' + answered.length + '</summary><ul class="list">' + answered.slice(0, 10).map(function (p) { var r = p[2].reply, lab = r && (r.label || (r.state === 'failed' && r.stored ? PO.i18n.t('rs_stored_undelivered') : PO.i18n.t('rs_' + r.state))); return '<li><span class="dbadge d-' + divClass(p[0].division) + '">' + esc(shortDiv(d, p[0].division)) + '</span> <b>' + esc(p[0].name) + '</b>: ' + esc(p[2].question) + (r && r.text ? ' · <b>' + esc(r.text) + '</b>' : '') + (lab ? ' · <i>' + esc(lab) + '</i>' : '') + '</li>'; }).join('') + '</ul></details>';
    // registry (each agent once)
    h += '<h2 class="px-h">🗂 Registro agenti <small>(' + d.agents.length + ', ognuno una volta)</small></h2><div class="tbl"><table><thead><tr><th>Agente</th><th>Divisione</th><th>Ruolo</th><th>Stato</th><th>Ultima attività</th></tr></thead><tbody>' +
      d.agents.slice().sort(function (a, b) { return (a.division || '').localeCompare(b.division || '') || (b.isBoss ? 1 : 0) - (a.isBoss ? 1 : 0); }).map(function (a) {
        var st = stateOf(a), isDir = divs.some(function (x) { return x.directorId === a.id; });
        return '<tr data-agent="' + esc(a.id) + '"><td><span class="sw" style="--c:' + esc(a.color || '#89a') + '"></span><b>' + esc(a.name) + '</b>' + (isDir ? ' <small>· director</small>' : '') + '</td><td>' + badgeHtml(a) + '</td><td>' + esc(a.role || '') + '</td><td><span class="badge m-' + esc(st[0]) + '">' + esc(st[1]) + '</span></td><td>' + esc(a.connection === 'not_connected' ? '—' : fmt(a.lastActive)) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    // bus
    var msgs = (extra.messages || []).slice(0, 8);
    h += '<h2 class="px-h">🔀 Bus messaggi <small>(tra agenti e divisioni)</small></h2>';
    h += extra.messages == null ? '<div class="emp">Caricamento…</div>' : msgs.length ? '<ul class="list bus">' + msgs.map(function (m) {
      var fd = m.fromId === 'alex' ? null : divOfAgent(m.fromId), td = divOfAgent(m.toId);
      return '<li><small>' + esc(fmt(m.createdAt)) + '</small> ' + (fd ? '<span class="dbadge d-' + divClass(fd) + '">' + esc(shortDiv(d, fd)) + '</span> ' : '') + '<b>' + esc(m.fromName || m.fromId) + '</b> → ' + (td ? '<span class="dbadge d-' + divClass(td) + '">' + esc(shortDiv(d, td)) + '</span> ' : '') + '<b>' + esc(nameOf(m.toId)) + '</b>: ' + esc(m.text) + '</li>';
    }).join('') + '</ul>' : '<div class="emp">Nessun messaggio.</div>';
    // knowledge
    var kb = extra.knowledge || [];
    h += '<h2 class="px-h">📚 Memoria condivisa <small>(obiettivi e avanzamento; niente segreti né dati personali)</small></h2>';
    h += extra.knowledge == null ? '<div class="emp">Non disponibile.</div>' : kb.length ? '<ul class="list">' + kb.map(function (k) { return '<li><span class="dbadge d-' + divClass(k.division) + '">' + esc(shortDiv(d, k.division)) + '</span> <span class="kind">' + esc(k.kind) + '</span> <b>' + esc(k.title) + '</b> <small>v' + esc(k.version) + ' · ' + esc(k.agentName) + ' · ' + esc(fmt(k.updatedAt)) + '</small><div class="kb">' + esc(String(k.body).slice(0, 220)) + '</div></li>'; }).join('') + '</ul>' : '<div class="emp">Ancora nessuna voce.</div>';
    // consumption — visibility only
    h += '<h2 class="px-h">🔋 Consumi <small>(solo visibilità: nessun budget, nessun limite)</small></h2>';
    if (!usage.length) h += '<div class="emp">Nessun consumo riportato finora dagli agenti.</div>';
    else {
      var byDiv = {}, tot = {};
      usage.forEach(function (u) { var dv = divOfAgent(u.agentId) || '?'; var k = u.unit || 'crediti'; byDiv[dv] = byDiv[dv] || {}; byDiv[dv][k] = (byDiv[dv][k] || 0) + u.total; tot[k] = (tot[k] || 0) + u.total; });
      var fmtU = function (o) { return Object.keys(o).map(function (k) { return (Math.round(o[k] * 100) / 100) + ' ' + k; }).join(' · '); };
      h += '<div class="tbl"><table><thead><tr><th>Agente</th><th>Divisione</th><th>Consumo riportato</th><th>Ultimo</th></tr></thead><tbody>' + usage.map(function (u) { var dv = divOfAgent(u.agentId); return '<tr><td>' + esc(nameOf(u.agentId)) + '</td><td>' + (dv ? '<span class="dbadge d-' + divClass(dv) + '">' + esc(shortDiv(d, dv)) + '</span>' : '') + '</td><td>' + esc((Math.round(u.total * 100) / 100) + ' ' + (u.unit || 'crediti')) + '</td><td>' + esc(fmt(u.lastAt)) + '</td></tr>'; }).join('') + '</tbody></table></div>';
      h += '<div class="owners">' + Object.keys(byDiv).map(function (k) { return '<span class="own">' + esc(shortDiv(d, k)) + ': ' + esc(fmtU(byDiv[k])) + '</span>'; }).join(' ') + ' <span class="own"><b>Totale: ' + esc(fmtU(tot)) + '</b></span></div>';
    }
    h += '</div>';
    var keep = el.scrollTop; el.innerHTML = h; el.scrollTop = keep;
    el.querySelectorAll('button.go').forEach(function (b) { b.onclick = function () { var id = b.dataset.agent; PO.ui.open({ type: 'agent', id: id }); PO.app.engine.select && PO.app.engine.select({ type: 'agent', id: id }); }; });
    el.querySelectorAll('tr[data-agent]').forEach(function (tr) { tr.onclick = function () { var id = tr.dataset.agent; PO.ui.open({ type: 'agent', id: id }); PO.app.engine.select && PO.app.engine.select({ type: 'agent', id: id }); }; });
    var tg = el.querySelector('.hq-tog'); if (tg) tg.onclick = function () { document.body.classList.toggle('hq-min'); relayout(); paintHQ(); };
  }

  var origTop = PO.ui.renderTop;
  PO.ui.renderTop = function (d, meeting, src) {
    origTop.apply(this, arguments); paintBar();
    if (ROOM === 'hq') { paintHQ(); fetchExtra().then(paintHQ); }
  };
  if (ROOM === 'hq' && window.matchMedia && matchMedia('(max-width:720px)').matches) document.body.classList.add('hq-min');
  PO.divisions = { view: view, setRoom: setRoom, badgeHtml: badgeHtml, get room() { return ROOM; }, get full() { return FULL; } };
})(window.VisualOffice = window.VisualOffice || {});
