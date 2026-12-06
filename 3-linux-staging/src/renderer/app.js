// ============ Vajra Browser UI — core, profiles table, profile editor ============
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#2f7bff', '#5ac8fa', '#ff7a59', '#ffcc4d', '#ff5c9a', '#4da3ff', '#34d399', '#a3a9c2'];
const OS_ICON = { windows: 'monitor', macos: 'laptop', linux: 'terminal', android: 'smartphone', ios: 'smartphone' };
const OS_LABEL = { windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iPhone (iOS)' };
const LS = {
  get(k, d) { try { const v = localStorage.getItem('ml.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ml.' + k, JSON.stringify(v)); } catch {} }
};

const S = {
  page: LS.get('page', 'profiles'),
  profiles: [], folders: [], statuses: [], proxies: [], templates: [], defaults: {}, extensions: [], settings: {}, engines: [], presets: null,
  sync: { state: 'idle', followers: [], log: [] }, runs: [],
  sel: new Set(),
  filter: { nav: 'all', q: '', statusId: '', tag: '', os: '', proxy: '' },
  sort: LS.get('sort', { key: 'manual', dir: 1 }),
  pageNum: 0, pageSize: 50,
  notifications: [],
  appInfo: { version: '', update: { state: 'idle' } }
};

// ---------- أدوات عامة ----------
function errText(code) {
  return String(code || '').split(':').map((c) => (hasKey(c) ? t(c) : c)).join(' — ');
}
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 5000 : 2800);
}
async function call(name, ...args) {
  const r = await window.ml.call(name, ...args);
  if (!r.ok) { if (r.error === 'ERR_LICENSE_REQUIRED') showGate(); else toast(errText(r.error), 'err'); const e = new Error(r.error); e.handled = true; throw e; }
  return r.data;
}
const quiet = (p) => p.catch((e) => { if (!e.handled) console.error(e); return undefined; });
const fmtBytes = (n) => { n = Math.round(n || 0); if (n < 1024) return n + ' B'; const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3); return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i]; };
const fmtDur = (s) => { s = Math.round(s || 0); if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm'; return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'; };
const fmtDate = (ts) => ts ? new Date(ts).toLocaleString(LOCALES[LANG].intl, { dateStyle: 'short', timeStyle: 'short' }) : '—';
const timeAgo = (ts) => {
  if (!ts) return t('never');
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return t('now');
  if (m < 60) return t('minAgo', { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('hourAgo', { n: h });
  return t('dayAgo', { n: Math.floor(h / 24) });
};
const P = (id) => S.profiles.find((p) => p.id === id);
const folderName = (id) => (S.folders.find((f) => f.id === id) || {}).name || '';
const DEF_STATUS = { new: 'New', active: 'Active', warming: 'Warming', banned: 'Banned' };
const statusOf = (id) => { const s = S.statuses.find((x) => x.id === id) || { id, name: id, color: '#8a90a8' }; return DEF_STATUS[s.id] === s.name ? { ...s, name: t('sts_' + s.id) } : s; };
const proxyLabel = (p) => {
  if (p.proxyId) { const x = S.proxies.find((y) => y.id === p.proxyId); return x ? x.name : '—'; }
  return p.proxy && p.proxy.server ? p.proxy.server.replace(/^\w+:\/\//, '') : '';
};
const opt = (v, label, cur) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };

// ---------- طبقات: نوافذ، قوائم، تأكيد، إدخال ----------
function openModal({ title, body, foot = '', wide = false, onClose, cls = '' }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}"><div class="modal-head"><h2>${title}</h2><button class="icon-btn ghost" data-x>${ic('x')}</button></div><div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { ov.remove(); onClose && onClose(); };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelector('[data-x]').onclick = close;
  ov._close = close;
  $('#layer').appendChild(ov);
  return ov;
}
const closeTop = () => { const all = $$('#layer .overlay'); if (all.length) all[all.length - 1]._close(); };

function confirmBox(msg, { danger = false, ok } = {}) {
  return new Promise((resolve) => {
    const m = openModal({ title: t('confirm'), body: `<p style="line-height:1.8">${esc(msg)}</p>`, foot: `<button class="btn" data-c>${t('cancel')}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-o>${ok || t('ok')}</button>`, onClose: () => resolve(false) });
    m.querySelector('[data-c]').onclick = () => { m.remove(); resolve(false); };
    m.querySelector('[data-o]').onclick = () => { m.remove(); resolve(true); };
  });
}

function promptBox(title, { value = '', placeholder = '', type = 'text', multiline = false, label = '' } = {}) {
  return new Promise((resolve) => {
    const input = multiline ? `<textarea rows="8" id="pb" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input id="pb" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" style="width:100%">`;
    const m = openModal({ title, body: `${label ? `<p class="muted small">${label}</p>` : ''}${input}`, foot: `<button class="btn" data-c>${t('cancel')}</button><button class="btn primary" data-o>${t('ok')}</button>`, onClose: () => resolve(null) });
    const el = m.querySelector('#pb');
    setTimeout(() => { el.focus(); if (el.select) el.select(); }, 30);
    const done = () => { const v = el.value; m.remove(); resolve(v); };
    m.querySelector('[data-o]').onclick = done;
    m.querySelector('[data-c]').onclick = () => { m.remove(); resolve(null); };
    if (!multiline) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
  });
}

function selectBox(title, options, { value = '' } = {}) {
  return new Promise((resolve) => {
    const m = openModal({ title, body: `<select id="sb" style="width:100%">${options.map(([v, l]) => opt(v, l, value)).join('')}</select>`, foot: `<button class="btn" data-c>${t('cancel')}</button><button class="btn primary" data-o>${t('ok')}</button>`, onClose: () => resolve(undefined) });
    m.querySelector('[data-o]').onclick = () => { const v = m.querySelector('#sb').value; m.remove(); resolve(v); };
    m.querySelector('[data-c]').onclick = () => { m.remove(); resolve(undefined); };
  });
}

function showMenu(x, y, items) {
  closeMenus();
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}" class="${it.danger ? 'danger' : ''}" ${it.disabled ? 'disabled style="opacity:.4"' : ''}><span class="mi">${it.icon || ''}</span>${esc(it.label)}</button>`).join('');
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  m.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (!b || b.disabled) return;
    closeMenus();
    items[+b.dataset.i].run();
  });
}
const closeMenus = () => $$('.menu').forEach((m) => m.remove());
document.addEventListener('mousedown', (e) => { if (!e.target.closest('.menu')) closeMenus(); if (!e.target.closest('.notif-panel, #btn-bell')) $$('.notif-panel').forEach((x) => x.remove()); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if ($$('.menu').length) closeMenus(); else closeTop(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n' && !$('#layer .overlay')) { e.preventDefault(); openEditor(); }
});

// ---------- التحميل الأولي ----------
async function bootstrap() {
  const d = await call('app.bootstrap');
  Object.assign(S, { profiles: d.profiles, folders: d.folders, statuses: d.statuses, proxies: d.proxies, templates: d.templates, defaults: d.defaults, extensions: d.extensions, settings: d.settings, engines: d.engines, sync: d.sync });
  S.presets = await quiet(call('fingerprint.presets'));
  S.appInfo = await quiet(call('app.info')) || S.appInfo;
}
async function reload(keys = ['profiles']) {
  const d = await quiet(call('app.bootstrap'));
  if (!d) return;
  for (const k of keys) S[k] = d[k];
  render();
}

// ---------- الشريط الجانبي ----------
const PAGES = [
  ['profiles', ic('app-window'), 'navProfiles'], ['proxies', ic('globe'), 'navProxies'], ['extensions', ic('puzzle'), 'navExtensions'],
  ['sync', ic('mouse-pointer-click'), 'navSync'], ['bot', ic('cookie'), 'navBot'], ['dashboard', ic('chart-column'), 'navDashboard'], ['activity', ic('history'), 'navActivity'], ['settings', ic('settings'), 'navSettings']
];
function renderNav() {
  const running = S.profiles.filter((p) => p.state === 'running').length;
  $('#nav').innerHTML = PAGES.map(([id, ico, key]) => `<button class="nav-item ${S.page === id ? 'active' : ''}" data-page="${id}" title="${esc(t(key))}"><span class="ico">${ico}</span><span class="lbl">${t(key)}</span>${id === 'profiles' ? `<b>${S.profiles.filter((p) => !p.deletedAt).length}</b>` : id === 'sync' && S.sync.state !== 'idle' ? '<span class="dot live"></span>' : ''}</button>`).join('');
  const live = S.profiles.filter((p) => !p.deletedAt);
  const recentCut = Date.now() - 7 * 864e5;
  const navs = [
    ['all', ic('layers'), t('fAll'), live.length],
    ['fav', ic('star'), t('fFav'), live.filter((p) => p.favorite).length],
    ['recent', ic('clock'), t('fRecent'), live.filter((p) => p.lastOpened > recentCut).length],
    ['running', ic('activity'), t('fRunning'), running],
    ['trash', ic('trash-2'), t('fTrash'), S.profiles.filter((p) => p.deletedAt).length]
  ];
  $('#nav-folders').innerHTML = S.page !== 'profiles' ? '' : `
    ${navs.map(([id, ico, l, n]) => `<button class="nav-item ${S.filter.nav === id ? 'active' : ''}" data-nav="${id}"><span class="ico">${ico}</span><span class="lbl">${l}</span><b>${n}</b></button>`).join('')}
    <div class="nav-head" style="margin-top:10px"><span>${t('folders')}</span><button id="btn-add-folder" title="${esc(t('newFolder'))}">+</button></div>
    ${S.folders.map((f) => `<button class="nav-item ${S.filter.nav === 'folder:' + f.id ? 'active' : ''}" data-nav="folder:${f.id}" data-folder="${f.id}"><span class="ico">${ic('folder')}</span><span class="lbl">${esc(f.name)}</span><b>${live.filter((p) => p.folderId === f.id).length}</b></button>`).join('')}`;
}
$('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b) go(b.dataset.page); });
$('#nav-folders').addEventListener('click', async (e) => {
  if (e.target.closest('#btn-add-folder')) {
    const name = await promptBox(t('newFolder'));
    if (name && name.trim()) { const f = await quiet(call('folders.add', name.trim())); if (f) { S.folders.push(f); renderNav(); } }
    return;
  }
  const b = e.target.closest('[data-nav]');
  if (b) { S.filter.nav = b.dataset.nav; S.sel.clear(); S.pageNum = 0; render(); }
});
$('#nav-folders').addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-folder]');
  if (!b) return;
  e.preventDefault();
  const f = S.folders.find((x) => x.id === b.dataset.folder);
  showMenu(e.clientX, e.clientY, [
    { icon: ic('pencil'), label: t('rename'), run: async () => { const n = await promptBox(t('rename'), { value: f.name }); if (n) { await quiet(call('folders.rename', f.id, n)); f.name = n; render(); } } },
    { icon: ic('trash-2'), label: t('deleteFolder'), danger: true, run: async () => { if (await confirmBox(t('confirmDeleteFolder', { name: f.name }), { danger: true })) { await quiet(call('folders.remove', f.id)); await reload(['folders', 'profiles']); } } }
  ]);
});
// سحب البروفايلات إلى مجلد
$('#nav-folders').addEventListener('dragover', (e) => { const b = e.target.closest('[data-folder], [data-nav="all"]'); if (b && dragIds) { e.preventDefault(); $$('.nav-item.drop').forEach((x) => x.classList.remove('drop')); b.classList.add('drop'); } });
$('#nav-folders').addEventListener('dragleave', (e) => { const b = e.target.closest('.nav-item'); if (b) b.classList.remove('drop'); });
$('#nav-folders').addEventListener('drop', async (e) => {
  const b = e.target.closest('[data-folder], [data-nav="all"]');
  $$('.nav-item.drop').forEach((x) => x.classList.remove('drop'));
  if (!b || !dragIds) return;
  e.preventDefault();
  await quiet(call('profiles.bulkUpdate', dragIds, { folderId: b.dataset.folder || null }));
  toast(t('movedN', { n: dragIds.length }), 'ok');
  dragIds = null;
  reload(['profiles']);
});
$('#btn-collapse').onclick = () => { document.body.classList.toggle('compact'); LS.set('compact', document.body.classList.contains('compact')); };
if (LS.get('compact', false)) document.body.classList.add('compact');

