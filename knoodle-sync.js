// knoodle-sync.js
window.KnoodleSync = (function () {
  const LS = {
    sessions: 'knoodle_focus_sessions_v1',
    settings: 'knoodle_focus_settings_v1',
    topics: 'knoodle_topics_v1',
    topicsTomb: 'knoodle_topics_tomb_v1',
    tasks: 'knoodle_tasks_v1',
    tasksTomb: 'knoodle_tasks_tomb_v1',
    achievements: 'knoodle_achievements_v1',
    sessionsTomb: 'knoodle_sessions_tomb_v1',
    legacy: 'knoodle_timer_stats'
  };

  let client = null;
  let userId = null;
  let readyPromise = null;
  let lastSyncAt = 0;

  const ACHIEVEMENTS = [
    { id: 'first-focus',     name: 'First Focus',     desc: 'First session',      icon: '🌱', check: s => s.totalSessions >= 1 },
    { id: 'getting-started', name: 'Getting Started', desc: '10 sessions',        icon: '📚', check: s => s.totalSessions >= 10 },
    { id: 'regular',         name: 'Regular',         desc: '50 sessions',        icon: '🎯', check: s => s.totalSessions >= 50 },
    { id: 'centurion',       name: 'Centurion',       desc: '100 sessions',       icon: '💯', check: s => s.totalSessions >= 100 },
    { id: 'marathon',        name: 'Marathon',        desc: '250 sessions',       icon: '🏆', check: s => s.totalSessions >= 250 },
    { id: 'day-one',         name: 'Day One',         desc: '1-day streak',       icon: '🌤', check: s => s.bestStreak >= 1 },
    { id: 'week-warrior',    name: 'Week Warrior',    desc: '7-day streak',       icon: '🔥', check: s => s.bestStreak >= 7 },
    { id: 'fortnight',       name: 'Fortnight',       desc: '14-day streak',      icon: '⚡', check: s => s.bestStreak >= 14 },
    { id: 'month-master',    name: 'Month Master',    desc: '30-day streak',      icon: '👑', check: s => s.bestStreak >= 30 },
    { id: 'iron-will',       name: 'Iron Will',       desc: '100-day streak',     icon: '💎', check: s => s.bestStreak >= 100 },
    { id: 'deep-diver',      name: 'Deep Diver',      desc: 'A 60+ min session',  icon: '🌊', check: s => s.longestSeconds >= 3600 },
    { id: 'early-bird',      name: 'Early Bird',      desc: 'Session before 8am', icon: '🌅', check: s => s.hasEarly },
    { id: 'night-owl',       name: 'Night Owl',       desc: 'Session after 10pm', icon: '🦉', check: s => s.hasLate },
    { id: 'weekender',       name: 'Weekender',       desc: 'Weekend session',    icon: '🌴', check: s => s.hasWeekend },
    { id: 'organized',       name: 'Organized',       desc: 'First task created', icon: '📝', check: s => s.tasksCreated >= 1 },
    { id: 'task-master',     name: 'Task Master',     desc: '20 tasks completed', icon: '✅', check: s => s.tasksCompleted >= 20 },
    { id: 'categorized',     name: 'Categorized',     desc: 'First topic tag',    icon: '🏷', check: s => s.distinctTopics >= 1 },
    { id: 'collector',       name: 'Collector',       desc: '5 different topics', icon: '📦', check: s => s.distinctTopics >= 5 }
  ];

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : ((r & 3) | 8)).toString(16);
    });
  }
  function readJson(k, fb) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch (e) { return fb; } }
  function writeJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  // ---------- Sessions ----------
  function loadSessions() { const a = readJson(LS.sessions, []); return Array.isArray(a) ? a : []; }
  function saveSessions(a) { writeJson(LS.sessions, a); }

  function migrateLegacy() {
    const raw = localStorage.getItem(LS.legacy);
    if (!raw) return;
    if (loadSessions().length > 0) { localStorage.removeItem(LS.legacy); return; }
    try {
      const legacy = JSON.parse(raw);
      const totalSec = Math.max(0, parseInt(legacy.totalFocus || 0, 10));
      const count = Math.max(0, parseInt(legacy.sessions || 0, 10));
      if (totalSec < 60 && count === 0) { localStorage.removeItem(LS.legacy); return; }
      const n = Math.max(1, count);
      const per = Math.max(60, Math.round(totalSec / n));
      const now = Date.now();
      const seeded = [];
      for (let i = 0; i < n; i++) {
        const end = new Date(now - i * 60000);
        const start = new Date(end.getTime() - per * 1000);
        seeded.push({
          localId: uuid(), mode: 'pomodoro', phase: 'focus',
          durationSeconds: per, startedAt: start.toISOString(), endedAt: end.toISOString(),
          sessionName: 'Imported', note: 'From earlier version', topicId: null, synced: false
        });
      }
      saveSessions(seeded);
      localStorage.removeItem(LS.legacy);
    } catch (e) {}
  }

  // ---------- Topics ----------
  function loadTopics() { const a = readJson(LS.topics, []); return Array.isArray(a) ? a : []; }
  function saveTopics(a) { writeJson(LS.topics, a); }
  function loadTopicTomb() { const a = readJson(LS.topicsTomb, []); return Array.isArray(a) ? a : []; }
  function saveTopicTomb(a) { writeJson(LS.topicsTomb, a); }

  function listTopics() {
    return loadTopics().slice().sort((a, b) => a.name.localeCompare(b.name));
  }
  function addTopic(name, color) {
    const t = { id: uuid(), name: String(name || '').trim(), color: color || '#355872', updatedAt: Date.now(), synced: false };
    if (!t.name) return null;
    const arr = loadTopics(); arr.push(t); saveTopics(arr);
    pushSoon();
    return t;
  }
  function updateTopic(id, patch) {
    const arr = loadTopics();
    const i = arr.findIndex(x => x.id === id);
    if (i < 0) return null;
    arr[i] = { ...arr[i], ...patch, updatedAt: Date.now(), synced: false };
    saveTopics(arr);
    pushSoon();
    return arr[i];
  }
  function removeTopic(id) {
    saveTopics(loadTopics().filter(x => x.id !== id));
    const tomb = loadTopicTomb(); tomb.push({ id, deletedAt: Date.now() }); saveTopicTomb(tomb);
    // detach from sessions and tasks locally
    saveSessions(loadSessions().map(s => s.topicId === id ? { ...s, topicId: null, synced: false } : s));
    saveTasks(loadTasks().map(t => t.topicId === id ? { ...t, topicId: null, updatedAt: Date.now(), synced: false } : t));
    pushSoon();
  }
  function getTopic(id) { return loadTopics().find(x => x.id === id) || null; }

  // ---------- Tasks ----------
  function loadTasks() { const a = readJson(LS.tasks, []); return Array.isArray(a) ? a : []; }
  function saveTasks(a) { writeJson(LS.tasks, a); }
  function loadTaskTomb() { const a = readJson(LS.tasksTomb, []); return Array.isArray(a) ? a : []; }
  function saveTaskTomb(a) { writeJson(LS.tasksTomb, a); }

  const statusOf = t => t.done ? 'done' : (t.status && t.status !== 'done' ? t.status : 'todo');
  const posOf = t => t.position != null ? t.position : -t.createdAt / 1000;
  function listTasks() {
    return loadTasks().map(t => ({ ...t, status: statusOf(t) })).sort((a, b) => posOf(a) - posOf(b));
  }
  function addTask(fields) {
    const t = {
      id: uuid(),
      title: String(fields.title || '').trim(),
      note: fields.note || null,
      dueDate: fields.dueDate || null,
      topicId: fields.topicId || null,
      done: false, completedAt: null,
      status: 'todo', position: -Date.now() / 1000,
      createdAt: Date.now(), updatedAt: Date.now(),
      synced: false
    };
    if (!t.title) return null;
    const arr = loadTasks(); arr.push(t); saveTasks(arr);
    pushSoon();
    return t;
  }
  function updateTask(id, patch) {
    const arr = loadTasks();
    const i = arr.findIndex(x => x.id === id);
    if (i < 0) return null;
    arr[i] = { ...arr[i], ...patch, updatedAt: Date.now(), synced: false };
    if ('status' in patch) arr[i].done = patch.status === 'done';
    else if ('done' in patch) arr[i].status = patch.done ? 'done' : 'todo';
    if (arr[i].done !== !!arr[i].completedAt) arr[i].completedAt = arr[i].done ? Date.now() : null;
    saveTasks(arr);
    pushSoon();
    return arr[i];
  }
  function removeTask(id) {
    saveTasks(loadTasks().filter(x => x.id !== id));
    const tomb = loadTaskTomb(); tomb.push({ id, deletedAt: Date.now() }); saveTaskTomb(tomb);
    pushSoon();
    setTimeout(checkAchievements, 50);
  }

  function removeSession(localId) {
    saveSessions(loadSessions().filter(s => s.localId !== localId));
    const tomb = readJson(LS.sessionsTomb, []); tomb.push({ id: localId }); writeJson(LS.sessionsTomb, tomb);
    pushSoon();
  }

  // Delete on the server; keep the ones that failed so they are retried
  async function flushTomb(table, column, key) {
    for (const t of readJson(key, [])) {
      const { error } = await client.from(table).delete().eq(column, t.id).eq('user_id', userId);
      if (!error) writeJson(key, readJson(key, []).filter(x => x.id !== t.id));
    }
  }
  const deletedIds = key => new Set(readJson(key, []).map(t => t.id));
  // A synced item missing from a complete server reply was deleted on another device
  const goneRemotely = (item, data) => item.synced && data.length < 1000;

  // ---------- Achievements ----------
  function loadUnlocked() { const a = readJson(LS.achievements, []); return Array.isArray(a) ? a : []; }
  function saveUnlocked(a) { writeJson(LS.achievements, a); }

  function computeStats() {
    const sessions = loadSessions().filter(s => s.phase === 'focus');
    const byDay = {};
    let total = 0, longest = 0, hasEarly = false, hasLate = false, hasWeekend = false;
    const distinctTopicIds = new Set();
    for (const s of sessions) {
      const d = new Date(s.startedAt);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      byDay[key] = (byDay[key] || 0) + (s.durationSeconds || 0);
      total += s.durationSeconds || 0;
      if ((s.durationSeconds || 0) > longest) longest = s.durationSeconds;
      const hr = d.getHours();
      if (hr < 8) hasEarly = true;
      if (hr >= 22) hasLate = true;
      const dow = d.getDay();
      if (dow === 0 || dow === 6) hasWeekend = true;
      if (s.topicId) distinctTopicIds.add(s.topicId);
    }
    // best streak ever
    const days = Object.keys(byDay).sort();
    let bestStreak = 0, cur = 0, prev = null;
    for (const dk of days) {
      const d = new Date(dk + 'T12:00:00');
      if (prev) {
        const diff = Math.round((d - prev) / 86400000);
        cur = diff === 1 ? cur + 1 : 1;
      } else cur = 1;
      if (cur > bestStreak) bestStreak = cur;
      prev = d;
    }
    const today = new Date();
    const todayKey = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    const todaySeconds = byDay[todayKey] || 0;
    const todaySessions = sessions.filter(s => {
      const d = new Date(s.startedAt);
      const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      return k === todayKey;
    }).length;

    const tasks = loadTasks();
    const tasksCompleted = tasks.filter(t => t.done).length;

    return {
      totalSessions: sessions.length,
      totalSeconds: total,
      todaySeconds,
      todaySessions,
      longestSeconds: longest,
      bestStreak,
      byDay,
      hasEarly, hasLate, hasWeekend,
      distinctTopics: distinctTopicIds.size,
      tasksCreated: tasks.length,
      tasksCompleted
    };
  }

  function checkAchievements() {
    const stats = computeStats();
    const unlocked = new Set(loadUnlocked());
    const newly = [];
    for (const a of ACHIEVEMENTS) {
      if (unlocked.has(a.id)) continue;
      try { if (a.check(stats)) { unlocked.add(a.id); newly.push(a); } } catch (e) {}
    }
    if (newly.length) {
      saveUnlocked(Array.from(unlocked));
      // fire callback
      if (typeof KnoodleSync.onAchievementUnlock === 'function') {
        newly.forEach(a => { try { KnoodleSync.onAchievementUnlock(a); } catch (e) {} });
      }
      pushSoon();
    }
    return newly;
  }

  // ---------- Session recording ----------
  function recordSession(opts) {
    const dur = Math.max(1, Math.round(opts.durationSeconds || 0));
    const end = opts.endedAt ? new Date(opts.endedAt) : new Date();
    const start = opts.startedAt ? new Date(opts.startedAt) : new Date(end.getTime() - dur * 1000);
    const s = {
      localId: uuid(),
      mode: opts.mode || 'pomodoro',
      phase: opts.phase || 'focus',
      durationSeconds: dur,
      startedAt: start.toISOString(),
      endedAt: end.toISOString(),
      sessionName: opts.sessionName || null,
      note: opts.note || null,
      topicId: opts.topicId || null,
      synced: false
    };
    const arr = loadSessions(); arr.unshift(s);
    if (arr.length > 5000) arr.length = 5000;
    saveSessions(arr);
    pushSoon();
    setTimeout(checkAchievements, 50);
    return s;
  }

  // ---------- Settings ----------
  function getSettings() { return readJson(LS.settings, { timer: {}, updatedAt: 0 }).timer || {}; }
  function persistSettings(timer) {
    const s = readJson(LS.settings, {});
    s.timer = timer; s.updatedAt = Date.now();
    writeJson(LS.settings, s);
    pushSoon();
  }

  // ---------- Sync ----------
  let pushTimer = null;
  function pushSoon() {
    if (!userId) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { syncAll().catch(() => {}); }, 800);
  }

  async function waitForAuth() {
    if (client) return userId;
    if (typeof supabaseClient === 'undefined') return null;
    client = supabaseClient;
    const { data } = await client.auth.getSession();
    if (!data || !data.session) return null;
    userId = data.session.user.id;
    return userId;
  }

  async function pushSessions() {
    const local = loadSessions();
    const pending = local.filter(s => !s.synced);
    if (!pending.length) return;
    const rows = pending.map(s => ({
      user_id: userId, local_id: s.localId,
      mode: s.mode, phase: s.phase,
      duration_seconds: s.durationSeconds,
      started_at: s.startedAt, ended_at: s.endedAt,
      session_name: s.sessionName, note: s.note, topic_id: s.topicId
    }));
    const { error } = await client.from('focus_sessions')
      .upsert(rows, { onConflict: 'user_id,local_id', ignoreDuplicates: true });
    if (error) return;
    const sent = new Set(pending.map(s => s.localId));
    saveSessions(loadSessions().map(s => sent.has(s.localId) ? { ...s, synced: true } : s));
  }

  async function pullSessions() {
    const { data, error } = await client.from('focus_sessions')
      .select('local_id, mode, phase, duration_seconds, started_at, ended_at, session_name, note, topic_id')
      .eq('user_id', userId)
      .order('started_at', { ascending: false })
      .limit(3000);
    if (error || !data) return;
    const remote = new Set(data.map(r => r.local_id));
    const local = loadSessions().filter(s => remote.has(s.localId) || !goneRemotely(s, data));
    const byId = new Map(local.map(s => [s.localId, s]));
    const dead = deletedIds(LS.sessionsTomb);
    for (const r of data) {
      if (dead.has(r.local_id)) continue;
      byId.set(r.local_id, {
        localId: r.local_id,
        mode: r.mode, phase: r.phase,
        durationSeconds: r.duration_seconds,
        startedAt: r.started_at, endedAt: r.ended_at,
        sessionName: r.session_name, note: r.note, topicId: r.topic_id,
        synced: true
      });
    }
    saveSessions(Array.from(byId.values()).sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)));
  }

  async function pushTopics() {
    await flushTomb('topics', 'id', LS.topicsTomb);
    const local = loadTopics();
    const pending = local.filter(t => !t.synced);
    if (!pending.length) return;
    const rows = pending.map(t => ({
      id: t.id, user_id: userId, name: t.name, color: t.color,
      updated_at: new Date(t.updatedAt).toISOString()
    }));
    const { error } = await client.from('topics').upsert(rows, { onConflict: 'id' });
    if (error) return;
    const sent = new Map(pending.map(t => [t.id, t.updatedAt]));
    saveTopics(loadTopics().map(t => sent.get(t.id) === t.updatedAt ? { ...t, synced: true } : t));
  }
  async function pullTopics() {
    const { data, error } = await client.from('topics').select('id, name, color, updated_at').eq('user_id', userId);
    if (error || !data) return;
    const local = loadTopics();
    const localById = new Map(local.map(t => [t.id, t]));
    const remoteById = new Map(data.map(r => [r.id, r]));
    const merged = [];
    for (const [id, l] of localById) {
      const r = remoteById.get(id);
      if (!r) { if (!goneRemotely(l, data)) merged.push(l); continue; }
      const rTime = new Date(r.updated_at).getTime();
      if (!l.synced && l.updatedAt >= rTime) merged.push(l);
      else merged.push({ id, name: r.name, color: r.color, updatedAt: rTime, synced: true });
    }
    for (const [id, r] of remoteById) {
      if (!localById.has(id) && !deletedIds(LS.topicsTomb).has(id)) {
        merged.push({ id, name: r.name, color: r.color, updatedAt: new Date(r.updated_at).getTime(), synced: true });
      }
    }
    saveTopics(merged);
  }

  async function pushTasks() {
    await flushTomb('tasks', 'id', LS.tasksTomb);
    const local = loadTasks();
    const pending = local.filter(t => !t.synced);
    if (!pending.length) return;
    const rows = pending.map(t => ({
      id: t.id, user_id: userId, title: t.title, note: t.note,
      due_date: t.dueDate, topic_id: t.topicId, done: t.done,
      completed_at: t.completedAt ? new Date(t.completedAt).toISOString() : null,
      updated_at: new Date(t.updatedAt).toISOString()
    }));
    const full = rows.map((row, i) => ({ ...row, status: statusOf(pending[i]), position: posOf(pending[i]) }));
    const { error } = await client.from('tasks').upsert(full, { onConflict: 'id' });
    if (error) {
      // Database not migrated yet: save the basic fields and keep the items pending
      if (/status|position/.test(error.message || '')) await client.from('tasks').upsert(rows, { onConflict: 'id' });
      return;
    }
    const sent = new Map(pending.map(t => [t.id, t.updatedAt]));
    saveTasks(loadTasks().map(t => sent.get(t.id) === t.updatedAt ? { ...t, synced: true } : t));
  }
  async function pullTasks() {
    const { data, error } = await client.from('tasks').select('*').eq('user_id', userId);
    if (error || !data) return;
    const local = loadTasks();
    const localById = new Map(local.map(t => [t.id, t]));
    const remoteById = new Map(data.map(r => [r.id, r]));
    const merged = [];
    for (const [id, l] of localById) {
      const r = remoteById.get(id);
      if (!r) { if (!goneRemotely(l, data)) merged.push(l); continue; }
      const rTime = new Date(r.updated_at).getTime();
      if (!l.synced && l.updatedAt >= rTime) merged.push(l);
      else merged.push({
        status: r.status || l.status, position: r.position ?? l.position,
        id, title: r.title, note: r.note, dueDate: r.due_date, topicId: r.topic_id,
        done: r.done, completedAt: r.completed_at ? new Date(r.completed_at).getTime() : null,
        createdAt: new Date(r.created_at).getTime(),
        updatedAt: rTime, synced: true
      });
    }
    for (const [id, r] of remoteById) {
      if (!localById.has(id) && !deletedIds(LS.tasksTomb).has(id)) {
        merged.push({
          status: r.status, position: r.position,
          id, title: r.title, note: r.note, dueDate: r.due_date, topicId: r.topic_id,
          done: r.done, completedAt: r.completed_at ? new Date(r.completed_at).getTime() : null,
          createdAt: new Date(r.created_at).getTime(),
          updatedAt: new Date(r.updated_at).getTime(), synced: true
        });
      }
    }
    saveTasks(merged);
  }

  async function pushAchievements() {
    const unlocked = loadUnlocked();
    if (!unlocked.length) return;
    const rows = unlocked.map(id => ({ user_id: userId, achievement_id: id }));
    try { await client.from('user_achievements').upsert(rows, { onConflict: 'user_id,achievement_id', ignoreDuplicates: true }); } catch (e) {}
  }
  async function pullAchievements() {
    const { data, error } = await client.from('user_achievements').select('achievement_id').eq('user_id', userId);
    if (error || !data) return;
    const set = new Set(loadUnlocked());
    for (const r of data) set.add(r.achievement_id);
    saveUnlocked(Array.from(set));
  }

  async function pushSettings() {
    const s = readJson(LS.settings, null);
    if (!s || !s.updatedAt) return;
    try {
      await client.from('user_settings').upsert({
        user_id: userId, timer_settings: s.timer,
        updated_at: new Date(s.updatedAt).toISOString()
      }, { onConflict: 'user_id' });
    } catch (e) {}
  }
  async function pullSettings() {
    const { data } = await client.from('user_settings').select('timer_settings, updated_at').eq('user_id', userId).maybeSingle();
    if (!data) return;
    const remoteTime = new Date(data.updated_at).getTime();
    const local = readJson(LS.settings, { timer: {}, updatedAt: 0 });
    if (remoteTime > (local.updatedAt || 0)) {
      writeJson(LS.settings, { timer: data.timer_settings || {}, updatedAt: remoteTime });
    }
  }

  let running = null;
  function syncAll() {
    if (!running) running = doSync().finally(() => { running = null; });
    return running;
  }
  async function doSync() {
    if (!userId) return;
    await flushTomb('focus_sessions', 'local_id', LS.sessionsTomb);
    await pullSettings();
    await pushTopics();
    await pushTasks();
    await pushSessions();
    await pushAchievements();
    await pushSettings();
    await pullTopics();
    await pullTasks();
    await pullSessions();
    await pullAchievements();
    lastSyncAt = Date.now();
  }

  window.addEventListener('online', () => pushSoon());

  async function init() {
    if (readyPromise) return readyPromise;
    readyPromise = (async () => {
      migrateLegacy();
      const uid = await waitForAuth();
      if (!uid) return;
      try { await syncAll(); } catch (e) {}
      try { checkAchievements(); } catch (e) {}
    })();
    return readyPromise;
  }

  function getSyncInfo() {
    const s = loadSessions();
    const t = loadTopics();
    const k = loadTasks();
    return {
      hasUser: !!userId,
      sessions: { total: s.length, synced: s.filter(x => x.synced).length },
      topics: { total: t.length, synced: t.filter(x => x.synced).length },
      tasks: { total: k.length, synced: k.filter(x => x.synced).length },
      lastSyncAt
    };
  }

  function clearLocal() {
    Object.values(LS).forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
  }

  return {
    init,
    onAchievementUnlock: null,
    recordSession,
    removeSession,
    getSettings,
    persistSettings,
    getStats: computeStats,
    getSessions: loadSessions,
    getSyncInfo,
    clearLocal,
    checkAchievements,
    achievements: {
      all: () => ACHIEVEMENTS.slice(),
      unlocked: () => loadUnlocked().slice(),
      compute: checkAchievements
    },
    topics: { list: listTopics, add: addTopic, update: updateTopic, remove: removeTopic, get: getTopic },
    tasks: { list: listTasks, add: addTask, update: updateTask, remove: removeTask }
  };
})();
