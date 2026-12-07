/* My AI Company host script (new file, 2026-12-07): dashboard chat with one agent or a group.
 * Posts to /api/messages; delivery status is shown from the same list. Voice calls are out of scope. */
(function (PO) {
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var t = function (k, v) { return PO.i18n.t(k, v); };
  var state = { open: false, to: 'sviluppo', items: [], groups: [], err: null, sending: false };

  function cfg() { return (PO.app && PO.app.cfg) || window.VISUAL_OFFICE_CONFIG || {}; }
  function agents() { return (PO.app && PO.app.data && PO.app.data.agents) || []; }
  function targetName(id) {
    var g = state.groups.find(function (x) { return x.id === id; });
    if (g) return g.name;
    var a = agents().find(function (x) { return x.id === id; });
    return a ? a.name : id;
  }
  function labelOf(m) {
    if (m.status === 'sent') return t('chatSent');
    if (m.status === 'failed') return t('chatFailed');
    return t('chatSending');
  }
  function render() {
    var sel = $('ch-to'), body = $('ch-body'); if (!sel || !body) return;
    var opts = [];
    state.groups.forEach(function (g) { opts.push({ id: g.id, label: g.name }); });
    agents().forEach(function (a) { opts.push({ id: a.id, label: a.name + (a.role ? ' · ' + a.role : '') }); });
    if (!opts.some(function (o) { return o.id === state.to; }) && opts[0]) state.to = opts[0].id;
    sel.innerHTML = opts.map(function (o) { return '<option value="' + esc(o.id) + '"' + (o.id === state.to ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('');
    if (!state.items.length) body.innerHTML = '<div class="emp">' + esc(t('chatEmpty')) + '</div>';
    else body.innerHTML = state.items.slice().reverse().map(function (m) {
      var mine = m.fromId === 'alex';
      return '<div class="ch-msg ' + (mine ? 'me' : 'them') + '"><div class="ch-meta">' + esc(m.fromName || m.fromId) + ' → ' + esc(targetName(m.toId)) +
        ' · <span class="ch-st s-' + esc(m.status || 'sending') + '">' + esc(labelOf(m)) + '</span></div><div class="ch-tx">' + esc(m.text) + '</div></div>';
    }).join('');
    body.scrollTop = body.scrollHeight;
    $('ch-voice').textContent = t('chatVoice');
    $('b-chat').textContent = '💬 ' + t('chat');
    $('ch-send').textContent = t('chatSend');
    $('ch-text').placeholder = t('chatPh');
    $('ch-to-lab').textContent = t('chatTo');
  }
  function open() { state.open = true; $('chat-panel').classList.add('open'); if (PO.ui && PO.ui.close) PO.ui.close(); load(); }
  function close() { state.open = false; $('chat-panel').classList.remove('open'); }
  function toggle() { if (state.open) close(); else open(); }

  async function load() {
    try {
      var r = await fetch((cfg().messages && cfg().messages.list) || '/api/messages', { credentials: 'same-origin' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var j = await r.json();
      state.groups = j.groups || []; state.items = j.items || []; state.err = null;
    } catch (e) { state.err = e; }
    render();
  }
  async function send() {
    var text = ($('ch-text').value || '').trim(); if (!text || state.sending) return;
    state.sending = true; $('ch-send').disabled = true;
    try {
      var r = await fetch((cfg().messages && cfg().messages.post) || '/api/messages', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ to: state.to, text: text })
      });
      var j = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      $('ch-text').value = '';
      await load();
    } catch (e) { if (PO.ui && PO.ui.toast) PO.ui.toast(String(e.message || e)); }
    state.sending = false; $('ch-send').disabled = false;
  }

  function mount() {
    if ($('chat-panel')) return;
    var nav = document.querySelector('#top nav');
    if (nav && !$('b-chat')) {
      var b = document.createElement('button'); b.id = 'b-chat'; b.type = 'button'; b.textContent = '💬 Chat';
      nav.insertBefore(b, nav.firstChild);
    }
    var as = document.createElement('aside');
    as.id = 'chat-panel';
    as.innerHTML = '<div id="ch-head"><div class="hd"><div class="nm" id="ch-title">Chat</div><div class="sub" id="ch-voice"></div></div><button class="x" aria-label="close">✕</button></div>' +
      '<div id="ch-tools"><label id="ch-to-lab">A</label><select id="ch-to"></select></div>' +
      '<div id="ch-body"></div>' +
      '<div id="ch-compose"><textarea id="ch-text" rows="3"></textarea><button type="button" id="ch-send">Invia</button></div>';
    document.body.appendChild(as);
    $('b-chat').onclick = toggle;
    as.querySelector('.x').onclick = close;
    $('ch-to').onchange = function () { state.to = $('ch-to').value; };
    $('ch-send').onclick = send;
    $('ch-text').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.open) { close(); e.stopPropagation(); } });
    setInterval(function () { if (state.open) load(); }, 15000);
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  PO.chat = { open: open, close: close, load: load, state: state };
})(window.VisualOffice = window.VisualOffice || {});