function go(page) {
  S.page = page; LS.set('page', page); S.sel.clear();
  render();
  $('#page').scrollTop = 0;
}

function render() {
  renderNav();
  const pages = { profiles: renderProfiles, proxies: renderProxies, extensions: renderExtensions, sync: renderSync, bot: renderBot, dashboard: renderDashboard, activity: renderActivity, settings: renderSettings };
  const key = PAGES.find((p) => p[0] === S.page) ? S.page : 'profiles';
  $('#page-title').textContent = t(PAGES.find((p) => p[0] === key)[2]);
  $('#page-sub').textContent = t('sub_' + key);
  $('#page-actions').innerHTML = '';
  pages[key]();
}

// ============ صفحة البروفايلات ============
const COLUMNS = [
  { id: 'name', key: 'colName', w: 200, sort: (p) => p.name.toLowerCase() },
  { id: 'state', key: 'colState', w: 105, sort: (p) => p.state },
  { id: 'status', key: 'colStatus', w: 100, sort: (p) => statusOf(p.statusId).name },
  { id: 'proxy', key: 'colProxy', w: 155, sort: (p) => proxyLabel(p) },
  { id: 'os', key: 'colOs', w: 85, sort: (p) => p.fingerprint.os },
  { id: 'folder', key: 'colFolder', w: 110, sort: (p) => folderName(p.folderId) },
  { id: 'tags', key: 'colTags', w: 130, sort: (p) => p.tags.join(',') },
  { id: 'lastOpened', key: 'colLast', w: 100, sort: (p) => p.lastOpened || 0 },
  { id: 'traffic', key: 'colTraffic', w: 90, sort: (p) => p.trafficBytes || 0 },
  { id: 'runtime', key: 'colRuntime', w: 90, sort: (p) => p.runSeconds || 0 },
  { id: 'tz', key: 'colTz', w: 140, sort: (p) => p.fingerprint.timezone },
  { id: 'notes', key: 'colNotes', w: 180, sort: (p) => p.notes },
  { id: 'created', key: 'colCreated', w: 120, sort: (p) => p.createdAt }
];
let visibleCols = LS.get('cols', ['name', 'state', 'status', 'proxy', 'os', 'folder', 'tags', 'lastOpened']);
let colW = LS.get('colw', {});
let dragIds = null;

