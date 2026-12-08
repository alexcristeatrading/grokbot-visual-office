/* My AI Company host script (new file, 2026-12-07). Loaded after src/replies.js and before src/main.js.
 * Builds the reply provider for the dashboard: the stock HTTP provider (POST/GET /api/answers) with an
 * Approva / Rifiuta pair instead of the single "Send" button. The chosen decision is written at the start of
 * the answer text ("Approva" or "Rifiuta", then ": <nota>" if a note was typed); the bridge reads it from there.
 * The dashboard core is unchanged: main.js uses cfg.replies as-is when it is a provider object. */
(function (PO) {
  var cfg = window.VISUAL_OFFICE_CONFIG = window.VISUAL_OFFICE_CONFIG || {};
  var rc = cfg.replies;
  if (!rc || rc.type !== 'http' || !PO.replies || !PO.replies.http) return;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  /* capture phase: runs before the stock provider's click handler, which then posts textarea.value as `text` */
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-rsend][data-decision]'); if (!b) return;
    var box = b.closest('.rbox'), ta = box && box.querySelector('textarea'); if (!ta) return;
    var note = (ta.value || '').trim(), word = PO.i18n.t(b.dataset.decision === 'reject' ? 'reject' : 'approve');
    ta.value = word + (note ? ': ' + note : '');
    box.querySelectorAll('[data-rsend]').forEach(function (x) { x.disabled = true; });
  }, true);
  var base = PO.replies.http(rc);
  var recorded = function (c) { var r = c && c.reply; return !!(r && r.text && (r.stored || r.state === 'answered' || r.state === 'seen' || r.state === 'handled')); };
  /* the bridge accepts a new answer only while the stored one is 'failed' (recorded, delivery to the agent failed); any other
     recorded answer gets 409, so "Cambia risposta" is offered only for recorded-but-undelivered answers */
  var changeable = function (c) { var r = c && c.reply; return !!(r && r.state === 'failed' && r.stored); };
  cfg.replies = Object.assign({}, base, {
    /* A request that already has a recorded answer no longer shows Approva / Rifiuta straight away (a second click could
       silently replace the recorded decision, e.g. Approva -> Rifiuta): the buttons sit behind "Cambia risposta". */
    box: function (a, t, c) { var T = PO.i18n.t;
      var inner = '<div class="rbox" data-cid="' + esc(c.id) + '" data-ag="' + esc(a.id) + '" data-tid="' + esc(t.id) + '" data-tk="' + esc(t.title) + '" data-q="' + esc(c.question) + '">' +
        '<textarea rows="1" placeholder="' + esc(T('notePh')) + '"></textarea>' +
        '<div class="rr"><button type="button" data-rsend data-decision="reject" class="rej">✕ ' + esc(T('reject')) + '</button> <button type="button" data-rsend data-decision="approve" class="apv">✓ ' + esc(T('approve')) + '</button></div></div>';
      var notice = c && c.reply && c.reply.notice ? '<div class="rnotice" role="alert">' + esc(T('answerLocked')) + '</div>' : '';
      if (!recorded(c)) return inner + notice;
      return (changeable(c) ? '<details class="rchange"><summary>' + esc(T('changeAnswer')) + '</summary>' + inner + '</details>' : '') + notice; }
  });
})(window.VisualOffice = window.VisualOffice || {});
