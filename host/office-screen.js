/* My AI Company host script (new file, 2026-12-07): "Schermo live" tab of the agent panel.
 * Shows the latest desktop frame of the agent (uploaded by the box uploader only while the agent is `working` and has an
 * assigned display) with "aggiornato N s fa", plus a live "Attività" feed built from the agent's real status events/notes.
 * Everything is fetched from the bridge (behind Cloudflare Access), refreshed every 10 s while the tab is open. Nothing is simulated. */
(function (PO) {
  var t = function (k, v) { return PO.i18n.t(k, v); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var D = PO.i18n.DICT, FRESH_S = 90, POLL_MS = 10000;
  var TXT = {
    it: { screenTab: 'Schermo live', screenNone: "nessuna anteprima: l'agente non sta usando il suo desktop", screenIdle: 'agente inattivo',
      screenAgo: 'aggiornato {n} s fa', screenAgoMin: 'aggiornato {n} min fa', screenAt: 'ripreso alle {t}', screenFail: 'connessione persa: ultimo aggiornamento non riuscito', screenLoading: 'caricamento…',
      mapNone: 'Nessun display associato a questo agente.', mapSome: 'Display associato: {d} ({s}).', mapNoUp: 'Servizio anteprime non attivo sul computer.', mapNoFrame: 'Nessun frame recente da quel display.',
      srcClaim: "dichiarato dall'agente", srcTest: 'prova', srcManual: 'manuale', act: 'Attività', actEmpty: 'nessuna attività registrata',
      aStatus: 'Stato', aTask: 'Compito', aProgress: 'Avanzamento', aConfirm: 'Chiede approvazione', aDone: 'Completato', aError: 'Bloccato', aArtifact: 'Documento', aStale: 'evento vecchio, non applicato', frameInfo: 'Display {d} · {w}×{h}' },
    en: { screenTab: 'Live screen', screenNone: 'no preview: the agent is not using its desktop', screenIdle: 'agent idle', screenAgo: 'updated {n} s ago', screenAgoMin: 'updated {n} min ago', screenAt: 'taken at {t}',
      screenFail: 'connection lost: last refresh failed', screenLoading: 'loading…', mapNone: 'No display assigned to this agent.', mapSome: 'Assigned display: {d} ({s}).', mapNoUp: 'Preview service is not running on the computer.', mapNoFrame: 'No recent frame from that display.',
      srcClaim: 'claimed by the agent', srcTest: 'test', srcManual: 'manual', act: 'Activity', actEmpty: 'no activity recorded', aStatus: 'Status', aTask: 'Task', aProgress: 'Progress', aConfirm: 'Asks approval', aDone: 'Done', aError: 'Stuck', aArtifact: 'Document', aStale: 'old event, not applied', frameInfo: 'Display {d} · {w}×{h}' }
  };
  Object.keys(TXT).forEach(function (l) { if (D[l]) Object.assign(D[l], TXT[l]); });
  Object.assign(D.zh, TXT.en);

  var S = { roots: {}, frames: {}, map: {}, seenAt: null, now: null, serverSkew: 0, act: {}, err: null, agent: null, timer: null, tick: null, busy: false, loaded: false };

  function agentOf(id) { return ((PO.app && PO.app.data && PO.app.data.agents) || []).find(function (a) { return a.id === id; }); }
  function ago(iso) { return Math.max(0, Math.round((Date.now() - S.serverSkew - Date.parse(iso)) / 1000)); }
  function agoText(n) { return n < 90 ? t('screenAgo', { n: n }) : t('screenAgoMin', { n: Math.round(n / 60) }); }
  function hms(iso) { var d = new Date(iso); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (x) { return String(x).padStart(2, '0'); }).join(':'); }
  function srcLabel(s) { return s === 'agent-claim' ? t('srcClaim') : s === 'test' ? t('srcTest') : s === 'manual' ? t('srcManual') : (s || ''); }

  function line(it) {
    var task = it.taskTitle || it.currentTask || '', note = it.note || '', head, body;
    switch (it.type) {
      case 'status': head = t('aStatus') + ': ' + (D[PO.i18n.lang] && D[PO.i18n.lang]['st_' + it.status] || it.status || ''); body = [task, note].filter(Boolean).join(' · '); break;
      case 'progress': head = t('aProgress') + (it.progress != null ? ' ' + Math.round(it.progress * 100) + '%' : ''); body = [task || it.taskId, note].filter(Boolean).join(' · '); break;
      case 'confirm': head = t('aConfirm'); body = it.question || task; break;
      case 'done': head = t('aDone'); body = [task || it.taskId, note].filter(Boolean).join(' · '); break;
      case 'error': head = t('aError'); body = [note, task].filter(Boolean).join(' · '); break;
      case 'artifact': head = t('aArtifact'); body = it.artifact || ''; break;
      default: head = t('aTask'); body = [task || it.taskId, note].filter(Boolean).join(' · ');
    }
    return '<div class="scr-it' + (it.applied ? '' : ' stale') + '"><span class="scr-t">' + esc(hms(it.at || it.receivedAt)) + '</span><span class="scr-k k-' + esc(it.type) + '">' + esc(head) + '</span>' +
      (body ? '<span class="scr-b">' + esc(body) + '</span>' : '') + (it.applied ? '' : '<span class="scr-s">(' + esc(t('aStale')) + ')</span>') + '</div>';
  }

  function render(id) {
    var root = S.roots[id]; if (!root) return;
    var a = agentOf(id), f = S.frames[id], m = S.map[id], working = a && a.status === 'working';
    var fresh = f && ago(f.capturedAt) <= FRESH_S;
    var box = root.querySelector('.scr-frame'), cap = root.querySelector('.scr-cap'), info = root.querySelector('.scr-info');
    if (fresh) {
      var img = box.querySelector('img'), url = '/api/screens/' + encodeURIComponent(id) + '.jpg?v=' + encodeURIComponent(f.hash);
      if (!img) { box.innerHTML = '<img alt="" decoding="async">'; img = box.querySelector('img'); img.dataset.v = ''; }
      if (img.dataset.v !== f.hash) { var pre = new Image(); pre.onload = function () { img.src = url; img.dataset.v = f.hash; }; pre.onerror = function () { box.innerHTML = '<div class="scr-none">' + esc(t('screenNone')) + '</div>'; }; pre.src = url; }
      box.classList.remove('empty');
      cap.innerHTML = '<b class="scr-ago" data-t="' + esc(f.capturedAt) + '">' + esc(agoText(ago(f.capturedAt))) + '</b> · ' + esc(hms(f.capturedAt));
      info.textContent = t('frameInfo', { d: f.display || '?', w: f.width || '?', h: f.height || '?' }) + (f.source ? ' · ' + srcLabel(f.source) : '');
    } else {
      box.classList.add('empty'); box.innerHTML = '<div class="scr-none">' + esc(S.loaded ? (working ? t('screenNone') : t('screenIdle')) : t('screenLoading')) + '</div>';
      cap.textContent = '';
      var up = S.seenAt && Date.now() - S.serverSkew - Date.parse(S.seenAt) < 120e3;
      info.textContent = !S.loaded ? '' : !working ? '' : !up ? t('mapNoUp') : !m ? t('mapNone') : t('mapSome', { d: m.display, s: srcLabel(m.source) }) + ' ' + t('mapNoFrame');
    }
    root.querySelector('.scr-err').textContent = S.err ? t('screenFail') : '';
    var act = S.act[id];
    root.querySelector('.scr-feed').innerHTML = act ? (act.length ? act.map(line).join('') : '<div class="emp">' + esc(t('actEmpty')) + '</div>') : '<div class="emp">' + esc(t('screenLoading')) + '</div>';
  }

  function build(id) {
    var r = document.createElement('div'); r.className = 'scr';
    r.innerHTML = '<div class="scr-frame empty"></div><div class="scr-cap"></div><div class="scr-info"></div><div class="scr-err"></div>' +
      '<h4 class="scr-h">' + esc(t('act')) + '</h4><div class="scr-feed"></div>';
    return r;
  }

  async function get(url) { var r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
  async function poll() {
    var id = S.agent; if (!id || S.busy) return; S.busy = true;
    try {
      var res = await Promise.all([get('/api/screens'), get('/api/activity?agent=' + encodeURIComponent(id))]);
      S.frames = {}; res[0].frames.forEach(function (f) { S.frames[f.agentId] = f; });
      S.map = {}; res[0].map.forEach(function (m) { S.map[m.agentId] = m; });
      S.seenAt = res[0].uploaderSeenAt; S.serverSkew = Date.now() - Date.parse(res[0].now);
      S.act[id] = res[1].items; S.err = null; S.loaded = true;
    } catch (e) { S.err = e; }
    S.busy = false; render(id);
  }
  function visible() { var r = S.agent && S.roots[S.agent]; return r && document.body.contains(r); }
  function loop() {
    if (!visible()) { clearInterval(S.timer); clearInterval(S.tick); S.timer = S.tick = null; return false; } return true;
  }
  PO.screen = {
    mount: function (el, id) {
      S.agent = id; var root = S.roots[id] || (S.roots[id] = build(id));
      el.innerHTML = ''; el.appendChild(root); render(id); poll();
      if (!S.timer) S.timer = setInterval(function () { if (loop()) poll(); }, POLL_MS);
      if (!S.tick) S.tick = setInterval(function () {
        if (!loop()) return; var b = S.roots[S.agent].querySelector('.scr-ago'); if (b) b.textContent = agoText(ago(b.dataset.t));
      }, 1000);
    }, state: S
  };
})(window.VisualOffice = window.VisualOffice || {});