function filteredProfiles() {
  const f = S.filter;
  const q = f.q.trim().toLowerCase();
  const recentCut = Date.now() - 7 * 864e5;
  let list = S.profiles.filter((p) => {
    if (f.nav === 'trash') { if (!p.deletedAt) return false; }
    else if (p.deletedAt) return false;
    if (f.nav === 'fav' && !p.favorite) return false;
    if (f.nav === 'recent' && !(p.lastOpened > recentCut)) return false;
    if (f.nav === 'running' && p.state !== 'running' && p.state !== 'launching') return false;
    if (f.nav.startsWith('folder:') && p.folderId !== f.nav.slice(7)) return false;
    if (f.statusId && p.statusId !== f.statusId) return false;
    if (f.tag && !p.tags.includes(f.tag)) return false;
    if (f.os && p.fingerprint.os !== f.os) return false;
    if (f.proxy === 'none' && (p.proxyId || (p.proxy && p.proxy.server))) return false;
    if (f.proxy === 'any' && !(p.proxyId || (p.proxy && p.proxy.server))) return false;
    if (f.proxy && !['none', 'any'].includes(f.proxy) && p.proxyId !== f.proxy) return false;
    if (q) {
      const ip = p.lastGeo ? p.lastGeo.ip || '' : '';
      const hay = [p.name, p.notes, p.tags.join(' '), proxyLabel(p), ip, p.id, folderName(p.folderId)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const col = COLUMNS.find((c) => c.id === S.sort.key);
  if (col) list.sort((a, b) => { const x = col.sort(a), y = col.sort(b); return (x > y ? 1 : x < y ? -1 : 0) * S.sort.dir; });
  else list.sort((a, b) => (a.order - b.order) || (b.createdAt - a.createdAt));
  if (f.nav === 'recent') list.sort((a, b) => b.lastOpened - a.lastOpened);
  return list;
}

function renderProfiles() {
  $('#page-actions').innerHTML = `<button class="btn" id="pa-import">${ic('upload')} ${t('import')}</button>`;
  $('#pa-import').onclick = importProfiles;
  const tags = [...new Set(S.profiles.flatMap((p) => p.tags))].sort();
  const saved = LS.get('savedFilters', []);
  const inTrash = S.filter.nav === 'trash';
  $('#page').innerHTML = `
    <div class="toolbar">
      <div class="search-box"><span class="muted">${ic('search')}</span><input id="pf-q" type="search" placeholder="${esc(t('searchProfiles'))}" value="${esc(S.filter.q)}"></div>
      <select id="pf-status"><option value="">${t('allStatuses')}</option>${S.statuses.map((s) => opt(s.id, s.name, S.filter.statusId)).join('')}</select>
      <select id="pf-tag"><option value="">${t('allTags')}</option>${tags.map((x) => opt(x, x, S.filter.tag)).join('')}</select>
      <select id="pf-os"><option value="">${t('allOs')}</option>${Object.entries(OS_LABEL).map(([k, v]) => opt(k, v, S.filter.os)).join('')}</select>
      <select id="pf-proxy"><option value="">${t('anyProxyFilter')}</option>${opt('any', t('withProxy'), S.filter.proxy)}${opt('none', t('noProxy'), S.filter.proxy)}${S.proxies.map((x) => opt(x.id, x.name, S.filter.proxy)).join('')}</select>
      <select id="pf-saved"><option value="">${t('savedFilters')}…</option>${saved.map((s, i) => opt(i, s.name, '')).join('')}<option value="__save">＋ ${t('saveFilter')}</option>${saved.length ? `<option value="__del">✕ ${t('deleteFilters')}</option>` : ''}</select>
      <span class="spacer"></span>
      <button class="btn sm" id="pf-cols">${ic('columns-3')} ${t('columns')}</button>
    </div>
    <div id="bulk"></div>
    <div class="table-wrap"><table class="tbl" id="ptable"></table></div>
    <div id="pager"></div>`;
  $('#pf-q').oninput = debounce((e) => { S.filter.q = e.target.value; S.pageNum = 0; renderTable(); }, 150);
  for (const [id, k] of [['pf-status', 'statusId'], ['pf-tag', 'tag'], ['pf-os', 'os'], ['pf-proxy', 'proxy']]) $('#' + id).onchange = (e) => { S.filter[k] = e.target.value; S.pageNum = 0; renderTable(); };
  $('#pf-saved').onchange = async (e) => {
    const v = e.target.value; e.target.value = '';
    if (v === '__save') { const n = await promptBox(t('saveFilter'), { placeholder: t('filterName') }); if (n) { saved.push({ name: n, filter: { ...S.filter } }); LS.set('savedFilters', saved); renderProfiles(); } }
    else if (v === '__del') { LS.set('savedFilters', []); renderProfiles(); }
    else if (v !== '') { S.filter = { ...S.filter, ...saved[+v].filter }; renderProfiles(); renderNav(); }
  };
  $('#pf-cols').onclick = (e) => {
    const r = e.target.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, COLUMNS.filter((c) => c.id !== 'name').map((c) => ({ icon: visibleCols.includes(c.id) ? ic('square-check') : ic('square'), label: t(c.key), run: () => { visibleCols = visibleCols.includes(c.id) ? visibleCols.filter((x) => x !== c.id) : [...visibleCols, c.id]; LS.set('cols', visibleCols); renderTable(); } })));
  };
  if (inTrash) $('#page').insertAdjacentHTML('afterbegin', `<div class="hint" style="margin-bottom:10px">${t('trashHint', { n: S.settings.trashRetentionDays })}</div>`);
  renderTable();
}

function renderTable() {
  const list = filteredProfiles();
  const pages = Math.max(1, Math.ceil(list.length / S.pageSize));
  S.pageNum = Math.min(S.pageNum, pages - 1);
  const rows = list.slice(S.pageNum * S.pageSize, (S.pageNum + 1) * S.pageSize);
  for (const id of [...S.sel]) if (!list.find((p) => p.id === id)) S.sel.delete(id);
  const cols = COLUMNS.filter((c) => c.id === 'name' || visibleCols.includes(c.id));
  const arrow = (c) => (S.sort.key === c.id ? (S.sort.dir > 0 ? ic('chevron-up') : ic('chevron-down')) : '');
  const allSel = rows.length && rows.every((p) => S.sel.has(p.id));
  const tbl = $('#ptable');
  if (!tbl) return;
  if (!list.length) {
    tbl.innerHTML = '';
    $('#pager').innerHTML = `<div class="empty"><h3>${t(S.filter.nav === 'trash' ? 'trashEmpty' : 'noProfiles')}</h3><p>${t(S.filter.nav === 'trash' ? '' : 'noProfilesHint')}</p>${S.filter.nav === 'trash' ? '' : `<button class="btn primary" id="em-new">${ic('plus', 15)} ${t('newProfile')}</button>`}</div>`;
    const b = $('#em-new'); if (b) b.onclick = () => openEditor();
    renderBulk();
    return;
  }
  tbl.innerHTML = `
    <colgroup><col class="w-chk"><col class="w-fav">${cols.map((c) => `<col style="width:${colW[c.id] || c.w}px">`).join('')}<col class="w-act"></colgroup>
    <thead><tr><th><input type="checkbox" id="chk-all" ${allSel ? 'checked' : ''}></th><th></th>${cols.map((c) => `<th class="sortable" data-sort="${c.id}" style="position:sticky">${t(c.key)}${arrow(c)}<span class="rz" data-rz="${c.id}"></span></th>`).join('')}<th style="text-align:end"><button class="btn xs" data-sort="manual" title="${esc(t('manualOrder'))}">${ic('arrow-up-down')}</button></th></tr></thead>
    <tbody>${rows.map((p) => rowHTML(p, cols)).join('')}</tbody>`;
  $('#pager').innerHTML = pages > 1 ? `<div class="pager"><span>${t('pageOf', { a: S.pageNum + 1, b: pages, n: list.length })}</span><button class="btn xs" data-pg="-1" ${S.pageNum ? '' : 'disabled'}>‹</button><button class="btn xs" data-pg="1" ${S.pageNum < pages - 1 ? '' : 'disabled'}>›</button></div>` : `<div class="pager">${t('nProfiles', { n: list.length })}</div>`;
  renderBulk();
}

function cell(p, c) {
  const fp = p.fingerprint;
  switch (c) {
    case 'name': return `<div class="namecell"><span class="cd" style="background:${esc(p.color)}"></span><span class="nm" title="${esc(p.notes)}">${esc(p.name)}</span>${p.locked ? '<span title="locked">' + ic('lock') + '</span>' : ''}${p.lastError ? `<span class="err-t" title="${esc(errText(p.lastError.message))}">${ic('triangle-alert')}</span>` : ''}</div>`;
    case 'state': {
      const st = p.state === 'stopped' && p.lastError && p.lastError.message === 'ERR_BROWSER_CRASHED' ? 'crashed' : p.state;
      return `<span class="state ${st}">${st === 'running' ? '<span class="dot live"></span>' : ''}${t('st_' + st)}</span>`;
    }
    case 'status': { const s = statusOf(p.statusId); return `<span class="badge sbadge" style="background:${esc(s.color)}22;color:${esc(s.color)}">${esc(s.name)}</span>`; }
    case 'proxy': { const l = proxyLabel(p); const x = p.proxyId && S.proxies.find((y) => y.id === p.proxyId); const h = x && x.lastCheck ? (x.lastCheck.ok ? 'ok-t' : 'err-t') : ''; return l ? `<span class="ltr ${h}">${esc(l)}</span>` : `<span class="muted">${t('direct')}</span>`; }
    case 'os': return `<span class="oscell">${ic(OS_ICON[fp.os] || 'monitor', 15)}${OS_LABEL[fp.os]}${fp.browser === 'safari' ? '<span class="br-safari">Safari</span>' : ''}</span>`;
    case 'folder': return esc(folderName(p.folderId)) || '<span class="muted">—</span>';
    case 'tags': return p.tags.map((x) => `<span class="tag">${esc(x)}</span>`).join(' ');
    case 'lastOpened': return `<span class="muted">${timeAgo(p.lastOpened)}</span>`;
    case 'traffic': return fmtBytes(p.trafficBytes);
    case 'runtime': return fmtDur(p.runSeconds);
    case 'tz': return `<span class="ltr">${fp.timezoneMode === 'auto' ? t('auto') : esc(fp.timezone)}</span>`;
    case 'notes': return `<span class="muted">${esc(p.notes)}</span>`;
    case 'created': return `<span class="muted">${fmtDate(p.createdAt)}</span>`;
  }
  return '';
}

function rowHTML(p, cols) {
  const trash = !!p.deletedAt;
  const busy = p.state === 'launching';
  const runBtn = trash ? `<button class="btn xs" data-act="restore">${ic('rotate-ccw')} ${t('restore')}</button>`
    : p.state === 'running' ? `<button class="btn xs stop" data-act="stop">${ic('square', 13)}<span>${t('stop')}</span></button>`
      : `<button class="btn xs run" data-act="launch" ${busy ? 'disabled' : ''}>${busy ? `<span class="spin"></span><span>${t('st_launching')}</span>` : `${ic('play', 13)}<span>${t('start')}</span>`}</button>`;
  return `<tr data-id="${p.id}" class="${S.sel.has(p.id) ? 'sel' : ''}" draggable="${!trash}">
    <td><input type="checkbox" data-chk ${S.sel.has(p.id) ? 'checked' : ''}></td>
    <td><button class="fav ${p.favorite ? 'on' : ''}" data-act="fav">${ic('star')}</button></td>
    ${cols.map((c) => `<td>${cell(p, c.id)}</td>`).join('')}
    <td><div class="acts">${runBtn}${trash ? '' : `<button class="icon-btn" data-act="edit" title="${esc(t('edit'))}">${ic('pencil')}</button>`}<button class="icon-btn" data-act="menu">${ic('ellipsis')}</button></div></td>
  </tr>`;
}

function renderBulk() {
  const n = S.sel.size;
  const el = $('#bulk');
  if (!el) return;
  if (!n) { el.innerHTML = ''; return; }
  const trash = S.filter.nav === 'trash';
  el.innerHTML = `<div class="bulkbar"><b>${t('nSelected', { n })}</b><span class="spacer"></span>${trash
    ? `<button class="btn sm" data-b="restore">${ic('rotate-ccw')} ${t('restore')}</button><button class="btn sm danger" data-b="purge">${ic('trash-2', 14)} ${t('deleteForever')}</button>`
    : `<button class="btn sm run" data-b="start">${ic('play')} ${t('start')}</button><button class="btn sm" data-b="stop">${ic('square')} ${t('stop')}</button>
       <button class="btn sm" data-b="clone">${ic('copy', 14)} ${t('clone')}</button><button class="btn sm" data-b="move">${ic('folder')} ${t('move')}</button>
       <button class="btn sm" data-b="status">${ic('circle-dot')} ${t('setStatus')}</button><button class="btn sm" data-b="tag"># ${t('addTag')}</button>
       <button class="btn sm" data-b="proxy">${ic('globe')} ${t('assignProxy')}</button><button class="btn sm" data-b="ext">${ic('puzzle')} ${t('extensions')}</button>
       <button class="btn sm" data-b="edit">${ic('pencil')} ${t('bulkEdit')}</button><button class="btn sm" data-b="export">${ic('download')} ${t('export')}</button>
       <button class="btn sm danger" data-b="trash">${ic('trash-2')}</button>`}
    <button class="btn sm" data-b="clear">${ic('x')}</button></div>`;
}

async function bulk(action) {
  const ids = [...S.sel];
  const done = (msg) => { toast(msg || t('doneN', { n: ids.length }), 'ok'); reload(['profiles']); };
  switch (action) {
    case 'clear': S.sel.clear(); renderTable(); return;
    case 'start': {
      toast(t('startingN', { n: ids.length }));
      const r = await quiet(call('profiles.launchMany', ids));
      if (r) { const bad = r.filter((x) => !x.ok); if (bad.length) toast(t('failedN', { n: bad.length }) + ': ' + errText(bad[0].error), 'err'); else toast(t('doneN', { n: ids.length }), 'ok'); }
      return reload(['profiles']);
    }
    case 'stop': await quiet(call('profiles.stopMany', ids)); return done();
    case 'clone': await quiet(call('profiles.bulkClone', ids)); return done(t('clonedN', { n: ids.length }));
    case 'trash': if (await confirmBox(t('confirmTrash', { n: ids.length }), { danger: true })) { await quiet(call('profiles.remove', ids)); S.sel.clear(); done(); } return;
    case 'restore': await quiet(call('profiles.restore', ids)); S.sel.clear(); return done();
    case 'purge': if (await confirmBox(t('confirmPurge', { n: ids.length }), { danger: true, ok: t('deleteForever') })) { await quiet(call('profiles.purge', ids)); S.sel.clear(); done(); } return;
    case 'move': { const v = await selectBox(t('move'), [['', t('noFolder')], ...S.folders.map((f) => [f.id, f.name])]); if (v !== undefined) { await quiet(call('profiles.bulkUpdate', ids, { folderId: v || null })); done(); } return; }
    case 'status': { const v = await selectBox(t('setStatus'), S.statuses.map((s) => [s.id, s.name])); if (v !== undefined) { await quiet(call('profiles.bulkUpdate', ids, { statusId: v })); done(); } return; }
    case 'tag': {
      const v = await promptBox(t('addTag'), { placeholder: 'tag' });
      if (v && v.trim()) { for (const id of ids) { const p = P(id); await quiet(call('profiles.update', id, { tags: [...new Set([...p.tags, v.trim()])] })); } done(); }
      return;
    }
    case 'proxy': { const v = await selectBox(t('assignProxy'), [['', t('noProxy')], ...S.proxies.map((x) => [x.id, x.name + (x.lastCheck ? (x.lastCheck.ok ? ' ✓' : ' ✕') : '')])]); if (v !== undefined) { await quiet(call('profiles.bulkUpdate', ids, { proxyId: v || null, proxy: null })); done(); } return; }
    case 'ext': return openAssignExtensions(ids);
    case 'edit': return openBulkEdit(ids);
    case 'export': return exportProfiles(ids);
  }
}

async function openBulkEdit(ids) {
  const m = openModal({
    title: t('bulkEditN', { n: ids.length }),
    body: `<p class="muted small">${t('bulkEditHint')}</p>
      <div class="grid2">
        <label class="field"><span>${t('startUrl')}</span><input id="be-url" placeholder="${esc(t('unchanged'))}"></label>
        <label class="field"><span>${t('notes')}</span><input id="be-notes" placeholder="${esc(t('unchanged'))}"></label>
        <label class="field"><span>${t('tzMode')}</span><select id="be-tz"><option value="">${t('unchanged')}</option>${opt('auto', t('auto'))}${opt('manual', t('manual'))}</select></label>
        <label class="field"><span>${t('langMode')}</span><select id="be-lang"><option value="">${t('unchanged')}</option>${opt('auto', t('auto'))}${opt('manual', t('manual'))}</select></label>
        <label class="field"><span>WebRTC</span><select id="be-rtc"><option value="">${t('unchanged')}</option>${['proxy', 'disabled', 'real'].map((v) => opt(v, t('rtc_' + v))).join('')}</select></label>
        <label class="field"><span>${t('geolocation')}</span><select id="be-geo"><option value="">${t('unchanged')}</option>${['prompt', 'allow', 'block'].map((v) => opt(v, t('geo_' + v))).join('')}</select></label>
        <label class="field"><span>${t('blockImages')}</span><select id="be-img"><option value="">${t('unchanged')}</option>${opt('1', t('yes'))}${opt('0', t('no'))}</select></label>
        <label class="field"><span>${t('engine')}</span><select id="be-eng"><option value="">${t('unchanged')}</option>${opt('auto', t('auto'))}${S.engines.map((e) => opt(e.id, `${e.name} ${e.version || ''}`)).join('')}</select></label>
      </div>`,
    foot: `<button class="btn" data-x2>${t('cancel')}</button><button class="btn primary" id="be-ok">${t('apply')}</button>`
  });
  m.querySelector('[data-x2]').onclick = () => m._close();
  m.querySelector('#be-ok').onclick = async () => {
    const patch = {}, fp = {};
    const v = (id) => m.querySelector(id).value;
    if (v('#be-url')) patch.startUrl = v('#be-url');
    if (v('#be-notes')) patch.notes = v('#be-notes');
    if (v('#be-img')) patch.blockImages = v('#be-img') === '1';
    if (v('#be-eng')) patch.engine = v('#be-eng');
    if (v('#be-tz')) fp.timezoneMode = v('#be-tz');
    if (v('#be-lang')) fp.languageMode = v('#be-lang');
    if (v('#be-rtc')) fp.webrtc = v('#be-rtc');
    if (v('#be-geo')) fp.geolocation = { mode: v('#be-geo') };
    if (Object.keys(fp).length) patch.fingerprint = fp;
    const r = await quiet(call('profiles.bulkUpdate', ids, patch));
    if (r) { m._close(); toast(t('doneN', { n: r.done.length }) + (r.failed.length ? ` · ${t('failedN', { n: r.failed.length })}` : ''), r.failed.length ? 'err' : 'ok'); reload(['profiles']); }
  };
}

async function exportProfiles(ids) {
  const pass = await promptBox(t('exportProfiles'), { type: 'password', label: t('exportPassHint'), placeholder: t('passphraseOptional') });
  if (pass === null) return;
  const r = await quiet(call('profiles.export', ids, pass || null, true));
  if (r) toast(t('exportedTo', { f: r.file.split(/[\\/]/).pop(), s: fmtBytes(r.size) }), 'ok');
}
async function importProfiles() {
  const pass = await promptBox(t('importProfiles'), { type: 'password', label: t('importPassHint'), placeholder: t('passphraseOptional') });
  if (pass === null) return;
  const r = await quiet(call('profiles.import', pass));
  if (r) { toast(t('importedN', { n: r.length }), 'ok'); reload(['profiles', 'proxies']); }
}

// أحداث الجدول
$('#page').addEventListener('click', async (e) => {
  if (S.page !== 'profiles') return;
  const pg = e.target.closest('[data-pg]');
  if (pg) { S.pageNum += +pg.dataset.pg; return renderTable(); }
  const bb = e.target.closest('[data-b]');
  if (bb) return bulk(bb.dataset.b);
  const sh = e.target.closest('[data-sort]');
  if (sh && !e.target.closest('.rz')) {
    const k = sh.dataset.sort;
    S.sort = k === 'manual' ? { key: 'manual', dir: 1 } : { key: k, dir: S.sort.key === k ? -S.sort.dir : 1 };
    LS.set('sort', S.sort);
    return renderTable();
  }
  if (e.target.id === 'chk-all') {
    const list = filteredProfiles().slice(S.pageNum * S.pageSize, (S.pageNum + 1) * S.pageSize);
    list.forEach((p) => (e.target.checked ? S.sel.add(p.id) : S.sel.delete(p.id)));
    return renderTable();
  }
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  const p = P(tr.dataset.id);
  if (e.target.matches('[data-chk]')) {
    if (e.shiftKey && S.lastChk) {
      const ids = filteredProfiles().map((x) => x.id);
      const [a, b] = [ids.indexOf(S.lastChk), ids.indexOf(p.id)].sort((x, y) => x - y);
      ids.slice(a, b + 1).forEach((id) => S.sel.add(id));
    } else e.target.checked ? S.sel.add(p.id) : S.sel.delete(p.id);
    S.lastChk = p.id;
    return renderTable();
  }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const a = act.dataset.act;
  if (a === 'menu') { const r = act.getBoundingClientRect(); return profileMenu(p, r.left, r.bottom + 4); }
  return profileAction(p, a);
});
$('#page').addEventListener('dblclick', (e) => { if (S.page !== 'profiles') return; const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('button, input')) { const p = P(tr.dataset.id); if (!p.deletedAt) openEditor(p); } });
$('#page').addEventListener('contextmenu', (e) => { if (S.page !== 'profiles') return; const tr = e.target.closest('tr[data-id]'); if (!tr) return; e.preventDefault(); profileMenu(P(tr.dataset.id), e.clientX, e.clientY); });
// تغيير عرض الأعمدة
$('#page').addEventListener('mousedown', (e) => {
  const rz = e.target.closest('[data-rz]');
  if (!rz) return;
  e.preventDefault();
  const th = rz.parentElement, id = rz.dataset.rz;
  const col = $$('#ptable col')[[...th.parentElement.children].indexOf(th)];
  const startX = e.clientX, startW = th.getBoundingClientRect().width, rtl = document.dir === 'rtl';
  const mv = (ev) => { const w = Math.max(60, startW + (ev.clientX - startX) * (rtl ? -1 : 1)); col.style.width = w + 'px'; colW[id] = Math.round(w); };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); LS.set('colw', colW); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
});
// السحب والإفلات لإعادة الترتيب
$('#page').addEventListener('dragstart', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  dragIds = S.sel.has(tr.dataset.id) ? [...S.sel] : [tr.dataset.id];
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragIds.join(','));
  setTimeout(() => dragIds.forEach((id) => { const r = $(`tr[data-id="${id}"]`); if (r) r.classList.add('dragging'); }), 0);
});
$('#page').addEventListener('dragend', () => { $$('tr.dragging, tr.drop-before').forEach((r) => r.classList.remove('dragging', 'drop-before')); setTimeout(() => (dragIds = null), 50); });
$('#page').addEventListener('dragover', (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr || !dragIds || S.sort.key !== 'manual') return;
  e.preventDefault();
  $$('tr.drop-before').forEach((r) => r.classList.remove('drop-before'));
  tr.classList.add('drop-before');
});
$('#page').addEventListener('drop', async (e) => {
  const tr = e.target.closest('tr[data-id]');
  if (!tr || !dragIds || S.sort.key !== 'manual') return;
  e.preventDefault();
  const all = S.profiles.filter((p) => !p.deletedAt).sort((a, b) => (a.order - b.order) || (b.createdAt - a.createdAt)).map((p) => p.id).filter((id) => !dragIds.includes(id));
  all.splice(all.indexOf(tr.dataset.id), 0, ...dragIds);
  all.forEach((id, i) => { const p = P(id); if (p) p.order = i; });
  dragIds = null;
  renderTable();
  await quiet(call('profiles.reorder', all));
});

