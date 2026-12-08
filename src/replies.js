/* Answering 待你确认 questions from the panel. Optional: without cfg.replies the office is read-only.
 * cfg.replies is a "reply provider", either your own object or {type:'http', ...} for the built-in one below.
 *   status(agent, task, confirm) -> null | {state:'answered'|'seen'|'handled'|'sending'|'failed', label?}
 *       answered/seen/handled: the question leaves 待你确认 and stops counting; sending/failed only shows a flag.
 *   box(agent, task, confirm)    -> HTML string drawn under the question (your reply UI)          [optional]
 *   sync()                       -> Promise, called on every data refresh (fetch the answer list)  [optional]
 *   busy()                       -> true while the user is typing, so the panel is not redrawn     [optional]
 *   onChange(fn)                 -> call fn() whenever answers change                              [optional]
 * Built-in HTTP provider:  cfg.replies = { type:'http', post:'/api/answers', list:'/api/answers', headers:{} }
 *   POST post  JSON {agentId, taskId, task, confirmId, question, text}  -> any 2xx
 *   GET  list  -> {items:[{confirmId, status:'answered'|'seen'|'handled', text?}]}   (server is authoritative)
 * In-memory provider (demos, offline tries; nothing is sent anywhere):  cfg.replies = { type:'memory' } */
(function (PO) {
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  PO.replies = {
    memory: function () {
      var got = {}, subs = [], emit = function () { subs.forEach(function (f) { try { f(); } catch (e) {} }); };
      document.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('[data-rsend]'); if (!b) return; ev.preventDefault();
        var el = b.closest('.rbox'), ta = el.querySelector('textarea'), cid = el.dataset.cid;
        got[cid] = { state: 'sending', text: (ta.value || '').trim() || PO.i18n.t('agree') }; b.disabled = true; emit();
        setTimeout(function () { got[cid].state = 'answered'; emit(); }, 500);
      });
      return { onChange: function (f) { subs.push(f); }, answers: got,
        status: function (a, t, c) { return got[c.id] ? { state: got[c.id].state } : null; },
        busy: function () { var e = document.activeElement; return !!(e && e.closest && e.closest('.rbox')); },
        box: function (a, t, c) { var T = PO.i18n.t;
          return '<div class="rbox" data-cid="' + esc(c.id) + '"><textarea rows="1" placeholder="' + esc(T('replyPh')) + '"></textarea><div class="rr"><button type="button" data-rsend>' + esc(T('send')) + '</button></div></div>'; } };
    },
    http: function (o) {
      var srv = null, local = {}, subs = [], LK = 'gvo.replies';
      try { local = JSON.parse(localStorage.getItem(LK) || '{}'); } catch (e) {}
      var save = function () { try { localStorage.setItem(LK, JSON.stringify(local)); } catch (e) {} };
      var emit = function () { subs.forEach(function (f) { try { f(); } catch (e) {} }); };
      var cred = o.credentials || 'same-origin', H = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {});
      /* My AI Company (2026-12-08): errors of a refused POST (409 = the request already has a delivered answer) are kept per
         confirmId and shown in the panel; after every POST that reached the server the answer list is re-read, and re-read again
         a few seconds later because the bridge marks a failed webhook delivery (401) only after its inline retries (~7 s). */
      var errors = {}, followUps = [2500, 6000, 10000];
      function scheduleFollowUps() { followUps.forEach(function (ms) { setTimeout(function () { sync(true); }, ms); }); }
      async function post(x, fromSync) {
        var cid = x.body && x.body.confirmId, code = 0;
        try { var r = await fetch(o.post, { method: 'POST', credentials: cred, headers: H, body: JSON.stringify(x.body) });
          code = r.status;
          x.state = r.ok ? 'answered' : r.status >= 400 && r.status < 500 ? 'failed' : 'sending';
          if (r.status === 409) { var j = null; try { j = await r.json(); } catch (e) {} x.rejected = true;
            errors[cid] = { status: 409, message: (j && j.error) || '' }; }
          else if (r.ok) delete errors[cid];
        } catch (e) { x.state = 'sending'; }
        save();
        if (!fromSync && code && code < 500 && o.list) { await sync(true); if (code !== 409) scheduleFollowUps(); }
        else emit();
      }
      async function sync(noRetry) {
        if (!noRetry) for (var k in local) if (local[k].state === 'sending') await post(local[k], true);
        if (!o.list) return;
        try { var r = await fetch(o.list + (o.list.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), { credentials: cred, headers: o.headers || {}, cache: 'no-store' });
          if (!r.ok) return; var j = await r.json(), m = {};
          (j.items || []).forEach(function (s) { if (s && s.confirmId != null) m[s.confirmId] = { state: s.status === 'new' ? 'answered' : s.status || 'answered', text: s.text }; });
          srv = m; for (var k2 in local) if (local[k2].state !== 'sending' && local[k2].state !== 'failed') delete local[k2]; save(); emit();
        } catch (e) {}
      }
      document.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('[data-rsend]'); if (!b) return; ev.preventDefault();
        var el = b.closest('.rbox'), ta = el.querySelector('textarea'), d = el.dataset, T = PO.i18n.t;
        var x = local[d.cid] = { state: 'sending', body: { agentId: d.ag, taskId: d.tid, task: d.tk, confirmId: d.cid, question: d.q, text: (ta.value || '').trim() || T('agree') } };
        ta.value = ''; b.disabled = true; save(); emit(); post(x);
      });
      return {
        sync: sync, onChange: function (f) { subs.push(f); },
        /* Modified for My AI Company (2026-12-07): the server is authoritative once it has the answer. A local 'failed'
           (this browser's POST was refused, e.g. 409) no longer hides the stored answer; a server 'failed' means the answer
           IS stored but its delivery to the agent's webhook failed (returned with stored:true and the stored text). */
        status: function (a, t, c) { var l = local[c.id], s = srv && srv[c.id], out;
          if (l && l.state === 'sending') out = { state: 'sending' };
          else if (s) out = Object.assign({}, s, s.state === 'failed' ? { stored: true } : {});
          else { out = l && l.state === 'failed' && !l.rejected ? { state: 'failed' } : l && l.state !== 'failed' ? { state: l.state } : null;
            if (out && l && l.state === 'answered' && l.body && l.body.text) out.text = l.body.text; }   // a change not yet re-read from the server
          if (errors[c.id]) out = Object.assign({}, out || {}, { notice: errors[c.id] });
          return out; },
        error: function (c) { return errors[c.id] || null; },
        /* busy = the user is typing a note. A focused Approva / Rifiuta button (it keeps focus after the click) must not block
           the panel redraw, otherwise the new state only appears after a click elsewhere or a reload. */
        busy: function () { var e = document.activeElement; return !!(e && e.tagName === 'TEXTAREA' && e.closest && e.closest('.rbox')) || [].some.call(document.querySelectorAll('.rbox textarea'), function (t) { return t.value.trim(); }); },
        box: function (a, t, c) { var T = PO.i18n.t;
          return '<div class="rbox" data-cid="' + esc(c.id) + '" data-ag="' + esc(a.id) + '" data-tid="' + esc(t.id) + '" data-tk="' + esc(t.title) + '" data-q="' + esc(c.question) + '"><textarea rows="1" placeholder="' + esc(T('replyPh')) + '"></textarea>' +
            '<div class="rr"><button type="button" data-rsend>' + esc(T('send')) + '</button></div></div>'; }
      };
    }
  };
})(window.VisualOffice = window.VisualOffice || {});
