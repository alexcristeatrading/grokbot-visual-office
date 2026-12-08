/* i18n: zh (default), en and it. Add a language by adding a key to DICT.
 * Modified for My AI Company (2026-12-07): added the `it` locale, langName, and the keys
 * syncFail/lastGood/today/approve/reject/notePh/ts_archived used by the sync badge and the host reply provider. */
(function (PO) {
  var DICT = {
    zh: {
      title: 'AI 像素办公室', team: '全队', refresh: '刷新', fit: '适配', lang: 'EN',
      live: '实时数据', sample: '示例数据', snapshot: '内置快照', updated: '数据更新',
      now: '正在做', done: '已完成', confirm: '待你确认', nothingNow: '现在手上没有进行中的任务',
      nothingDone: '还没有完成记录', nothingConfirm: '没有需要你确认的事 👍', more: '再显示 {n} 条',
      st_working: '工作中', st_idle: '摸鱼中', st_stuck: '卡住了', st_waiting_approval: '待你确认',
      st_offline: '充电中（下线）', st_unplugged: '未连接', st_done: '刚完成', st_meeting: '开会中', st_boss: '统筹全队',
      ts_running: '进行中', ts_done: '已完成', ts_queued: '排队', ts_stuck: '卡住', ts_cancelled: '已取消',
      ts_pending: '待确认', ts_answered: '已答复',
      answered: '已答复 · 等助手处理', answeredN: '已答复 {n} 条', closedN: '已完成任务上的问题 {n}', rs_answered: '已答复', rs_seen: '助手已看到', rs_handled: '助手已处理', rs_sending: '答复待发送', rs_failed: '提交失败', rs_stored_undelivered: '已记录 · 未送达助手', yourAnswer: '你的答复：', answerLocked: '无法修改答复：该请求已有答复，且已送达（或正在送达）助手。', changeAnswer: '修改答复',
      answer: '答复', replyPh: '有意见或要求就写在这里；直接点提交 = 同意', send: '提交', sentOk: '已提交', agree: '同意（没有补充）',
      started: '开始', last: '最近', finished: '完成', subtasks: '子任务', lastActive: '最近动静',
      emptyDesk: '{n} 号工位 · 空位', emptyDeskTip: '这里还没人。在数据里多加一个助手或真人员工，就会坐到这里。',
      desk: '{n} 号工位', bossDesk: '中央指挥台', human: '真人', ai: 'AI 助手',
      meetingOn: '会议中 · {p}', firework: '🎉 {a} 完成了「{t}」', loadFail: '没连上数据源，显示的是{s}',
      agents: '{n} 位', teamSub: '进行中 {r} · 待你确认 {c}', progress: '进度',
      c_working: '工作', c_meeting: '开会', c_waiting: '待确认', c_stuck: '卡住', c_idle: '摸鱼', c_offline: '充电',
      hint: '拖动平移 · 滚轮/双指缩放 · 点人物或工位查看任务',
      langName: '中文', today: '今天', syncFail: '同步失败', lastGood: '最后有效数据 {t}', approve: '同意', reject: '拒绝', notePh: '备注（可选）', ts_archived: '已归档',
      docs: '文档', nothingDocs: '还没有文档', chat: '聊天', chatSend: '发送', chatPh: '写一条消息…', chatTo: '发给', chatEmpty: '还没有消息', chatSent: '已送达', chatSending: '发送中', chatFailed: '未送达', chatVoice: '此版本不支持语音通话'
    },
    en: {
      title: 'Grokbot Visual Office', team: 'Team', refresh: 'Refresh', fit: 'Fit', lang: '中文',
      live: 'Live data', sample: 'Sample data', snapshot: 'Built-in snapshot', updated: 'Updated',
      now: 'Doing', done: 'Done', confirm: 'Needs you', nothingNow: 'Nothing in progress right now',
      nothingDone: 'Nothing finished yet', nothingConfirm: 'Nothing needs your answer 👍', more: 'Show {n} more',
      st_working: 'Working', st_idle: 'Idle', st_stuck: 'Stuck', st_waiting_approval: 'Needs you',
      st_offline: 'Charging (offline)', st_unplugged: 'Not connected', st_done: 'Just finished', st_meeting: 'In a meeting', st_boss: 'Leading the team',
      ts_running: 'Running', ts_done: 'Done', ts_queued: 'Queued', ts_stuck: 'Stuck', ts_cancelled: 'Cancelled',
      ts_pending: 'Pending', ts_answered: 'Answered',
      answered: 'Answered · waiting for the agent', answeredN: '{n} answered', closedN: 'Questions on finished tasks: {n}', rs_answered: 'Answered', rs_seen: 'Seen by agent', rs_handled: 'Handled', rs_sending: 'Not sent yet', rs_failed: 'Failed', rs_stored_undelivered: 'Recorded · not delivered to the agent', yourAnswer: 'Your answer:', answerLocked: 'Cannot change the answer: this request already has an answer that was delivered (or is being delivered) to the agent.', changeAnswer: 'Change answer',
      answer: 'Answer', replyPh: 'Add a comment, or just press Send to approve', send: 'Send', sentOk: 'Sent', agree: 'Approved (no comment)',
      started: 'Started', last: 'Last', finished: 'Finished', subtasks: 'Subtasks', lastActive: 'Last active',
      emptyDesk: 'Desk {n} · free', emptyDeskTip: 'Nobody sits here yet. Add another agent or a human to your data and they will take this desk.',
      desk: 'Desk {n}', bossDesk: 'Command desk', human: 'Human', ai: 'AI agent',
      meetingOn: 'Meeting · {p}', firework: '🎉 {a} finished “{t}”', loadFail: 'Could not reach the data source, showing {s}',
      agents: '{n} members', teamSub: '{r} running · {c} need you', progress: 'Progress',
      c_working: 'Working', c_meeting: 'Meeting', c_waiting: 'Needs you', c_stuck: 'Stuck', c_idle: 'Idle', c_offline: 'Charging',
      hint: 'Drag to pan · wheel/pinch to zoom · tap a character or desk',
      langName: 'EN', today: 'Today', syncFail: 'Sync failed', lastGood: 'last good data {t}', approve: 'Approve', reject: 'Reject', notePh: 'Optional note', ts_archived: 'Archived',
      docs: 'Documents', nothingDocs: 'no documents yet', chat: 'Chat', chatSend: 'Send', chatPh: 'Write a message…', chatTo: 'To', chatEmpty: 'No messages yet', chatSent: 'Delivered', chatSending: 'Sending', chatFailed: 'Failed', chatVoice: 'Voice calls are not available in this version'
    },
    it: {
      title: 'Ufficio del Socio Supremo Alex', team: 'Squadra', refresh: 'Aggiorna', fit: 'Adatta', lang: 'EN',
      live: 'Dati in tempo reale', sample: 'Dati di esempio', snapshot: 'Snapshot incorporato', updated: 'Aggiornato',
      now: 'In corso', done: 'Completati', confirm: 'Serve te', nothingNow: 'Nessuna attività in corso',
      nothingDone: 'Ancora niente di completato', nothingConfirm: 'Niente da approvare 👍', more: 'Mostra altri {n}',
      st_working: 'Al lavoro', st_idle: 'In attesa di incarichi', st_stuck: 'Bloccato', st_waiting_approval: 'Serve te',
      st_offline: 'In ricarica (offline)', st_unplugged: 'Non collegato', st_done: 'Ha appena finito', st_meeting: 'In riunione', st_boss: 'Coordina la squadra',
      ts_running: 'In corso', ts_done: 'Completato', ts_queued: 'In coda', ts_stuck: 'Bloccato', ts_cancelled: 'Annullato', ts_archived: 'Archiviato',
      ts_pending: 'Da approvare', ts_answered: 'Risposto',
      answered: "Risposto · in attesa dell'agente", answeredN: '{n} con risposta', closedN: 'Domande su attività chiuse: {n}', rs_answered: 'Risposto', rs_seen: "Vista dall'agente", rs_handled: 'Eseguita', rs_sending: 'Non ancora inviata', rs_failed: 'Invio non riuscito', rs_stored_undelivered: "Risposta registrata · non consegnata all'agente", yourAnswer: 'Tua risposta:', answerLocked: "Non puoi cambiare la risposta: questa richiesta ha già una risposta consegnata (o in consegna) all'agente.", changeAnswer: 'Cambia risposta',
      answer: 'Rispondi', replyPh: 'Aggiungi una nota, oppure premi Invia per approvare', send: 'Invia', sentOk: 'Inviato', agree: 'Approva (nessuna nota)',
      started: 'Iniziato', last: 'Ultimo agg.', finished: 'Finito', subtasks: 'Sotto-attività', lastActive: 'Ultima attività',
      emptyDesk: 'Scrivania {n} · libera', emptyDeskTip: "Qui non c'è ancora nessuno. Aggiungi un agente o una persona ai dati e si siederà qui.",
      desk: 'Scrivania {n}', bossDesk: 'Plancia di comando', human: 'Persona', ai: 'Agente AI',
      meetingOn: 'Riunione · {p}', firework: '🎉 {a} ha completato «{t}»', loadFail: 'Fonte dati non raggiungibile, mostro {s}',
      agents: '{n} membri', teamSub: '{r} in corso · {c} servono te', progress: 'Avanzamento',
      c_working: 'Al lavoro', c_meeting: 'Riunione', c_waiting: 'Serve te', c_stuck: 'Bloccati', c_idle: 'In attesa', c_offline: 'Offline',
      hint: 'Trascina per spostarti · rotella/pizzico per lo zoom · tocca un agente o una scrivania',
      langName: 'IT', today: 'Oggi', syncFail: 'Sincronizzazione non riuscita', lastGood: 'ultimo dato valido {t}', approve: 'Approva', reject: 'Rifiuta', notePh: 'Nota facoltativa',
      docs: 'Documenti', nothingDocs: 'nessun documento ancora', chat: 'Chat', chatSend: 'Invia', chatPh: 'Scrivi un messaggio…', chatTo: 'A', chatEmpty: 'Nessun messaggio ancora', chatSent: 'Inviato', chatSending: 'Invio in corso', chatFailed: 'Non consegnato', chatVoice: 'Le chiamate vocali non sono previste in questa versione'
    }
  };
  var lang = 'zh';
  PO.i18n = {
    DICT: DICT,
    set: function (l) { if (DICT[l]) { lang = l; try { localStorage.setItem('gvo.lang', l); } catch (e) {} } },
    get lang() { return lang; },
    /* next language in the toggle cycle (list = cfg.langs, default zh/en) */
    next: function (list) { list = (list || ['zh', 'en']).filter(function (l) { return DICT[l]; }); var i = list.indexOf(lang); return list[(i + 1) % list.length] || 'en'; },
    t: function (k, v) { var s = (DICT[lang] && DICT[lang][k]) || DICT.zh[k] || k; if (v) for (var n in v) s = s.split('{' + n + '}').join(v[n]); return s; }
  };
})(window.VisualOffice = window.VisualOffice || {});