async function profileAction(p, a) {
  if (a === 'launch') {
    p.state = 'launching'; renderTable();
    await quiet(call('profiles.launch', p.id));
    return reload(['profiles', 'proxies']);
  }
  if (a === 'stop') { await quiet(call('profiles.stop', p.id)); return reload(['profiles']); }
  if (a === 'edit') return openEditor(p);
  if (a === 'fav') { p.favorite = !p.favorite; renderTable(); renderNav(); return quiet(call('profiles.update', p.id, { favorite: p.favorite })); }
  if (a === 'restore') { await quiet(call('profiles.restore', [p.id])); return reload(['profiles']); }
}

function profileMenu(p, x, y) {
  if (p.deletedAt) return showMenu(x, y, [
    { icon: ic('rotate-ccw'), label: t('restore'), run: () => profileAction(p, 'restore') },
    { icon: ic('x'), label: t('deleteForever'), danger: true, run: async () => { if (await confirmBox(t('confirmPurge', { n: 1 }), { danger: true })) { await quiet(call('profiles.purge', [p.id])); reload(['profiles']); } } }
  ]);
  const running = p.state === 'running';
  showMenu(x, y, [
    running ? { icon: ic('square'), label: t('stop'), run: () => profileAction(p, 'stop') } : { icon: ic('play'), label: t('start'), run: () => profileAction(p, 'launch') },
    { icon: ic('eye-off'), label: t('startHeadless'), disabled: running, run: async () => { await quiet(call('profiles.launch', p.id, { headless: true })); reload(['profiles']); } },
    { icon: ic('cloud'), label: t('runInCloud'), run: () => toast(t('cloudBlocked'), 'err') },
    '-',
    { icon: ic('pencil'), label: t('edit'), run: () => openEditor(p) },
    { icon: 'Aa', label: t('rename'), run: async () => { const n = await promptBox(t('rename'), { value: p.name }); if (n && n.trim()) { await quiet(call('profiles.update', p.id, { name: n.trim() })); reload(['profiles']); } } },
    { icon: ic('copy'), label: t('clone'), run: async () => { await quiet(call('profiles.clone', p.id)); toast(t('clonedN', { n: 1 }), 'ok'); reload(['profiles']); } },
    { icon: ic('star'), label: p.favorite ? t('unfavorite') : t('favorite'), run: () => profileAction(p, 'fav') },
    { icon: p.locked ? ic('lock-open') : ic('lock'), label: p.locked ? t('unlock') : t('lock'), run: async () => { await quiet(call('profiles.update', p.id, { locked: !p.locked })); reload(['profiles']); } },
    { icon: ic('folder'), label: t('move'), run: () => { S.sel = new Set([p.id]); bulk('move'); } },
    { icon: ic('circle-dot'), label: t('setStatus'), run: () => { S.sel = new Set([p.id]); bulk('status'); } },
    { icon: ic('globe'), label: t('assignProxy'), run: () => { S.sel = new Set([p.id]); bulk('proxy'); } },
    '-',
    { icon: ic('cookie'), label: t('exportCookies'), disabled: !running, run: async () => { const n = await quiet(call('profiles.exportCookies', p.id)); if (n != null) toast(t('cookiesExported', { n }), 'ok'); } },
    { icon: ic('cookie'), label: t('importCookies'), disabled: !running, run: () => openCookieImport(p) },
    { icon: ic('download'), label: t('exportProfile'), run: () => exportProfiles([p.id]) },
    { icon: ic('camera'), label: t('snapshots'), run: () => openEditor(p, 'snapshots') },
    { icon: ic('history'), label: t('activity'), run: () => openEditor(p, 'activity') },
    { icon: ic('settings'), label: t('automation'), run: () => openAutomation(p) },
    { icon: ic('share-2'), label: t('share'), run: () => toast(t('shareBlocked'), 'err') },
    { icon: '#', label: t('copyId'), run: () => { navigator.clipboard.writeText(p.id); toast(t('copied'), 'ok'); } },
    '-',
    { icon: ic('trash-2'), label: t('moveToTrash'), danger: true, disabled: p.locked, run: async () => { await quiet(call('profiles.remove', [p.id])); toast(t('movedToTrash'), 'ok'); reload(['profiles']); } }
  ]);
}

