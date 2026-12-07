/* Office Goals (My / Friend / Shared) + Office Performance Center — panel beside the 2D room (the room is never hidden).
   Data from /api/office/goals and /api/office/performance. Only owners create/edit goals; the panel hides the owner controls for others. */
(function (PO) {
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var PANEL = null, TAB = 'my-office', DATA = { goals: null, perf: null }, MSG = '';
  var q = new URLSearchParams(location.search);
  var OFFICE_LABEL = { 'my-office': 'My Office', 'friend-office': 'Friend Office', shared: 'Shared' };
  var STATUS_LABEL = { planned: 'Pianificato', in_progress: 'In corso', on_hold: 'In pausa', completed: 'Completato', cancelled: 'Annullato' };
  var PRIO_LABEL = { low: 'Bassa', medium: 'Media', high: 'Alta', critical: 'Critica' };
  var calMonth = new Date(); calMonth.setDate(1);

  function ensure() {
    if ($('goals-panel')) return;
    var p = document.createElement('section'); p.id = 'goals-panel'; p.setAttribute('aria-label', 'Office Goals e Performance Center');
    document.body.appendChild(p);
  }
  function addButtons() {
    var bar = $('rooms'); if (!bar || bar.querySelector('[data-tool]')) return;
    [['goals', '🎯 Obiettivi', 'Goals', 'tool'], ['perf', '📊 Performance', 'Perf.', 'tool perf']].forEach(function (t) {
      var b = document.createElement('button'); b.className = 'room ' + t[3]; b.dataset.tool = t[0];
      b.innerHTML = '<i class="px"></i><span class="ln">' + t[1] + '</span><span class="sn">' + t[2] + '</span>';
      b.onclick = function () { openPanel(t[0]); };
      bar.appendChild(b);
    });
    markButtons();
  }
  function markButtons() {
    var bar = $('rooms'); if (!bar) return;
    bar.querySelectorAll('[data-tool]').forEach(function (b) { b.classList.toggle('on', PANEL === b.dataset.tool); });
  }
  /* Camera framing while a panel is open. The top bar + rooms bar cover the top of the canvas and the panel takes the
     right (desktop) or bottom (phone) part: fit the whole room, labels included, into the visible band, and centre it there.
     office-divisions.js calls engine.fit() on its own (room change, HQ relayout), so engine.fit is wrapped: every fit is
     followed by this framing while a panel is open. Labels may float above the walls: LABEL_PAD world units. */
  var LABEL_PAD = 110, SIDE_PAD = 12;
  function framePanel() {
    var e = PO.app && PO.app.engine; if (!PANEL || !e || !e.cam || !e.W || !e.H) return;
    var dpr = e.dpr || 1, topEl = $('top'), rooms = $('rooms');
    var cover = Math.max(topEl ? topEl.getBoundingClientRect().bottom : 0, rooms ? rooms.getBoundingClientRect().bottom : 0) * dpr + 4 * dpr;
    var dw = e.cv.width, visH = e.cv.height - cover;
    if (visH <= 0) return;
    var cw = e.W + SIDE_PAD * 2, ch = e.H + LABEL_PAD;
    var need = Math.min(dw / cw, visH / ch);
    if (Math.abs(need - e.cam.P) > 1e-6) { e.cam.P = need; e._resizeBuf(); }
    var P = e.cam.P;
    e.cam.x = (e.W - dw / P) / 2;
    e.cam.y = -(cover / P) - LABEL_PAD - Math.max(0, visH / P - ch) / 2;
  }
  function hookEngine() {
    var e = PO.app && PO.app.engine; if (!e || e.__goalsHooked || !e.fit) return;
    var orig = e.fit;
    e.fit = function () { orig.apply(this, arguments); framePanel(); };
    e.__goalsHooked = true;
  }
  function fit() { setTimeout(function () { hookEngine(); var e = PO.app && PO.app.engine; if (!e || !e.resize) return window.dispatchEvent(new Event('resize'));
      e.resize(true); framePanel(); }, 60); }
  function openPanel(which) {
    ensure();
    PANEL = PANEL === which ? null : which;
    document.body.classList.toggle('goals-open', !!PANEL);
    markButtons(); fit();
    if (PANEL) load();
  }
  async function getJson(u) { var r = await fetch(u + (u.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now(), { credentials: 'same-origin', cache: 'no-store' }); var j = null; try { j = await r.json(); } catch (e) {} return { ok: r.ok, status: r.status, body: j }; }
  async function send(u, method, body) {
    var r = await fetch(u, { method: method, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    var j = null; try { j = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, body: j };
  }
  async function load() {
    var g = await getJson('/api/office/goals'); DATA.goals = g.ok ? g.body : { error: (g.body && g.body.error) || ('HTTP ' + g.status) };
    if (PANEL === 'perf') { var p = await getJson('/api/office/performance'); DATA.perf = p.ok ? p.body : { error: (p.body && p.body.error) || ('HTTP ' + p.status) }; }
    paint();
  }
  function fmtD(iso) { if (!iso) return '—'; var d = new Date(iso); return d.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Rome' }); }
  function bar(pct, label) {
    if (pct == null) return '<div class="gp-note">' + esc(label || 'Nessun task collegato: percentuale non disponibile') + '</div>';
    return '<div class="bar"><i style="width:' + pct + '%"></i><span>' + pct + '%</span></div>';
  }
  function goalCard(g, owner) {
    var pr = g.progress || {};
    var h = '<article class="goal-card" data-goal="' + esc(g.id) + '"><div class="t">' + esc(g.title) + '</div><div class="meta">' +
      '<span class="pill o-' + esc(g.office) + '">' + esc(OFFICE_LABEL[g.office] || g.office) + '</span>' +
      '<span class="pill' + (g.status === 'completed' ? ' done' : '') + '">' + esc(STATUS_LABEL[g.status] || g.status) + '</span>' +
      '<span class="pill">Priorità: ' + esc(PRIO_LABEL[g.priority] || g.priority) + '</span>' +
      (g.overdue ? '<span class="pill late">In ritardo</span>' : '') + (g.blocked ? '<span class="pill blocked">Bloccato</span>' : '') +
      '<span class="pill">Scadenza: ' + esc(fmtD(g.dueAt)) + '</span></div>';
    h += bar(pr.pct, pr.linked ? null : 'Nessun task collegato: percentuale non disponibile');
    if (pr.counted) h += '<div class="gp-note">' + pr.done + ' task chiusi su ' + pr.counted + ' collegati</div>';
    if (g.description) h += '<div>' + esc(g.description) + '</div>';
    h += '<div class="gp-note">Responsabile: ' + esc(g.leadAgentId || '—') + (g.agents && g.agents.length ? ' · Coinvolti: ' + esc(g.agents.map(function (a) { return a.name; }).join(', ')) : '') + '</div>';
    if (g.expectedResult) h += '<div class="gp-note">Risultato atteso: ' + esc(g.expectedResult) + '</div>';
    if (g.actualResult) h += '<div class="gp-note">Risultato effettivo: ' + esc(g.actualResult) + '</div>';
    if (g.blockers) h += '<div class="gp-note">Blocchi: ' + esc(g.blockers) + '</div>';
    h += '<div class="gp-note">Creato da ' + esc(g.createdBy) + ' il ' + esc(fmtD(g.createdAt)) + (g.updatedBy ? ' · ultima modifica di ' + esc(g.updatedBy) : '') + '</div>';
    if (owner) {
      h += '<div class="gp-tabs"><select data-status="' + esc(g.id) + '">' + Object.keys(STATUS_LABEL).map(function (s) { return '<option value="' + s + '"' + (s === g.status ? ' selected' : '') + '>' + STATUS_LABEL[s] + '</option>'; }).join('') + '</select>' +
        '<button class="gp-btn" data-link="' + esc(g.id) + '">Collega task</button><button class="gp-btn" data-hist="' + esc(g.id) + '">Storico</button></div><div class="hist" id="hist-' + esc(g.id) + '"></div>';
    }
    return h + '</article>';
  }
  function goalForm() {
    var agents = (PO.divisions && PO.divisions.full && PO.divisions.full.agents) || [];
    return '<form class="gp-form" id="gp-new"><b>Nuovo obiettivo</b>' +
      '<label>Titolo<input name="title" maxlength="200" required></label>' +
      '<label>Descrizione<textarea name="description" rows="2"></textarea></label>' +
      '<label>Ufficio<select name="office">' + Object.keys(OFFICE_LABEL).map(function (o) { return '<option value="' + o + '"' + (o === TAB ? ' selected' : '') + '>' + OFFICE_LABEL[o] + '</option>'; }).join('') + '</select></label>' +
      '<label>Responsabile principale<select name="leadAgentId"><option value="">—</option>' + agents.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>Agenti coinvolti<select name="agents" multiple size="4">' + agents.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>Priorità<select name="priority">' + Object.keys(PRIO_LABEL).map(function (s) { return '<option value="' + s + '"' + (s === 'medium' ? ' selected' : '') + '>' + PRIO_LABEL[s] + '</option>'; }).join('') + '</select></label>' +
      '<label>Inizio<input type="date" name="startAt"></label><label>Scadenza<input type="date" name="dueAt"></label>' +
      '<label>Risultato atteso<input name="expectedResult"></label>' +
      '<div><button type="button" class="gp-btn primary" id="gp-save">Crea obiettivo</button> <button type="button" class="gp-btn" id="gp-cancel">Annulla</button></div></form>';
  }
  function calendar(goals) {
    var y = calMonth.getFullYear(), m = calMonth.getMonth();
    var first = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate(), today = new Date();
    var h = '<div class="cal"><div class="gp-tabs"><button class="gp-btn" data-cal="-1">‹</button><b>' + calMonth.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }) + '</b><button class="gp-btn" data-cal="1">›</button></div><div class="grid">';
    ['L', 'M', 'M', 'G', 'V', 'S', 'D'].forEach(function (d) { h += '<div class="d h">' + d + '</div>'; });
    for (var i = 0; i < first; i++) h += '<div class="d"></div>';
    for (var d = 1; d <= days; d++) {
      var ev = goals.filter(function (g) { if (!g.dueAt) return false; var x = new Date(g.dueAt); return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d; });
      var isToday = today.getFullYear() === y && today.getMonth() === m && today.getDate() === d;
      h += '<div class="d' + (isToday ? ' today' : '') + '">' + d + ev.map(function (g) { return '<span class="ev' + (g.overdue ? ' late' : '') + '" title="' + esc(g.title) + '">' + esc(g.title) + '</span>'; }).join('') + '</div>';
    }
    return h + '</div></div>';
  }
  function paintGoals() {
    var d = DATA.goals;
    if (!d) return '<div class="gp-empty">Caricamento…</div>';
    if (d.error) return '<div class="gp-empty gp-err">Obiettivi non disponibili: ' + esc(d.error) + '</div>';
    var owner = d.who && d.who.kind === 'owner';
    var all = d.items || [];
    var items = all.filter(function (g) { return g.office === TAB; });
    var h = '<div class="gp-tabs">' + Object.keys(OFFICE_LABEL).map(function (o) { return '<button data-tab="' + o + '" class="' + (TAB === o ? 'on' : '') + '">' + OFFICE_LABEL[o] + ' Goals (' + all.filter(function (g) { return g.office === o; }).length + ')</button>'; }).join('') + '</div>';
    h += '<div class="gp-note">Collegato come: ' + esc(d.who ? (d.who.name || d.who.id) + ' (' + (owner ? 'owner' : d.who.kind) + ')' : '—') + (owner ? '' : ' · gli obiettivi li creano solo gli owner; gli agenti possono proporli') + '</div>';
    if (MSG) h += '<div class="gp-note ' + (MSG.err ? 'gp-err' : '') + '">' + esc(MSG.text || MSG) + '</div>';
    if (owner) h += '<button class="gp-btn primary" id="gp-add">+ Nuovo obiettivo</button><div id="gp-form"></div>';
    var groups = [['Obiettivi in corso', function (g) { return g.status === 'in_progress' && !g.overdue; }], ['Obiettivi in ritardo', function (g) { return g.overdue; }],
      ['Pianificati / in pausa', function (g) { return (g.status === 'planned' || g.status === 'on_hold') && !g.overdue; }], ['Obiettivi completati', function (g) { return g.status === 'completed'; }], ['Annullati', function (g) { return g.status === 'cancelled'; }]];
    if (!items.length) h += '<div class="gp-empty">Nessun obiettivo registrato per ' + esc(OFFICE_LABEL[TAB]) + '.</div>';
    groups.forEach(function (gr) { var l = items.filter(gr[1]); if (l.length) h += '<div class="gp-sec">' + gr[0] + ' (' + l.length + ')</div>' + l.map(function (g) { return goalCard(g, owner); }).join(''); });
    var blocked = items.filter(function (g) { return g.blocked; });
    if (blocked.length) h += '<div class="gp-sec">Attività bloccate (' + blocked.length + ')</div><ul class="list">' + blocked.map(function (g) { return '<li>' + esc(g.title) + (g.blockers ? ' · ' + esc(g.blockers) : '') + '</li>'; }).join('') + '</ul>';
    h += '<div class="gp-sec">Calendario delle scadenze</div>' + calendar(items);
    var props = (d.proposals || []).filter(function (p) { return p.status === 'pending'; });
    if (props.length) h += '<div class="gp-sec">Proposte degli agenti in attesa (' + props.length + ')</div><ul class="list">' + props.map(function (p) { return '<li><b>' + esc(p.title) + '</b> · ' + esc(OFFICE_LABEL[p.office]) + ' · da ' + esc(p.proposedBy) + (owner ? ' <button class="gp-btn" data-reject="' + esc(p.id) + '">Rifiuta</button>' : '') + '</li>'; }).join('') + '</ul>';
    return h;
  }
  function tile(v, label) { return '<div class="tile"><b>' + (v == null ? 'n.d.' : esc(v)) + '</b><small>' + esc(label) + '</small></div>'; }
  function paintPerf() {
    var p = DATA.perf;
    if (!p) return '<div class="gp-empty">Caricamento…</div>';
    if (p.error) return '<div class="gp-empty gp-err">Performance non disponibile: ' + esc(p.error) + '</div>';
    var h = '<div class="gp-note">Dati calcolati dal database il ' + esc(new Date(p.generatedAt).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })) + ' (ora di Roma). Attivo = evento nelle ultime ' + p.activeWindowHours + ' ore.</div>';
    h += '<div class="tiles">' + p.offices.map(function (o) { return '<div class="tile"><b>' + esc(o.name) + '</b><small>Stato: ' + esc(o.health) + ' · agenti attivi ' + o.agentsActive + '/' + o.agentsTotal + (o.agentsNotConnected ? ' · non collegati ' + o.agentsNotConnected : '') + '</small>' + bar(o.goalsProgressPct, 'Nessun obiettivo con task collegati') + '<small>Obiettivi ' + o.goalsTotal + ' · completati ' + o.goalsCompleted + ' · in ritardo ' + o.goalsOverdue + '</small></div>'; }).join('') + '</div>';
    h += '<div class="gp-sec">Obiettivi e task</div><div class="tiles">' + tile(p.sharedGoals.total, 'Obiettivi condivisi') + tile(p.goals.completed, 'Obiettivi completati') + tile(p.goals.overdue, 'Obiettivi in ritardo') + tile(p.goals.blocked, 'Obiettivi bloccati') + tile(p.tasks.open, 'Task aperti') + tile(p.tasks.done, 'Task completati') + '</div>';
    h += '<div class="gp-sec">Agenti</div><div class="tbl"><table><tr><th>Agente</th><th>Ufficio</th><th>Attivo</th><th>Collegamento</th><th>Task aperti</th><th>Task chiusi</th><th>Efficienza</th><th>Consumo</th></tr>' +
      p.agents.map(function (a) { return '<tr><td><b>' + esc(a.name) + '</b></td><td>' + esc(OFFICE_LABEL[a.division] || a.division) + '</td><td>' + (a.active ? 'sì' : 'no') + '</td><td>' + (a.connection === 'not_connected' ? 'non collegato' : 'collegato') + '</td><td>' + a.tasksOpen + '</td><td>' + a.tasksDone + '</td><td>' + (a.efficiencyPct == null ? 'n.d.' : a.efficiencyPct + '%') + '</td><td>' + (a.usage ? esc(a.usage.map(function (u) { return u.total + ' ' + u.unit; }).join(', ')) : 'non disponibile') + '</td></tr>'; }).join('') + '</table></div>';
    h += '<div class="gp-note">Efficienza = task chiusi / task registrati dell\'agente. Consumo = righe riportate nella tabella consumi.</div>';
    h += '<div class="gp-sec">Attività duplicate rilevate (' + p.duplicates.length + ')</div>' + (p.duplicates.length ? '<ul class="list">' + p.duplicates.map(function (x) { return '<li><b>' + esc(x.title) + '</b> · ' + esc(x.agents.join(', ')) + '</li>'; }).join('') + '</ul>' : '<div class="gp-empty">Nessun task con lo stesso titolo su agenti diversi.</div>');
    h += '<div class="gp-sec">Consumo crediti AI</div><div class="gp-empty">' + (p.usage.reported ? 'Totale riportato: ' + esc(p.usage.total) : 'Nessun consumo riportato dagli agenti: non disponibile.') + '<br>' + esc(p.usage.note) + (p.usage.thresholds.length ? '<br>Soglie di avviso: ' + esc(p.usage.thresholds.map(function (t) { return t.scope + ' ' + t.scope_id + ' ' + t.pct + '%'; }).join(', ')) : '') + '</div>';
    return h;
  }
  function paint() {
    ensure();
    var el = $('goals-panel');
    var keep = el.scrollTop;
    el.innerHTML = '<div class="gp-in"><div class="gp-head"><h2>' + (PANEL === 'perf' ? '📊 Office Performance Center' : '🎯 Office Goals') + '</h2><button class="gp-x" id="gp-close" aria-label="Chiudi">✕</button></div>' +
      (PANEL === 'perf' ? paintPerf() : paintGoals()) + '</div>';
    el.scrollTop = keep;
    $('gp-close').onclick = function () { openPanel(PANEL); };
    el.querySelectorAll('[data-tab]').forEach(function (b) { b.onclick = function () { TAB = b.dataset.tab; MSG = ''; paint(); }; });
    el.querySelectorAll('[data-cal]').forEach(function (b) { b.onclick = function () { calMonth.setMonth(calMonth.getMonth() + (+b.dataset.cal)); paint(); }; });
    var add = $('gp-add'); if (add) add.onclick = function () { $('gp-form').innerHTML = goalForm(); bindForm(); };
    el.querySelectorAll('[data-status]').forEach(function (s) { s.onchange = async function () { var r = await send('/api/office/goals/' + encodeURIComponent(s.dataset.status), 'PATCH', { status: s.value }); MSG = r.ok ? 'Stato aggiornato.' : { err: 1, text: (r.body && r.body.error) || 'Errore' }; load(); }; });
    el.querySelectorAll('[data-link]').forEach(function (b) { b.onclick = async function () { var t = prompt('Id del task da collegare (es. DEV-3)'); if (!t) return; var r = await send('/api/office/goals/' + encodeURIComponent(b.dataset.link) + '/tasks', 'POST', { taskId: t.trim() }); MSG = r.ok ? 'Task collegato.' : { err: 1, text: (r.body && r.body.error) || 'Errore' }; load(); }; });
    el.querySelectorAll('[data-hist]').forEach(function (b) { b.onclick = async function () { var r = await getJson('/api/office/goals/' + encodeURIComponent(b.dataset.hist)); var box = $('hist-' + b.dataset.hist); if (!r.ok) { box.textContent = 'Storico non disponibile'; return; } box.innerHTML = '<ul class="list">' + (r.body.history || []).map(function (x) { return '<li>' + esc(new Date(x.at).toLocaleString('it-IT', { timeZone: 'Europe/Rome' })) + ' · ' + esc(x.actor) + ' · ' + esc(x.action) + '</li>'; }).join('') + '</ul>'; }; });
    el.querySelectorAll('[data-reject]').forEach(function (b) { b.onclick = async function () { var r = await send('/api/office/goal-proposals/' + encodeURIComponent(b.dataset.reject) + '/reject', 'POST'); MSG = r.ok ? 'Proposta rifiutata.' : { err: 1, text: (r.body && r.body.error) || 'Errore' }; load(); }; });
  }
  function bindForm() {
    $('gp-cancel').onclick = function () { $('gp-form').innerHTML = ''; };
    $('gp-save').onclick = async function () {
      var f = $('gp-new'), fd = new FormData(f);
      var body = { title: fd.get('title'), description: fd.get('description') || null, office: fd.get('office'), leadAgentId: fd.get('leadAgentId') || null, priority: fd.get('priority'), expectedResult: fd.get('expectedResult') || null,
        agents: Array.prototype.map.call(f.elements.agents.selectedOptions, function (o) { return o.value; }) };
      if (fd.get('startAt')) body.startAt = fd.get('startAt') + 'T00:00:00Z';
      if (fd.get('dueAt')) body.dueAt = fd.get('dueAt') + 'T23:59:59Z';
      var r = await send('/api/office/goals', 'POST', body);
      MSG = r.ok ? 'Obiettivo creato.' : { err: 1, text: (r.body && r.body.error) || 'Errore' };
      if (r.ok) TAB = body.office;
      load();
    };
  }
  /* keep the tool buttons in the rooms bar (office-divisions.js repaints it) */
  var obs = new MutationObserver(function () { addButtons(); });
  function start() {
    ensure();
    var bar = $('rooms');
    if (bar) obs.observe(bar, { childList: true });
    addButtons();
    var want = q.get('panel'); if (want === 'goals' || want === 'perf') openPanel(want);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(start, 300); }); else setTimeout(start, 300);
  setInterval(addButtons, 2000);
  PO.goalsPanel = { open: openPanel };
})(window.VisualOffice = window.VisualOffice || {});