function openCookieImport(p) {
  const m = openModal({
    title: t('importCookies') + ' — ' + esc(p.name),
    body: `<p class="muted small">${t('cookieFormats')}</p><textarea id="ck" rows="10" class="mono" placeholder='[{"name":"sid","value":"…","domain":".example.com","path":"/"}]'></textarea>`,
    foot: `<button class="btn" id="ck-file">${ic('file-text')} ${t('fromFile')}</button><span class="spacer"></span><button class="btn primary" id="ck-ok">${t('import')}</button>`
  });
  m.querySelector('#ck-file').onclick = async () => { const n = await quiet(call('profiles.importCookiesFile', p.id)); if (n != null) { toast(t('cookiesImported', { n }), 'ok'); m._close(); } };
  m.querySelector('#ck-ok').onclick = async () => { const n = await quiet(call('profiles.importCookiesText', p.id, m.querySelector('#ck').value)); if (n != null) { toast(t('cookiesImported', { n }), 'ok'); m._close(); } };
}

async function openAutomation(p) {
  const info = p.state === 'running' ? await quiet(call('profiles.info', p.id)) : null;
  const s = S.settings;
  const snippet = `const { chromium } = require('playwright');\nconst r = await fetch('http://127.0.0.1:${s.apiPort}/api/v1/profiles/${p.id}/start', {\n  method: 'POST', headers: { Authorization: 'Bearer <TOKEN>' }\n}).then((x) => x.json());\nconst browser = await chromium.connectOverCDP(r.wsUrl);\nconst page = browser.contexts()[0].pages()[0];`;
  const m = openModal({
    title: t('automation') + ' — ' + esc(p.name),
    body: `${s.apiEnabled ? '' : `<div class="hint warn" style="margin-bottom:12px">${t('apiDisabledHint')}</div>`}
      <label class="field"><span>${t('profileId')}</span><input readonly class="mono" value="${p.id}"></label>
      <label class="field"><span>WebSocket (CDP) ${info ? '' : '— ' + t('startFirst')}</span><input readonly class="mono" value="${esc(info && info.wsUrl || '')}"></label>
      <label class="field"><span>Playwright (Node.js)</span><textarea readonly rows="7" class="mono">${esc(snippet)}</textarea></label>`,
    foot: `<button class="btn" id="au-api">${ic('settings')} ${t('apiSettings')}</button><span class="spacer"></span>${info ? `<button class="btn primary" id="au-copy">${t('copyWs')}</button>` : ''}`
  });
  m.querySelector('#au-api').onclick = () => { m._close(); S.settingsTab = 'api'; go('settings'); };
  const c = m.querySelector('#au-copy'); if (c) c.onclick = () => { navigator.clipboard.writeText(info.wsUrl); toast(t('copied'), 'ok'); };
}

// ============ محرر البروفايل ============
const EDITOR_TABS = [['overview', ic('info'), 'tabOverview'], ['proxy', ic('globe'), 'tabProxy'], ['fingerprint', ic('fingerprint'), 'tabFingerprint'], ['geo', ic('map-pin'), 'tabGeo'], ['extensions', ic('puzzle'), 'tabExtensions'], ['bookmarks', ic('bookmark'), 'tabBookmarks'], ['snapshots', ic('camera'), 'tabSnapshots'], ['activity', ic('history'), 'tabActivity']];

function openEditor(p = null, tab = 'overview') {
  const isNew = !p;
  const d = S.defaults || {};
  const draft = isNew
    ? { name: '', os: d.os || 'windows', color: COLORS[S.profiles.length % COLORS.length], tags: [], notes: '', startUrl: d.startUrl || '', folderId: S.filter.nav.startsWith('folder:') ? S.filter.nav.slice(7) : null, statusId: 'new', proxyId: d.proxyId || null, proxy: null, bookmarks: [], extensionIds: [], blockImages: !!d.blockImages, restoreSession: d.restoreSession !== false, headless: false, engine: d.engine || 'auto', templateId: '',
      fingerprint: { timezoneMode: d.timezoneMode || 'manual', languageMode: d.languageMode || 'manual', webrtc: d.webrtc || 'proxy', geolocation: { mode: d.geolocationMode || 'prompt', source: 'auto' } } }
    : JSON.parse(JSON.stringify(p));
  if (!isNew) draft.os = p.fingerprint.os;
  draft._proxyMode = draft.proxyId ? 'saved' : draft.proxy && draft.proxy.server ? 'custom' : 'none';
  const tabs = isNew ? EDITOR_TABS.filter(([id]) => !['snapshots', 'activity'].includes(id)) : EDITOR_TABS;
  const ov = openModal({
    title: isNew ? t('newProfile') : esc(p.name),
    wide: true,
    body: `<div class="editor"><div class="vtabs">${tabs.map(([id, ico, k]) => `<button class="vtab" data-tab="${id}"><span>${ico}</span>${t(k)}</button>`).join('')}</div><div class="vbody" id="ed-body"></div></div>`,
    foot: `${isNew ? '' : '<span id="ed-score"></span>'}<span class="spacer"></span><button class="btn" id="ed-cancel">${t('cancel')}</button><button class="btn primary" id="ed-save">${isNew ? t('create') : t('save')}</button>`
  });
  ov.querySelector('.modal-body').style.padding = '0';
  ov.querySelector('.modal-body').style.display = 'flex';
  const body = ov.querySelector('#ed-body');
  let cur = tab;
  const show = (id) => {
    collect();
    cur = id;
    ov.querySelectorAll('.vtab').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
    EDITOR_RENDER[id](body, draft, p);
  };
  // جمع قيم الحقول الحالية في المسودة
  function collect() {
    const v = (sel) => { const el = body.querySelector(sel); return el ? el.value : undefined; };
    const c = (sel) => { const el = body.querySelector(sel); return el ? el.checked : undefined; };
    const set = (obj, k, val) => { if (val !== undefined) obj[k] = val; };
    set(draft, 'name', v('#e-name'));
    set(draft, 'startUrl', v('#e-url'));
    set(draft, 'notes', v('#e-notes'));
    if (v('#e-tags') !== undefined) draft.tags = v('#e-tags').split(',').map((x) => x.trim()).filter(Boolean);
    if (v('#e-folder') !== undefined) draft.folderId = v('#e-folder') || null;
    set(draft, 'statusId', v('#e-status'));
    set(draft, 'engine', v('#e-engine'));
    set(draft, 'templateId', v('#e-template'));
    set(draft, 'blockImages', c('#e-img'));
    set(draft, 'restoreSession', c('#e-restore'));
    set(draft, 'headless', c('#e-headless'));
    if (body.querySelector('#e-os')) draft.os = v('#e-os');
    // proxy
    if (body.querySelector('#px-mode')) {
      draft._proxyMode = body.querySelector('#px-mode .on').dataset.v;
      if (draft._proxyMode === 'saved') { draft.proxyId = v('#px-saved') || null; draft.proxy = null; }
      else if (draft._proxyMode === 'custom') {
        draft.proxyId = null;
        const host = v('#px-host').trim();
        draft.proxy = host ? { server: `${v('#px-type')}://${host}:${v('#px-port').trim() || '80'}`, username: v('#px-user').trim(), password: v('#px-pass') } : null;
      } else { draft.proxyId = null; draft.proxy = null; }
      draft.fingerprint.timezoneMode = c('#px-autotz') ? 'auto' : 'manual';
      draft.fingerprint.languageMode = c('#px-autolang') ? 'auto' : 'manual';
    }
    // fingerprint
    const fp = draft.fingerprint;
    if (body.querySelector('#f-ua-mode')) {
      fp.userAgent = v('#f-ua-mode') === 'custom' ? v('#f-ua').trim() : '';
      fp.screen = { ...(fp.screen || {}), width: +v('#f-sw') || fp.screen.width, height: +v('#f-sh') || fp.screen.height, dpr: +v('#f-dpr') || 1 };
      fp.hardwareConcurrency = +v('#f-cpu'); fp.deviceMemory = +v('#f-mem');
      fp.webgl = { vendor: v('#f-glv'), renderer: v('#f-glr') };
      for (const k of ['canvasMode', 'audioMode', 'webglMode', 'webrtc', 'localFonts', 'mediaDevicesMode']) fp[k] = v('#f-' + k);
      fp.timezoneMode = v('#f-tzmode'); if (fp.timezoneMode === 'manual') fp.timezone = v('#f-tz').trim();
      fp.languageMode = v('#f-langmode'); if (fp.languageMode === 'manual') fp.languages = v('#f-langs').split(',').map((x) => x.trim()).filter(Boolean);
      fp.touchPoints = +v('#f-touch') || 0;
      fp.mediaDevices = { audioInputs: +v('#f-mic') || 0, videoInputs: +v('#f-cam') || 0, audioOutputs: +v('#f-spk') || 0 };
    }
    if (body.querySelector('#g-mode')) {
      fp.geolocation = { mode: v('#g-mode'), source: v('#g-source'), latitude: v('#g-lat') === '' ? null : +v('#g-lat'), longitude: v('#g-lon') === '' ? null : +v('#g-lon'), accuracy: +v('#g-acc') || 100 };
    }
    if (body.querySelector('#bm-text')) { draft.bookmarks = window.__bmParsed || draft.bookmarks; }
    if (body.querySelector('.ext-pick')) draft.extensionIds = $$('.ext-pick:checked', body).map((x) => x.value);
  }
  ov.querySelector('.vtabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  ov.querySelector('#ed-cancel').onclick = () => ov._close();
  ov.querySelector('#ed-save').onclick = async () => {
    collect();
    if (!draft.name.trim()) draft.name = t('defaultName', { n: S.profiles.length + 1 });
    const { _proxyMode, state, os, templateId, ...rest } = draft;
    try {
      if (isNew) {
        const input = { ...rest, os, templateId: templateId || undefined, fingerprint: undefined };
        // مع قالب: الحقول الفارغة لا تلغي إعدادات القالب
        if (templateId) for (const k of Object.keys(input)) { const v = input[k]; if (v === null || v === '' || (Array.isArray(v) && !v.length)) delete input[k]; }
        const created = await call('profiles.create', input);
        // إعدادات البصمة المختارة أثناء الإنشاء
        const fpPatch = pickFp(draft.fingerprint);
        await call('profiles.update', created.id, { fingerprint: fpPatch, extensionIds: draft.extensionIds, bookmarks: draft.bookmarks });
        toast(t('created'), 'ok');
      } else {
        const patch = { ...rest };
        for (const k of ['id', 'createdAt', 'lastOpened', 'launchCount', 'runSeconds', 'trafficBytes', 'lastGeo', 'deletedAt', 'order', 'updatedAt', 'lastError']) delete patch[k];
        if (draft.os !== p.fingerprint.os) { await call('profiles.update', p.id, patch); await call('profiles.regen', p.id, draft.os); }
        else await call('profiles.update', p.id, patch);
        toast(t('saved'), 'ok');
      }
      ov._close();
      reload(['profiles', 'proxies']);
    } catch (e) { /* toast shown */ }
  };
  show(tab);
  if (!isNew) refreshScore(p.id, ov);
  if (isNew) setTimeout(() => { const n = body.querySelector('#e-name'); if (n) n.focus(); }, 50);
}
const pickFp = (fp) => { const o = {}; for (const k of ['timezoneMode', 'languageMode', 'webrtc', 'geolocation', 'canvasMode', 'audioMode', 'webglMode', 'localFonts', 'mediaDevicesMode']) if (fp[k] !== undefined) o[k] = fp[k]; return o; };

async function refreshScore(id, ov) {
  const r = await quiet(call('profiles.consistency', id));
  const el = ov.querySelector('#ed-score');
  if (!r || !el) return;
  el.innerHTML = `<span class="score ${r.score >= 85 ? 'good' : r.score >= 60 ? 'mid' : 'bad'}" title="${esc(r.issues.map((i) => t('iss_' + i.code)).join('\n'))}">${t('consistency')}: ${r.score}/100</span>`;
}

const field = (label, inner, cls = '') => `<div class="field ${cls}"><span>${label}</span>${inner}</div>`;
const segHTML = (id, options, cur) => `<div class="seg" id="${id}">${options.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const bindSeg = (root, id, onChange) => root.querySelector('#' + id).addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; root.querySelectorAll('#' + id + ' button').forEach((x) => x.classList.toggle('on', x === b)); onChange && onChange(b.dataset.v); });

const EDITOR_RENDER = {
  overview(el, d, p) {
    const isNew = !p;
    el.innerHTML = `
      ${field(t('name'), `<input id="e-name" value="${esc(d.name)}" placeholder="${esc(t('namePh'))}">`)}
      <div class="grid2">
        ${field(t('os'), `<select id="e-os">${Object.entries(OS_LABEL).map(([k, v]) => opt(k, v, d.os || (p && p.fingerprint.os))).join('')}</select>`)}
        ${field(t('engine'), `<select id="e-engine">${opt('auto', t('autoEngine'), d.engine)}${S.engines.filter((e) => e.id !== 'webkit').map((e) => opt(e.id, `${e.name} ${e.version || ''}${e.compatible ? '' : ' ⚠'}`, d.engine)).join('')}${opt('webkit', 'Safari (WebKit)' + (S.engines.some((e) => e.id === 'webkit') ? '' : ' — ' + t('notInstalled')), d.engine)}</select>`)}
        ${isNew ? field(t('template'), `<select id="e-template"><option value="">—</option>${S.templates.map((x) => opt(x.id, x.name, d.templateId)).join('')}</select>`) : ''}
        ${field(t('folder'), `<select id="e-folder"><option value="">${t('noFolder')}</option>${S.folders.map((f) => opt(f.id, f.name, d.folderId)).join('')}</select>`)}
        ${field(t('status'), `<select id="e-status">${S.statuses.map((s) => opt(s.id, s.name, d.statusId)).join('')}</select>`)}
        ${field(t('tags'), `<input id="e-tags" value="${esc(d.tags.join(', '))}" placeholder="shop, ads">`)}
      </div>
      <div class="hint safari-hint ${d.engine === 'webkit' || (d.os || (p && p.fingerprint.os)) === 'ios' ? '' : 'hidden'}" id="e-safari">${ic('compass', 15)} ${t('safariHint')}
        ${S.engines.some((e) => e.id === 'webkit') ? '' : `<div class="row" style="margin-top:8px"><button class="btn sm primary" type="button" id="e-wk-dl">${ic('download', 14)} ${t('safariInstall')}</button><span class="small muted" id="ed-wk-prog"></span></div>`}</div>
      ${field(t('startUrl'), `<input id="e-url" class="ltr" value="${esc(d.startUrl)}" placeholder="https://">`)}
      ${field(t('color'), `<div class="colors" id="e-colors">${COLORS.map((c) => `<span class="swatch ${c === d.color ? 'sel' : ''}" data-c="${c}" style="background:${c}"></span>`).join('')}</div>`)}
      ${field(t('notes'), `<textarea id="e-notes" rows="3">${esc(d.notes)}</textarea>`)}
      <div class="row wrap">
        <label class="check"><input type="checkbox" id="e-img" ${d.blockImages ? 'checked' : ''}> ${t('blockImages')}</label>
        <label class="check"><input type="checkbox" id="e-restore" ${d.restoreSession ? 'checked' : ''}> ${t('restoreSession')}</label>
        <label class="check"><input type="checkbox" id="e-headless" ${d.headless ? 'checked' : ''}> ${t('headless')}</label>
      </div>
      ${!isNew ? `<div class="hint" style="margin-top:12px">${t('profileStats', { a: p.launchCount || 0, b: fmtDur(p.runSeconds), c: fmtBytes(p.trafficBytes), d: fmtDate(p.createdAt) })}</div>` : ''}
      ${!isNew ? `<p class="small muted">${t('osChangeHint')}</p>` : ''}`;
    // Safari ↔ النظام: آيفون يتطلب Safari، وSafari يعمل فقط بهوية ماك أو آيفون
    const osSel = el.querySelector('#e-os'), engSel = el.querySelector('#e-engine'), sh = el.querySelector('#e-safari');
    const sync = (src) => {
      if (src === 'os' && osSel.value === 'ios') engSel.value = 'webkit';
      if (src === 'os' && osSel.value !== 'ios' && osSel.value !== 'macos' && engSel.value === 'webkit') engSel.value = 'auto';
      if (src === 'engine' && engSel.value === 'webkit' && !['macos', 'ios'].includes(osSel.value)) osSel.value = 'macos';
      if (src === 'engine' && engSel.value !== 'webkit' && osSel.value === 'ios') osSel.value = 'macos';
      sh.classList.toggle('hidden', engSel.value !== 'webkit');
    };
    osSel.onchange = () => sync('os'); engSel.onchange = () => sync('engine');
    const dl = el.querySelector('#e-wk-dl');
    if (dl) dl.onclick = async () => { dl.disabled = true; const l = await quiet(call('engines.download', 'webkit')); dl.disabled = false; if (l) { S.engines = l; dl.parentElement.remove(); engSel.querySelector('option[value=webkit]').textContent = 'Safari (WebKit)'; toast(t('downloadDone'), 'ok'); } };
    el.querySelector('#e-colors').onclick = (e) => { const c = e.target.dataset.c; if (!c) return; d.color = c; el.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('sel', s.dataset.c === c)); };
  },

  proxy(el, d) {
    const px = d.proxy && d.proxy.server ? d.proxy.server.match(/^(\w+):\/\/(.+):(\d+)$/) : null;
    const saved = S.proxies;
    el.innerHTML = `
      ${segHTML('px-mode', [['none', t('noProxy')], ['saved', t('savedProxy')], ['custom', t('customProxy')]], d._proxyMode)}
      <div id="px-saved-box" style="margin-top:14px" class="${d._proxyMode === 'saved' ? '' : 'hidden'}">
        ${field(t('savedProxy'), `<select id="px-saved"><option value="">—</option>${saved.map((x) => opt(x.id, `${x.name} · ${x.type}${x.lastCheck ? (x.lastCheck.ok ? ` · ✓ ${x.lastCheck.countryCode || ''} ${x.lastCheck.latency}ms` : ' · ✕') : ''}`, d.proxyId)).join('')}</select>`)}
        ${saved.length ? '' : `<p class="muted small">${t('noSavedProxies')}</p>`}
      </div>
      <div id="px-custom-box" style="margin-top:14px" class="${d._proxyMode === 'custom' ? '' : 'hidden'}">
        ${field(t('pasteProxy'), `<input id="px-paste" class="ltr" placeholder="socks5://user:pass@host:port  ·  host:port:user:pass">`)}
        <div class="grid3">
          ${field(t('type'), `<select id="px-type">${['http', 'https', 'socks5', 'socks4'].map((x) => opt(x, x.toUpperCase(), px ? px[1] : 'http')).join('')}</select>`)}
          ${field(t('host'), `<input id="px-host" class="ltr" value="${esc(px ? px[2] : '')}">`)}
          ${field(t('port'), `<input id="px-port" class="ltr" value="${esc(px ? px[3] : '')}">`)}
          ${field(t('user'), `<input id="px-user" class="ltr" value="${esc(d.proxy ? d.proxy.username || '' : '')}">`)}
          ${field(t('pass'), `<input id="px-pass" type="password" class="ltr" value="${esc(d.proxy ? d.proxy.password || '' : '')}">`)}
        </div>
        <p class="muted small">${t('socksAuthOk')}</p>
      </div>
      <div class="row wrap" style="margin-top:6px">
        <button class="btn sm" id="px-test" type="button">${ic('zap')} ${t('testProxy')}</button><span id="px-res" class="small"></span>
      </div>
      <div class="section-title">${t('autoMatch')}</div>
      <label class="check"><input type="checkbox" id="px-autotz" ${d.fingerprint.timezoneMode === 'auto' ? 'checked' : ''}> ${t('autoTz')}</label><br>
      <label class="check"><input type="checkbox" id="px-autolang" ${d.fingerprint.languageMode === 'auto' ? 'checked' : ''}> ${t('autoLang')}</label>
      <p class="muted small">${t('autoGeoHint')}</p>
      <div class="hint">${t('proxyDeadHint')}</div>`;
    bindSeg(el, 'px-mode', (v) => { el.querySelector('#px-saved-box').classList.toggle('hidden', v !== 'saved'); el.querySelector('#px-custom-box').classList.toggle('hidden', v !== 'custom'); });
    el.querySelector('#px-paste').oninput = (e) => {
      const m = parseProxyClient(e.target.value);
      if (!m) return;
      el.querySelector('#px-type').value = m.type; el.querySelector('#px-host').value = m.host; el.querySelector('#px-port').value = m.port;
      el.querySelector('#px-user').value = m.username; el.querySelector('#px-pass').value = m.password;
    };
    el.querySelector('#px-test').onclick = async () => {
      const mode = el.querySelector('#px-mode .on').dataset.v;
      const res = el.querySelector('#px-res');
      res.innerHTML = `<span class="muted">${t('testing')}…</span>`;
      let r;
      if (mode === 'saved') { const id = el.querySelector('#px-saved').value; if (!id) return (res.textContent = ''); r = await quiet(call('proxies.check', id)); }
      else if (mode === 'custom') r = await quiet(call('proxies.checkCustom', { server: `${el.querySelector('#px-type').value}://${el.querySelector('#px-host').value.trim()}:${el.querySelector('#px-port').value.trim()}`, username: el.querySelector('#px-user').value.trim(), password: el.querySelector('#px-pass').value }));
      else r = await quiet(call('proxies.checkCustom', null));
      res.innerHTML = !r ? '' : r.ok ? `<span class="ok-t">✓ ${esc(r.ip)} · ${esc(r.city || '')} ${esc(r.country || '')} · <span class="ltr">${esc(r.timezone || '')}</span> · ${r.latency}ms</span>` : `<span class="err-t">✕ ${esc(errText(r.error))}</span>`;
    };
  },

  fingerprint(el, d, p) {
    const fp = d.fingerprint;
    if (!p) {
      el.innerHTML = `<div class="hint">${t('fpNewHint')}</div>
        <div class="grid2" style="margin-top:12px">
          ${field('Canvas', `<select id="f-canvasMode">${['noise', 'off'].map((v) => opt(v, t('mode_' + v), fp.canvasMode || 'noise')).join('')}</select>`)}
          ${field('WebGL', `<select id="f-webglMode">${['mask', 'off'].map((v) => opt(v, t('mode_' + v), fp.webglMode || 'mask')).join('')}</select>`)}
          ${field('Audio', `<select id="f-audioMode">${['noise', 'off'].map((v) => opt(v, t('mode_' + v), fp.audioMode || 'noise')).join('')}</select>`)}
          ${field('WebRTC', `<select id="f-webrtc">${['proxy', 'disabled', 'real'].map((v) => opt(v, t('rtc_' + v), fp.webrtc)).join('')}</select>`)}
        </div>`;
      el.querySelectorAll('select').forEach((s) => (s.onchange = () => { fp[s.id.slice(2)] = s.value; }));
      return;
    }
    const os = d.os || fp.os;
    const presets = S.presets && S.presets.OS_DATA[os];
    const screens = presets ? presets.screens : [];
    const gls = presets ? presets.webgl : [];
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><span class="muted small">${t('fpHint')}</span><button class="btn sm" id="f-regen" type="button">${ic('dices')} ${t('regenerate')}</button></div>
      <div class="section-title">User-Agent & Client Hints</div>
      <div class="grid2">${field(t('mode'), `<select id="f-ua-mode">${opt('auto', t('uaAuto'), fp.userAgent ? 'custom' : 'auto')}${opt('custom', t('custom'), fp.userAgent ? 'custom' : 'auto')}</select>`)}${field('Platform', `<input readonly class="ltr" value="${esc(fp.platform)} · ${esc(fp.chPlatform)} ${esc(fp.platformVersion)}">`)}</div>
      ${field('User-Agent', `<input id="f-ua" class="mono" value="${esc(fp.userAgent)}" placeholder="${esc(t('uaAutoPh'))}">`)}
      <div class="section-title">${t('screenHw')}</div>
      <div class="grid3">
        ${field(t('preset'), `<select id="f-screen-preset"><option value="">—</option>${screens.map((s) => opt(`${s.width}x${s.height}x${s.dpr}`, `${s.width}×${s.height} @${s.dpr}x`)).join('')}</select>`)}
        ${field(t('width'), `<input id="f-sw" type="number" value="${fp.screen.width}">`)}
        ${field(t('height'), `<input id="f-sh" type="number" value="${fp.screen.height}">`)}
        ${field('Device Pixel Ratio', `<select id="f-dpr">${[...new Set([1, 1.25, 1.5, 2, 2.625, 2.75, 2.8125, 3, 3.5, fp.screen.dpr])].sort((a, b) => a - b).map((v) => opt(v, v + 'x', fp.screen.dpr)).join('')}</select>`)}
        ${field(t('cpuCores'), `<select id="f-cpu">${[2, 4, 6, 8, 12, 16, 24, 32].map((v) => opt(v, v, fp.hardwareConcurrency)).join('')}</select>`)}
        ${field(t('memory'), `<select id="f-mem">${[2, 4, 8].map((v) => opt(v, v + ' GB', fp.deviceMemory)).join('')}</select>`)}
      </div>
      <div class="section-title">${t('graphics')}</div>
      <div class="grid2">
        ${field('WebGL', `<select id="f-webglMode">${['mask', 'off'].map((v) => opt(v, t('mode_' + v), fp.webglMode)).join('')}</select>`)}
        ${field(t('preset'), `<select id="f-gl-preset"><option value="">—</option>${gls.map((g, i) => opt(i, g.renderer.replace(/^ANGLE \(/, '').slice(0, 70))).join('')}</select>`)}
      </div>
      ${field('WebGL vendor', `<input id="f-glv" class="mono" value="${esc(fp.webgl.vendor)}">`)}
      ${field('WebGL renderer', `<input id="f-glr" class="mono" value="${esc(fp.webgl.renderer)}">`)}
      <div class="grid3">
        ${field('Canvas', `<select id="f-canvasMode">${['noise', 'off'].map((v) => opt(v, t('mode_' + v), fp.canvasMode)).join('')}</select>`)}
        ${field('Audio', `<select id="f-audioMode">${['noise', 'off'].map((v) => opt(v, t('mode_' + v), fp.audioMode)).join('')}</select>`)}
        ${field(t('fonts'), `<select id="f-localFonts">${['block', 'real'].map((v) => opt(v, t('fonts_' + v), fp.localFonts)).join('')}</select>`)}
      </div>
      <div class="section-title">${t('network')}</div>
      <div class="grid2">
        ${field('WebRTC', `<select id="f-webrtc">${['proxy', 'disabled', 'real'].map((v) => opt(v, t('rtc_' + v), fp.webrtc)).join('')}</select>`)}
        ${field('DNS', `<input readonly value="${esc(t('dnsInfo'))}">`)}
      </div>
      <div class="section-title">${t('localeTz')}</div>
      <div class="grid2">
        ${field(t('tzMode'), `<select id="f-tzmode">${opt('auto', t('autoFromIp'), fp.timezoneMode)}${opt('manual', t('manual'), fp.timezoneMode)}</select>`)}
        ${field(t('timezone'), `<input id="f-tz" class="ltr" list="tzlist" value="${esc(fp.timezone)}"><datalist id="tzlist">${(S.presets ? S.presets.LOCALES : []).map((l) => `<option value="${l.timezone}">`).join('')}${['Europe/Madrid', 'Europe/Rome', 'Europe/Amsterdam', 'Europe/Warsaw', 'Europe/Istanbul', 'Asia/Tokyo', 'Asia/Singapore', 'Asia/Kolkata', 'Australia/Sydney', 'America/Chicago', 'America/Sao_Paulo', 'Africa/Cairo', 'Africa/Casablanca', 'Asia/Riyadh'].map((z) => `<option value="${z}">`).join('')}</datalist>`)}
        ${field(t('langMode'), `<select id="f-langmode">${opt('auto', t('autoFromIp'), fp.languageMode)}${opt('manual', t('manual'), fp.languageMode)}</select>`)}
        ${field(t('languages'), `<input id="f-langs" class="ltr" value="${esc(fp.languages.join(', '))}">`)}
      </div>
      <div class="section-title">${t('devices')}</div>
      <div class="grid3">
        ${field(t('mediaDevices'), `<select id="f-mediaDevicesMode">${['mask', 'real'].map((v) => opt(v, t('mode_' + v), fp.mediaDevicesMode)).join('')}</select>`)}
        ${field(t('microphones'), `<input id="f-mic" type="number" min="0" max="4" value="${fp.mediaDevices.audioInputs}">`)}
        ${field(t('cameras'), `<input id="f-cam" type="number" min="0" max="4" value="${fp.mediaDevices.videoInputs}">`)}
        ${field(t('speakers'), `<input id="f-spk" type="number" min="0" max="4" value="${fp.mediaDevices.audioOutputs}">`)}
        ${field(t('touchPoints'), `<select id="f-touch">${[0, 1, 5, 10].map((v) => opt(v, v, fp.touchPoints)).join('')}</select>`)}
      </div>
      <div class="section-title">${t('consistencyReport')}</div>
      <div class="issues" id="f-issues"><span class="muted small">…</span></div>
      <p class="muted small">${t('fpLimits')}</p>`;
    el.querySelector('#f-screen-preset').onchange = (e) => { if (!e.target.value) return; const [w, h, r] = e.target.value.split('x'); el.querySelector('#f-sw').value = w; el.querySelector('#f-sh').value = h; el.querySelector('#f-dpr').value = r; };
    el.querySelector('#f-gl-preset').onchange = (e) => { const g = gls[+e.target.value]; if (!g) return; el.querySelector('#f-glv').value = g.vendor; el.querySelector('#f-glr').value = g.renderer; };
    el.querySelector('#f-regen').onclick = async () => {
      if (p.state === 'running') return toast(t('stopFirst'), 'err');
      if (!(await confirmBox(t('confirmRegen')))) return;
      const np = await quiet(call('profiles.regen', p.id, d.os));
      if (np) { d.fingerprint = np.fingerprint; Object.assign(p, np); EDITOR_RENDER.fingerprint(el, d, p); toast(t('regenerated'), 'ok'); reload(['profiles']); }
    };
    quiet(call('profiles.consistency', p.id)).then((r) => {
      const box = el.querySelector('#f-issues');
      if (!box || !r) return;
      box.innerHTML = r.issues.length ? r.issues.map((i) => `<div class="issue"><span class="${i.level === 'error' ? 'err-t' : i.level === 'warn' ? 'warn-t' : 'muted'}">${i.level === 'error' ? ic('x') : i.level === 'warn' ? '!' : 'i'}</span><span>${t('iss_' + i.code)} <span class="muted ltr">(${esc(i.detail)})</span></span></div>`).join('') : `<div class="issue"><span class="ok-t">✓</span>${t('noIssues')}</div>`;
    });
  },

  geo(el, d) {
    const g = d.fingerprint.geolocation;
    el.innerHTML = `
      ${field(t('geoPermission'), segHTML('g-mode-seg', [['prompt', t('geo_prompt')], ['allow', t('geo_allow')], ['block', t('geo_block')]], g.mode))}
      <input type="hidden" id="g-mode" value="${g.mode}">
      ${field(t('geoSource'), `<select id="g-source">${opt('auto', t('geoAuto'), g.source)}${opt('manual', t('geoManual'), g.source)}</select>`)}
      <div class="grid3">
        ${field(t('latitude'), `<input id="g-lat" type="number" step="0.0001" value="${g.latitude ?? ''}">`)}
        ${field(t('longitude'), `<input id="g-lon" type="number" step="0.0001" value="${g.longitude ?? ''}">`)}
        ${field(t('accuracy'), `<input id="g-acc" type="number" value="${g.accuracy || 100}">`)}
      </div>
      <div class="hint">${t('geoHint')}</div>`;
    bindSeg(el, 'g-mode-seg', (v) => { el.querySelector('#g-mode').value = v; });
  },

  extensions(el, d) {
    const list = S.extensions;
    const eng = S.engines.find((e) => e.id === d.engine) || S.engines.find((e) => e.compatible);
    el.innerHTML = `
      ${eng && !eng.extensionsSupported ? `<div class="hint warn" style="margin-bottom:10px">${t('extChromeWarn', { e: eng.name + ' ' + eng.major })}</div>` : ''}
      ${list.length ? `<div class="list">${list.map((x) => `<label class="li"><input type="checkbox" class="ext-pick" value="${x.id}" ${d.extensionIds.includes(x.id) ? 'checked' : ''}><b>${esc(x.name)}</b><span class="muted small">v${esc(x.version)}</span><span class="spacer"></span>${x.enabled ? '' : `<span class="badge warn">${t('disabled')}</span>`}</label>`).join('')}</div>` : `<div class="empty"><p>${t('noExtensions')}</p></div>`}
      <p class="muted small" style="margin-top:12px">${t('extIsolationHint')}</p>
      <button class="btn sm" id="ex-go" type="button">${ic('puzzle')} ${t('manageExtensions')}</button>`;
    el.querySelector('#ex-go').onclick = () => { closeTop(); go('extensions'); };
  },

  bookmarks(el, d) {
    window.__bmParsed = d.bookmarks;
    const text = d.bookmarks.map((b) => (b.folder ? `${b.folder}::${b.name}::${b.url}` : `${b.name}::${b.url}`)).join('\n');
    el.innerHTML = `
      <p class="muted small">${t('bmFormats')}</p>
      <textarea id="bm-text" rows="14" class="mono" placeholder="Work::Gmail::https://mail.google.com&#10;News::https://news.ycombinator.com&#10;https://example.com">${esc(text)}</textarea>
      <div class="row" style="margin-top:8px"><span id="bm-stat" class="small muted"></span><span class="spacer"></span><button class="btn sm" id="bm-imp" type="button">${ic('upload')} ${t('importFile')}</button><button class="btn sm" id="bm-exp" type="button">${ic('download')} ${t('exportHtml')}</button></div>
      <p class="muted small">${t('bmManagedHint')}</p>`;
    const ta = el.querySelector('#bm-text');
    const parse = debounce(async () => {
      const r = await quiet(call('bookmarks.parse', ta.value));
      if (!r) return;
      window.__bmParsed = r.ok; d.bookmarks = r.ok;
      el.querySelector('#bm-stat').innerHTML = `${t('nBookmarks', { n: r.ok.length })}${r.bad.length ? ` · <span class="err-t">${t('invalidLines', { l: r.bad.map((b) => b.line).join(', ') })}</span>` : ''}`;
    }, 200);
    ta.oninput = parse; parse();
    el.querySelector('#bm-imp').onclick = async () => {
      const list = await quiet(call('bookmarks.importFile'));
      if (!list) return;
      const add = list.map((b) => (b.folder ? `${b.folder}::${b.name}::${b.url}` : `${b.name}::${b.url}`)).join('\n');
      ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + add; parse();
    };
    el.querySelector('#bm-exp').onclick = async () => { const f = await quiet(call('bookmarks.exportFile', d.bookmarks)); if (f) toast(t('saved'), 'ok'); };
  },

  async snapshots(el, d, p) {
    const draw = async () => {
      const list = await quiet(call('snapshots.list', p.id)) || [];
      el.innerHTML = `
        <div class="row" style="margin-bottom:12px"><span class="muted small grow">${t('snapHint')}</span><button class="btn sm primary" id="sn-new" type="button">${ic('camera')} ${t('newSnapshot')}</button></div>
        ${list.length ? `<div class="list">${list.map((s) => `<div class="li" data-s="${s.id}"><b>${esc(s.label)}</b><span class="muted small">${fmtDate(s.createdAt)} · ${fmtBytes(s.size)} · ${s.files} ${t('files')}</span><span class="spacer"></span><button class="btn xs" data-sa="verify">✓ ${t('verify')}</button><button class="btn xs" data-sa="restore">${ic('rotate-ccw')} ${t('restore')}</button><button class="btn xs danger" data-sa="del">${ic('x')}</button></div>`).join('')}</div>` : `<div class="empty"><p>${t('noSnapshots')}</p></div>`}`;
      el.querySelector('#sn-new').onclick = async () => {
        const label = await promptBox(t('newSnapshot'), { placeholder: t('snapLabelPh') });
        if (label === null) return;
        const s = await quiet(call('snapshots.create', p.id, label));
        if (s) { toast(t('snapCreated'), 'ok'); draw(); }
      };
      el.querySelectorAll('[data-sa]').forEach((b) => (b.onclick = async () => {
        const id = b.closest('[data-s]').dataset.s;
        if (b.dataset.sa === 'verify') { const r = await quiet(call('snapshots.verify', id)); if (r) toast(r.ok ? t('verifyOk') : errText(r.error), r.ok ? 'ok' : 'err'); }
        if (b.dataset.sa === 'restore' && await confirmBox(t('confirmRestoreSnap'))) { if (await quiet(call('snapshots.restore', id))) { toast(t('restored'), 'ok'); reload(['profiles']); } }
        if (b.dataset.sa === 'del' && await confirmBox(t('confirmDelete'), { danger: true })) { await quiet(call('snapshots.remove', id)); draw(); }
      }));
    };
    el.innerHTML = '<p class="muted">…</p>';
    draw();
  },

  async activity(el, d, p) {
    el.innerHTML = '<p class="muted">…</p>';
    const list = await quiet(call('profiles.audit', p.id)) || [];
    el.innerHTML = list.length ? `<div class="log" style="max-height:none">${list.map((a) => `<div><span class="tm">${fmtDate(a.at)}</span><span class="badge">${esc(a.actor)}</span><span>${esc(actionLabel(a.action))}</span><span class="muted ltr">${esc(detailText(a.detail))}</span></div>`).join('')}</div>` : `<div class="empty"><p>${t('noActivity')}</p></div>`;
  }
};

function parseProxyClient(s) {
  s = String(s || '').trim();
  if (!s) return null;
  let type = 'http';
  const m = s.match(/^(\w+):\/\//);
  if (m) { type = m[1].toLowerCase() === 'socks' ? 'socks5' : m[1].toLowerCase(); s = s.slice(m[0].length); }
  let user = '', pass = '', host, port;
  if (s.includes('@')) { const [cred, hp] = [s.slice(0, s.lastIndexOf('@')), s.slice(s.lastIndexOf('@') + 1)]; [user, pass] = cred.split(/:(.*)/s); [host, port] = hp.split(':'); }
  else { const parts = s.split(':'); if (parts.length === 4) [host, port, user, pass] = parts; else if (parts.length === 2) [host, port] = parts; else return null; }
  if (!host || !port) return null;
  return { type, host, port, username: user || '', password: pass || '' };
}

const actionLabel = (a) => (hasKey('act_' + a) ? t('act_' + a) : a);
const detailText = (d) => !d ? '' : Object.entries(d).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object').map(([k, v]) => `${k}=${k === 'bytes' || k === 'size' ? fmtBytes(v) : v}`).join(' ');
