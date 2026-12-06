const THEME_ICONS = ['<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>','<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>','<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>'];
// ============ Vajra Browser UI — other pages, palette, notifications, init ============

// ---------- البروكسيات ----------
function proxyHealth(x) {
  const h = x.history || [];
  const up = h.length ? Math.round((h.filter((e) => e.ok).length / h.length) * 100) : null;
  return { up, checks: h.length };
}
function renderProxies() {
  $('#page-actions').innerHTML = `<button class="btn" id="pa-checkall">${ic('zap')} ${t('checkAll')}</button><button class="btn" id="pa-bulk">${ic('upload')} ${t('bulkImport')}</button><button class="btn primary" id="pa-add">${ic('plus', 15)} ${t('addProxy')}</button>`;
  $('#pa-add').onclick = () => openProxyEditor();
  $('#pa-bulk').onclick = openProxyImport;
  $('#pa-checkall').onclick = checkAllProxies;
  const used = {};
  for (const p of S.profiles) if (p.proxyId && !p.deletedAt) used[p.proxyId] = (used[p.proxyId] || 0) + 1;
  const list = S.proxies;
  const healthy = list.filter((x) => x.lastCheck && x.lastCheck.ok).length, failing = list.filter((x) => x.lastCheck && !x.lastCheck.ok).length;
  const totalTraffic = list.reduce((s, x) => s + (x.trafficBytes || 0), 0);
  $('#page').innerHTML = `
    <div class="kpis">
      <div class="kpi"><span>${t('proxiesTotal')}</span><b>${list.length}</b></div>
      <div class="kpi"><span>${t('healthy')}</span><b class="ok-t">${healthy}</b></div>
      <div class="kpi"><span>${t('failing')}</span><b class="${failing ? 'err-t' : ''}">${failing}</b></div>
      <div class="kpi"><span>${t('trafficMetered')}</span><b>${fmtBytes(totalTraffic)}</b><small>${t('meteredHint')}</small></div>
    </div>
    <div id="bulk-px"></div>
    ${list.length ? `<div class="table-wrap"><table class="tbl auto" id="pxtable">
      <thead><tr><th><input type="checkbox" id="px-all"></th><th>${t('name')}</th><th>${t('type')}</th><th>${t('address')}</th><th>${t('status')}</th><th>${t('uptime')}</th><th>${t('profiles')}</th><th>${t('colTraffic')}</th><th></th></tr></thead>
      <tbody>${list.map((x) => {
        const c = x.lastCheck, h = proxyHealth(x);
        const st = !c ? `<span class="badge">${t('unchecked')}</span>` : c.ok ? `<span class="badge ok">✓ ${c.latency}ms</span> <span class="ltr small">${esc(c.ip)} · ${esc(c.countryCode || c.country || '')} ${esc(c.city || '')}</span>` : `<span class="badge err">✕ ${esc(errText(c.error))}</span>`;
        return `<tr data-px="${x.id}" class="${S.sel.has(x.id) ? 'sel' : ''}"><td><input type="checkbox" data-pxchk ${S.sel.has(x.id) ? 'checked' : ''}></td><td><b>${esc(x.name)}</b></td><td>${x.type.toUpperCase()}</td><td class="ltr mono">${esc(x.host)}:${x.port}${x.username ? ic('key-round') : ''}</td><td title="${c ? fmtDate(c.at) : ''}">${st}</td><td>${h.up == null ? '—' : h.up + '%'} <span class="muted small">(${h.checks})</span></td><td>${used[x.id] || 0}</td><td>${fmtBytes(x.trafficBytes)}</td>
          <td><div class="acts"><button class="btn xs" data-pxa="check">${ic('zap')}</button><button class="icon-btn" data-pxa="edit">${ic('pencil')}</button><button class="icon-btn" data-pxa="menu">${ic('ellipsis')}</button></div></td></tr>`;
      }).join('')}</tbody></table></div>` : `<div class="empty"><h3>${t('noProxies')}</h3><p>${t('noProxiesHint')}</p></div><div class="hint" style="margin-top:14px">${t('marketplaceBlocked')}</div>`}`;
  renderPxBulk();
}
function renderPxBulk() {
  const el = $('#bulk-px'); if (!el) return;
  const ids = [...S.sel].filter((id) => S.proxies.find((x) => x.id === id));
  el.innerHTML = ids.length ? `<div class="bulkbar"><b>${t('nSelected', { n: ids.length })}</b><span class="spacer"></span><button class="btn sm" data-pxb="check">${ic('zap')} ${t('check')}</button><button class="btn sm danger" data-pxb="del">${ic('trash-2')} ${t('delete')}</button><button class="btn sm" data-pxb="clear">${ic('x')}</button></div>` : '';
}
async function checkAllProxies() {
  const ids = S.proxies.map((x) => x.id);
  toast(t('checkingN', { n: ids.length }));
  let ok = 0, bad = 0;
  const q = [...ids];
  await Promise.all(Array.from({ length: Math.min(8, q.length) }, async () => { while (q.length) { const r = await quiet(call('proxies.check', q.shift())); r && r.ok ? ok++ : bad++; } }));
  toast(t('checkResult', { ok, bad }), bad ? 'err' : 'ok');
  reload(['proxies']);
}
$('#page').addEventListener('click', async (e) => {
  if (S.page !== 'proxies') return;
  if (e.target.id === 'px-all') { S.proxies.forEach((x) => (e.target.checked ? S.sel.add(x.id) : S.sel.delete(x.id))); return renderProxies(); }
  const b = e.target.closest('[data-pxb]');
  if (b) {
    const ids = [...S.sel];
    if (b.dataset.pxb === 'clear') { S.sel.clear(); return renderProxies(); }
    if (b.dataset.pxb === 'check') { for (const id of ids) await quiet(call('proxies.check', id)); return reload(['proxies']); }
    if (b.dataset.pxb === 'del' && await confirmBox(t('confirmDeleteProxies', { n: ids.length }), { danger: true })) { await quiet(call('proxies.remove', ids)); S.sel.clear(); return reload(['proxies', 'profiles']); }
    return;
  }
  const tr = e.target.closest('tr[data-px]');
  if (!tr) return;
  const x = S.proxies.find((y) => y.id === tr.dataset.px);
  if (e.target.matches('[data-pxchk]')) { e.target.checked ? S.sel.add(x.id) : S.sel.delete(x.id); tr.classList.toggle('sel', e.target.checked); return renderPxBulk(); }
  const a = e.target.closest('[data-pxa]');
  if (!a) return;
  if (a.dataset.pxa === 'check') { a.textContent = '…'; await quiet(call('proxies.check', x.id)); return reload(['proxies']); }
  if (a.dataset.pxa === 'edit') return openProxyEditor(x);
  const r = a.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, [
    { icon: ic('repeat'), label: t('replaceProxy'), run: async () => {
      const v = await selectBox(t('replaceProxyWith', { name: x.name }), S.proxies.filter((y) => y.id !== x.id).map((y) => [y.id, y.name]));
      if (v) { const n = await quiet(call('proxies.replace', x.id, v)); toast(t('replacedN', { n }), 'ok'); reload(['profiles']); }
    } },
    { icon: ic('copy'), label: t('copyAddress'), run: () => { navigator.clipboard.writeText(`${x.type}://${x.username ? `${x.username}:${x.password}@` : ''}${x.host}:${x.port}`); toast(t('copied'), 'ok'); } },
    { icon: ic('trash-2'), label: t('delete'), danger: true, run: async () => { if (await confirmBox(t('confirmDeleteProxies', { n: 1 }), { danger: true })) { await quiet(call('proxies.remove', [x.id])); reload(['proxies', 'profiles']); } } }
  ]);
});
function openProxyEditor(x = null) {
  const m = openModal({
    title: x ? t('editProxy') : t('addProxy'),
    body: `${field(t('pasteProxy'), `<input id="pe-paste" class="ltr" placeholder="socks5://user:pass@host:port">`)}
      ${field(t('name'), `<input id="pe-name" value="${esc(x ? x.name : '')}">`)}
      <div class="grid3">${field(t('type'), `<select id="pe-type">${['http', 'https', 'socks5', 'socks4'].map((v) => opt(v, v.toUpperCase(), x ? x.type : 'http')).join('')}</select>`)}${field(t('host'), `<input id="pe-host" class="ltr" value="${esc(x ? x.host : '')}">`)}${field(t('port'), `<input id="pe-port" class="ltr" value="${esc(x ? x.port : '')}">`)}</div>
      <div class="grid2">${field(t('user'), `<input id="pe-user" class="ltr" value="${esc(x ? x.username : '')}">`)}${field(t('pass'), `<input id="pe-pass" type="password" class="ltr" value="${esc(x ? x.password : '')}">`)}</div>
      <div id="pe-res" class="small"></div>`,
    foot: `<button class="btn" id="pe-test">${ic('zap')} ${t('testProxy')}</button><span class="spacer"></span><button class="btn primary" id="pe-ok">${t('save')}</button>`
  });
  const g = (id) => m.querySelector(id).value.trim();
  m.querySelector('#pe-paste').oninput = (e) => { const r = parseProxyClient(e.target.value); if (!r) return; m.querySelector('#pe-type').value = r.type; m.querySelector('#pe-host').value = r.host; m.querySelector('#pe-port').value = r.port; m.querySelector('#pe-user').value = r.username; m.querySelector('#pe-pass').value = r.password; };
  const data = () => ({ name: g('#pe-name') || `${g('#pe-host')}:${g('#pe-port')}`, type: g('#pe-type'), host: g('#pe-host'), port: +g('#pe-port'), username: g('#pe-user'), password: m.querySelector('#pe-pass').value });
  m.querySelector('#pe-test').onclick = async () => {
    const d = data(); const res = m.querySelector('#pe-res'); res.textContent = t('testing') + '…';
    const r = await quiet(call('proxies.checkCustom', { server: `${d.type}://${d.host}:${d.port}`, username: d.username, password: d.password }));
    res.innerHTML = !r ? '' : r.ok ? `<span class="ok-t">✓ ${esc(r.ip)} · ${esc(r.city || '')} ${esc(r.country || '')} · ${esc(r.timezone || '')} · ${r.latency}ms</span>` : `<span class="err-t">✕ ${esc(errText(r.error))}</span>`;
  };
  m.querySelector('#pe-ok').onclick = async () => {
    const d = data();
    if (!d.host || !d.port) return toast(t('ERR_PROXY_FORMAT'), 'err');
    const r = await quiet(x ? call('proxies.update', x.id, d) : call('proxies.add', d));
    if (r) { m._close(); reload(['proxies']); }
  };
}
function openProxyImport() {
  const m = openModal({
    title: t('bulkImport'),
    body: `<p class="muted small">${t('proxyFormats')}</p>${field(t('defaultType'), `<select id="pi-type">${['http', 'https', 'socks5', 'socks4'].map((v) => opt(v, v.toUpperCase(), 'http')).join('')}</select>`)}<textarea id="pi-text" rows="10" class="mono" placeholder="1.2.3.4:8080\nsocks5://user:pass@5.6.7.8:1080\nhost:3128:user:pass"></textarea><label class="check"><input type="checkbox" id="pi-check" checked> ${t('checkAfterImport')}</label>`,
    foot: `<button class="btn primary" id="pi-ok">${t('import')}</button>`
  });
  m.querySelector('#pi-ok').onclick = async () => {
    const r = await quiet(call('proxies.importText', m.querySelector('#pi-text').value, m.querySelector('#pi-type').value));
    if (!r) return;
    toast(t('importedN', { n: r.added.length }) + (r.invalid.length ? ' · ' + t('invalidLines', { l: r.invalid.map((x) => x.line).join(', ') }) : ''), r.invalid.length ? 'err' : 'ok');
    m._close();
    await reload(['proxies']);
    if (m.querySelector('#pi-check').checked && r.added.length) { for (const x of r.added) await quiet(call('proxies.check', x.id)); reload(['proxies']); }
  };
}

// ---------- الإضافات ----------
function renderExtensions() {
  $('#page-actions').innerHTML = `<button class="btn" id="ea-store">${ic('store')} ${t('fromStore')}</button><button class="btn" id="ea-file">${ic('package')} ${t('fromCrx')}</button><button class="btn primary" id="ea-folder">${ic('folder')} ${t('fromFolder')}</button>`;
  $('#ea-folder').onclick = async () => { const r = await quiet(call('extensions.addFolder')); if (r) { toast(t('extAdded', { n: r.name, v: r.version }), 'ok'); reload(['extensions']); } };
  $('#ea-file').onclick = async () => { const r = await quiet(call('extensions.addFile')); if (r) { toast(t('extAdded', { n: r.name, v: r.version }), 'ok'); reload(['extensions']); } };
  $('#ea-store').onclick = async () => { const u = await promptBox(t('fromStore'), { placeholder: 'https://chromewebstore.google.com/detail/…/abcdefghijklmnopabcdefghijklmnop', label: t('storeHint') }); if (u) { toast(t('downloading') + '…'); const r = await quiet(call('extensions.addStore', u)); if (r) { toast(t('extAdded', { n: r.name, v: r.version }), 'ok'); reload(['extensions']); } } };
  const count = {};
  for (const p of S.profiles) if (!p.deletedAt) for (const id of p.extensionIds) count[id] = (count[id] || 0) + 1;
  const chromeNew = S.engines.find((e) => e.id === 'chrome' && !e.extensionsSupported);
  $('#page').innerHTML = `
    ${chromeNew ? `<div class="hint warn" style="margin-bottom:12px">${t('extChromeWarn', { e: chromeNew.name + ' ' + chromeNew.major })}</div>` : ''}
    ${S.extensions.length ? `<div class="cards">${S.extensions.map((x) => `
      <div class="card" data-ext="${x.id}">
        <h3>${ic('puzzle')} ${esc(x.name)} <span class="spacer"></span><label class="check small"><input type="checkbox" data-ea="toggle" ${x.enabled ? 'checked' : ''}> ${t('enabled')}</label></h3>
        <p class="muted small" style="min-height:34px">${esc(x.description || '')}</p>
        <div class="row wrap small">
          <span>${t('version')}:</span><select data-ea="version">${(x.versions || [x.version]).map((v) => opt(v, v, x.activeVersion || x.version)).join('')}</select>
          <span class="badge">MV${x.manifestVersion || '?'}</span><span class="badge">${esc(t('src_' + x.source.kind))}</span>
          <span class="badge acc">${t('nProfiles', { n: count[x.id] || 0 })}</span>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn sm" data-ea="assign">${t('assignToProfiles')}</button><span class="spacer"></span>${(x.versions || []).length > 1 ? `<button class="btn sm" data-ea="delver">${t('removeVersion')}</button>` : ''}<button class="btn sm danger" data-ea="remove">${ic('trash-2')}</button></div>
      </div>`).join('')}</div>` : `<div class="empty"><h3>${t('noExtensions')}</h3><p>${t('noExtensionsHint')}</p></div>`}
    <div class="hint" style="margin-top:14px">${t('extIsolationHint')}</div>`;
}
$('#page').addEventListener('click', async (e) => {
  if (S.page !== 'extensions') return;
  const a = e.target.closest('[data-ea]');
  if (!a || a.tagName === 'SELECT' || a.type === 'checkbox') return;
  const x = S.extensions.find((y) => y.id === a.closest('[data-ext]').dataset.ext);
  if (a.dataset.ea === 'assign') return openAssignExtensions(null, [x.id]);
  if (a.dataset.ea === 'remove' && await confirmBox(t('confirmRemoveExt', { n: x.name }), { danger: true })) { await quiet(call('extensions.remove', x.id)); reload(['extensions', 'profiles']); }
  if (a.dataset.ea === 'delver') { const v = await selectBox(t('removeVersion'), x.versions.map((v) => [v, v])); if (v) { await quiet(call('extensions.removeVersion', x.id, v)); reload(['extensions']); } }
});
$('#page').addEventListener('change', async (e) => {
  if (S.page !== 'extensions') return;
  const a = e.target.closest('[data-ea]');
  if (!a) return;
  const id = a.closest('[data-ext]').dataset.ext;
  if (a.dataset.ea === 'toggle') await quiet(call('extensions.setEnabled', id, a.checked));
  if (a.dataset.ea === 'version') await quiet(call('extensions.setVersion', id, a.value));
  reload(['extensions']);
});
function openAssignExtensions(profileIds, extIds = []) {
  const live = S.profiles.filter((p) => !p.deletedAt);
  const m = openModal({
    title: t('assignExtensions'),
    body: `<div class="grid2">
      <div>${field(t('extensions'), `<div class="pick-list">${S.extensions.map((x) => `<label><input type="checkbox" class="ae-e" value="${x.id}" ${extIds.includes(x.id) ? 'checked' : ''}>${esc(x.name)}</label>`).join('') || `<p class="muted small">${t('noExtensions')}</p>`}</div>`)}</div>
      <div>${field(t('profiles'), `<input id="ae-q" placeholder="${esc(t('filter'))}" style="margin-bottom:6px"><div class="pick-list" id="ae-pl">${live.map((p) => `<label data-n="${esc(p.name.toLowerCase())}"><input type="checkbox" class="ae-p" value="${p.id}" ${profileIds && profileIds.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div>`)}</div>
    </div>${field(t('mode'), `<select id="ae-mode">${opt('add', t('assignAdd'))}${opt('remove', t('assignRemove'))}${opt('set', t('assignSet'))}</select>`)}`,
    foot: `<button class="btn primary" id="ae-ok">${t('apply')}</button>`
  });
  m.querySelector('#ae-q').oninput = (e) => m.querySelectorAll('#ae-pl label').forEach((l) => l.classList.toggle('hidden', !l.dataset.n.includes(e.target.value.toLowerCase())));
  m.querySelector('#ae-ok').onclick = async () => {
    const pids = $$('.ae-p:checked', m).map((x) => x.value), eids = $$('.ae-e:checked', m).map((x) => x.value);
    if (!pids.length) return toast(t('selectProfiles'), 'err');
    await quiet(call('extensions.assign', pids, eids, m.querySelector('#ae-mode').value));
    toast(t('doneN', { n: pids.length }), 'ok'); m._close(); reload(['profiles']);
  };
}

// ---------- مزامن الإجراءات ----------
function renderSync() {
  const s = S.sync;
  const running = S.profiles.filter((p) => p.state === 'running');
  const active = s.state !== 'idle';
  const draft = S.syncDraft || (S.syncDraft = { masterId: '', followers: [], options: { mouse: true, keyboard: true, scroll: true, navigation: true, tabs: true } });
  $('#page').innerHTML = `
    <div class="cards" style="grid-template-columns: minmax(320px, 1fr) minmax(320px, 1.2fr)">
      <div class="card">
        <h3>${ic('mouse-pointer-click')} ${t('syncSetup')} <span class="spacer"></span><span class="badge ${s.state === 'running' ? 'ok' : s.state === 'paused' ? 'warn' : ''}">${t('sync_' + s.state)}</span></h3>
        ${running.length < 2 ? `<div class="hint warn" style="margin-bottom:10px">${t('syncNeedRunning')}</div>` : ''}
        ${field(t('master'), `<select id="sy-master" ${active ? 'disabled' : ''}><option value="">—</option>${running.map((p) => opt(p.id, p.name, active ? s.masterId : draft.masterId)).join('')}</select>`)}
        ${field(t('followers'), `<div class="pick-list">${running.map((p) => `<label><input type="checkbox" class="sy-f" value="${p.id}" ${(active ? s.followers.some((f) => f.id === p.id) : draft.followers.includes(p.id)) ? 'checked' : ''} ${active ? 'disabled' : ''}>${esc(p.name)}</label>`).join('') || `<p class="muted small">${t('noneRunning')}</p>`}</div>`)}
        <div class="section-title">${t('syncWhat')}</div>
        <div class="row wrap">${['mouse', 'keyboard', 'scroll', 'navigation', 'tabs'].map((k) => `<label class="check"><input type="checkbox" class="sy-o" value="${k}" ${(active ? s.options[k] : draft.options[k]) ? 'checked' : ''} ${active ? 'disabled' : ''}> ${t('sy_' + k)}</label>`).join('')}</div>
        <div class="row wrap" style="margin-top:14px">
          ${!active ? `<button class="btn primary" id="sy-start">${ic('play')} ${t('startSync')}</button>` : `${s.state === 'running' ? `<button class="btn" id="sy-pause">${ic('pause')} ${t('pause')}</button>` : `<button class="btn" id="sy-resume">${ic('play')} ${t('resume')}</button>`}<button class="btn" id="sy-stop">${ic('square')} ${t('stop')}</button>`}
          <span class="spacer"></span>
          <button class="btn big-danger" id="sy-emergency" ${active ? '' : 'disabled'}>${ic('octagon-x')} ${t('emergencyStop')}</button>
        </div>
        <p class="muted small">${t('syncHint')}</p>
        <button class="btn sm" id="sy-launch">${ic('play')} ${t('startSelectedProfiles')}</button>
      </div>
      <div class="card">
        <h3>${t('followersStatus')}</h3>
        ${active ? `<div class="list">${s.followers.map((f) => { const p = P(f.id) || { name: f.id }; return `<div class="li"><span class="dot ${f.status === 'ok' && f.enabled ? 'live' : ''}"></span><b>${esc(p.name)}</b><span class="muted small">${t('processed')}: ${f.processed} · ${t('errors')}: <span class="${f.errors ? 'err-t' : ''}">${f.errors}</span></span><span class="spacer"></span>${f.status === 'error' ? `<span class="badge err">${t('disabledAuto')}</span>` : ''}<label class="check small"><input type="checkbox" data-sf="${f.id}" ${f.enabled ? 'checked' : ''}> ${t('enabled')}</label></div>`; }).join('')}</div>` : `<p class="muted">${t('syncIdle')}</p>`}
        <div class="section-title">${t('eventLog')}</div>
        <div class="log">${(s.log || []).slice(-80).reverse().map((l) => `<div class="${l.level}"><span class="tm">${new Date(l.at).toLocaleTimeString()}</span><span>${t('ev_' + l.msg)}</span><span class="muted">${esc(l.error || '')}${l.follower ? ' · ' + esc((P(l.follower) || {}).name || '') : ''}</span></div>`).join('') || `<div class="muted">—</div>`}</div>
      </div>
    </div>`;
  const persist = () => {
    if (active) return;
    draft.masterId = $('#sy-master').value;
    draft.followers = $$('.sy-f:checked').map((x) => x.value);
    for (const c of $$('.sy-o')) draft.options[c.value] = c.checked;
  };
  $$('#sy-master, .sy-f, .sy-o').forEach((el) => (el.onchange = persist));
  const st = $('#sy-start');
  if (st) st.onclick = async () => {
    persist();
    const r = await quiet(call('sync.start', { masterId: draft.masterId, followerIds: draft.followers.filter((x) => x !== draft.masterId), options: draft.options }));
    if (r) { S.sync = r; renderSync(); toast(t('syncStarted'), 'ok'); }
  };
  const b = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  b('#sy-pause', async () => { S.sync = await quiet(call('sync.pause')) || S.sync; renderSync(); });
  b('#sy-resume', async () => { S.sync = await quiet(call('sync.resume')) || S.sync; renderSync(); });
  b('#sy-stop', async () => { S.sync = await quiet(call('sync.stop', false)) || S.sync; renderSync(); });
  b('#sy-emergency', async () => { S.sync = await quiet(call('sync.stop', true)) || S.sync; renderSync(); toast(t('ev_SYNC_EMERGENCY_STOP'), 'err'); });
  b('#sy-launch', () => { go('profiles'); toast(t('syncLaunchHint')); });
  $$('[data-sf]').forEach((c) => (c.onchange = () => quiet(call('sync.setFollower', c.dataset.sf, c.checked))));
}

// ---------- روبوت الكوكيز ----------
function renderBot() {
  const cfg = S.botDraft || (S.botDraft = { profileIds: [], urls: '', secondsPerSite: 20, pagesPerSite: 2, concurrency: 1, scroll: true, blockImages: false, acceptConsent: true, shuffle: true, headless: false, closeAfter: true });
  const live = S.profiles.filter((p) => !p.deletedAt);
  $('#page').innerHTML = `
    <div class="cards" style="grid-template-columns: minmax(340px, 1fr) minmax(340px, 1.3fr)">
      <div class="card">
        <h3>${ic('cookie')} ${t('newRun')}</h3>
        ${field(t('profiles'), `<input id="bt-q" placeholder="${esc(t('filter'))}" style="margin-bottom:6px"><div class="pick-list" id="bt-pl">${live.map((p) => `<label data-n="${esc(p.name.toLowerCase())}"><input type="checkbox" class="bt-p" value="${p.id}" ${cfg.profileIds.includes(p.id) ? 'checked' : ''}>${esc(p.name)} ${p.state === 'running' ? '<span class="dot live"></span>' : ''}</label>`).join('')}</div>`)}
        ${field(t('sitesList'), `<textarea id="bt-urls" rows="6" class="mono" placeholder="amazon.com&#10;https://www.bbc.com&#10;reddit.com">${esc(cfg.urls)}</textarea>`)}
        <div class="grid3">
          ${field(t('secondsPerSite'), `<input id="bt-sec" type="number" min="3" max="600" value="${cfg.secondsPerSite}">`)}
          ${field(t('pagesPerSite'), `<input id="bt-pages" type="number" min="1" max="20" value="${cfg.pagesPerSite}">`)}
          ${field(t('concurrency'), `<input id="bt-conc" type="number" min="1" max="5" value="${cfg.concurrency}">`)}
        </div>
        <div class="row wrap">${['scroll', 'acceptConsent', 'blockImages', 'shuffle', 'headless', 'closeAfter'].map((k) => `<label class="check"><input type="checkbox" class="bt-o" value="${k}" ${cfg[k] ? 'checked' : ''}> ${t('bot_' + k)}</label>`).join('')}</div>
        <div class="hint" style="margin:10px 0">${t('botSafety')}</div>
        <button class="btn primary" id="bt-start">${ic('play')} ${t('startRun')}</button>
      </div>
      <div class="card">
        <h3>${t('runs')}</h3>
        <div id="bt-runs"></div>
      </div>
    </div>`;
  $('#bt-q').oninput = (e) => $$('#bt-pl label').forEach((l) => l.classList.toggle('hidden', !l.dataset.n.includes(e.target.value.toLowerCase())));
  const persist = () => {
    cfg.profileIds = $$('.bt-p:checked').map((x) => x.value);
    cfg.urls = $('#bt-urls').value;
    cfg.secondsPerSite = +$('#bt-sec').value; cfg.pagesPerSite = +$('#bt-pages').value; cfg.concurrency = +$('#bt-conc').value;
    for (const c of $$('.bt-o')) cfg[c.value] = c.checked;
  };
  $('#page').querySelectorAll('input, textarea').forEach((el) => el.addEventListener('change', persist));
  $('#bt-start').onclick = async () => {
    persist();
    const r = await quiet(call('bot.start', { ...cfg, urls: cfg.urls.split(/\r?\n/) }));
    if (r) { toast(t('runStarted'), 'ok'); loadRuns(); }
  };
  loadRuns();
}
async function loadRuns() {
  S.runs = await quiet(call('bot.list')) || [];
  drawRuns();
}
function drawRuns() {
  const el = $('#bt-runs');
  if (!el) return;
  if (!S.runs.length) { el.innerHTML = `<p class="muted">${t('noRuns')}</p>`; return; }
  el.innerHTML = `<div class="list">${S.runs.map((r) => {
    const total = r.config.urls.length * r.profiles.length;
    const done = r.profiles.reduce((s, p) => s + p.sitesDone, 0);
    const live = ['running', 'stopping'].includes(r.status);
    return `<div class="li" style="flex-direction:column;align-items:stretch" data-run="${r.id}">
      <div class="row"><b>${fmtDate(r.startedAt)}</b><span class="badge ${r.status === 'done' ? 'ok' : live ? 'acc' : r.status === 'stopped' ? 'warn' : 'err'}">${t('run_' + r.status)}</span><span class="muted small">${t('nProfiles', { n: r.profiles.length })} · ${r.config.urls.length} ${t('sites')} · ${r.navigations} ${t('visits')}</span><span class="spacer"></span>${live ? `<button class="btn xs danger" data-run-stop>${ic('square')} ${t('stop')}</button>` : ''}<button class="btn xs" data-run-open>${t('details')}</button></div>
      <div class="meter" style="margin-top:8px"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div>
    </div>`;
  }).join('')}</div>`;
  el.querySelectorAll('[data-run-stop]').forEach((b) => (b.onclick = async () => { await quiet(call('bot.stop', b.closest('[data-run]').dataset.run)); loadRuns(); }));
  el.querySelectorAll('[data-run-open]').forEach((b) => (b.onclick = () => openRun(b.closest('[data-run]').dataset.run)));
}
async function openRun(id) {
  const r = await quiet(call('bot.get', id));
  if (!r) return;
  openModal({
    title: t('runDetails'), wide: true,
    body: `<div class="table-wrap" style="margin-bottom:12px"><table class="tbl"><thead><tr><th>${t('profile')}</th><th>${t('status')}</th><th>${t('visits')}</th><th>${t('sites')}</th><th>${t('cookiesBeforeAfter')}</th><th>${t('consentClicks')}</th><th>${t('errors')}</th></tr></thead><tbody>${r.profiles.map((p) => `<tr><td>${esc(p.name)}</td><td>${t('run_' + p.status)}</td><td>${p.visited}</td><td>${p.sitesDone}</td><td>${p.cookiesBefore ?? '—'} → ${p.cookiesAfter ?? '—'}</td><td>${p.consentClicks}</td><td class="${p.errors ? 'err-t' : ''}">${p.errors}</td></tr>`).join('')}</tbody></table></div>
      <div class="section-title">${t('history')}</div>
      <div class="log">${r.profiles.flatMap((p) => p.history.map((h) => ({ ...h, n: p.name }))).sort((a, b) => b.at - a.at).map((h) => `<div><span class="tm">${new Date(h.at).toLocaleTimeString()}</span><span>${esc(h.n)}</span><span class="ltr">${esc(h.url)}</span><span class="muted">${h.status || ''} · ${h.ms}ms</span></div>`).join('') || '—'}</div>
      <div class="section-title">${t('eventLog')}</div>
      <div class="log">${r.log.slice().reverse().map((l) => `<div class="${l.level}"><span class="tm">${new Date(l.at).toLocaleTimeString()}</span><span>${t('ev_' + l.msg)}</span><span class="muted ltr">${esc(l.url || l.error || '')}</span></div>`).join('')}</div>`
  });
}

// ---------- لوحة الصحة ----------
async function renderDashboard() {
  $('#page-actions').innerHTML = `<button class="btn" id="da-cust">${ic('columns-3')} ${t('customize')}</button><button class="btn" id="da-ref">${ic('refresh-cw', 14)} ${t('refresh')}</button>`;
  $('#da-ref').onclick = renderDashboard;
  const hidden = LS.get('dashHidden', []);
  $('#da-cust').onclick = (e) => {
    const r = e.target.getBoundingClientRect();
    showMenu(r.left, r.bottom + 4, ['kpis', 'traffic', 'sessions', 'errors', 'top', 'cost'].map((w) => ({ icon: hidden.includes(w) ? ic('square') : ic('square-check'), label: t('w_' + w), run: () => { LS.set('dashHidden', hidden.includes(w) ? hidden.filter((x) => x !== w) : [...hidden, w]); renderDashboard(); } })));
  };
  const d = await quiet(call('app.dashboard'));
  if (!d || S.page !== 'dashboard') return;
  const show = (w) => !hidden.includes(w);
  const days = Object.entries(d.traffic.daily);
  const max = Math.max(1, ...days.map(([, v]) => v));
  const cur = S.settings.currency || 'USD';
  const money = (v) => new Intl.NumberFormat(LOCALES[LANG].intl, { style: 'currency', currency: cur }).format(v || 0);
  $('#page').innerHTML = `
    ${show('kpis') ? `<div class="kpis">
      <div class="kpi"><span>${t('browsersRunning')}</span><b>${d.browsers.running} / ${d.browsers.max}</b><div class="meter"><i style="width:${(d.browsers.running / d.browsers.max) * 100}%"></i></div></div>
      <div class="kpi"><span>${t('proxyHealth')}</span><b><span class="ok-t">${d.proxies.healthy}</span> · <span class="${d.proxies.failing ? 'err-t' : ''}">${d.proxies.failing}</span></b><small>${d.proxies.avgLatency ? t('avgLatency', { n: d.proxies.avgLatency }) : t('unchecked') + ': ' + d.proxies.unchecked}</small></div>
      <div class="kpi"><span>${t('errors24h')}</span><b class="${d.errors24h ? 'err-t' : 'ok-t'}">${d.errors24h}</b></div>
      <div class="kpi"><span>${t('appUsage')}</span><b>${d.app.cpuPercent}% · ${fmtBytes(d.app.memBytes)}</b><small>${t('systemMem', { a: fmtBytes(d.system.totalMem - d.system.freeMem), b: fmtBytes(d.system.totalMem) })}</small></div>
      <div class="kpi"><span>${t('dataSize')}</span><b>${fmtBytes(d.app.dataBytes)}</b></div>
      <div class="kpi"><span>${t('localApi')}</span><b class="${d.api.running ? 'ok-t' : 'muted'}">${d.api.running ? t('on') + ' :' + d.api.port : t('off')}</b><small>${d.api.running ? t('apiReqs', { n: d.api.requests, e: d.api.errors }) : ''}</small></div>
      <div class="kpi"><span>${t('lastBackup')}</span><b style="font-size:15px">${d.backups.lastAuto ? timeAgo(d.backups.lastAuto) : (d.backups.autoEnabled ? '—' : t('off'))}</b><small>${d.backups.lastDR ? t('lastDr') + ': ' + (d.backups.lastDR.ok ? '✓' : ic('x')) + ' ' + timeAgo(d.backups.lastDR.at) : ''}</small></div>
    </div>` : ''}
    <div class="cards">
      ${show('traffic') ? `<div class="card"><h3>${ic('trending-up')} ${t('traffic14')}</h3><div class="bars">${days.map(([k, v]) => `<div class="b" style="height:${Math.max(1, (v / max) * 100)}%" data-v="${k.slice(5)} · ${fmtBytes(v)}"></div>`).join('')}</div><div class="bar-labels">${days.map(([k], i) => `<span>${i % 2 ? '' : k.slice(8)}</span>`).join('')}</div>
        <p class="small muted">${t('avg7', { v: fmtBytes(d.traffic.avg7) })} · ${t('forecastMonth', { v: fmtBytes(d.traffic.forecastMonthBytes) })}</p></div>` : ''}
      ${show('cost') ? `<div class="card"><h3>${ic('wallet')} ${t('costForecast')}</h3>${d.traffic.costPerGB ? `<div class="kpi" style="margin-bottom:10px"><span>${t('forecastCost')}</span><b>${money(d.traffic.forecastMonthCost)}</b><small>${t('perGb', { v: money(d.traffic.costPerGB) })}</small></div>
        <div class="list">${d.byFolder.sort((a, b) => b.bytes - a.bytes).map((f) => `<div class="li"><span>${ic('folder')} ${esc(f.folderId ? folderName(f.folderId) : t('noFolder'))}</span><span class="spacer"></span><span class="muted small">${fmtBytes(f.bytes)}</span><b>${money(f.cost)}</b></div>`).join('')}</div>` : `<p class="muted small">${t('setCostHint')}</p><button class="btn sm" id="da-cost">${t('setCost')}</button>`}</div>` : ''}
      ${show('sessions') ? `<div class="card"><h3>${ic('monitor')} ${t('liveSessions')}</h3>${d.browsers.list.length ? `<div class="list">${d.browsers.list.map((b) => `<div class="li" data-sess="${b.id}"><span class="dot live"></span><b>${esc(b.name)}</b><span class="muted small">${fmtDur(b.uptime)} · ${fmtBytes(b.traffic.total)} · ${esc(b.engine.name)} ${esc(b.engine.version || '')}${b.geo ? ' · ' + esc(b.geo.ip) : ''}</span><span class="spacer"></span><button class="btn xs" data-met>${t('resources')}</button></div><div class="small muted" id="met-${b.id}"></div>`).join('')}</div>` : `<p class="muted">${t('noneRunning')}</p>`}</div>` : ''}
      ${show('errors') ? `<div class="card"><h3>${ic('stethoscope')} ${t('diagnostics')}</h3>${d.recentErrors.length ? `<div class="log">${d.recentErrors.map((a) => `<div class="error"><span class="tm">${fmtDate(a.at)}</span><span>${esc(actionLabel(a.action))}</span><span>${esc((P(a.profileId) || {}).name || '')}</span><span class="muted">${esc(errText(a.detail && a.detail.error || ''))}</span></div>`).join('')}</div>` : `<p class="ok-t">✓ ${t('noErrors')}</p>`}</div>` : ''}
      ${show('top') ? `<div class="card" style="grid-column:1/-1"><h3>${ic('chart-column')} ${t('perProfileUsage')}</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>${t('profile')}</th><th>${t('colTraffic')}</th><th>${t('colRuntime')}</th><th>${t('launches')}</th><th>${t('diskUsage')}</th></tr></thead><tbody>${d.topProfiles.map((p) => `<tr><td>${esc(p.name)}</td><td>${fmtBytes(p.trafficBytes)}</td><td>${fmtDur(p.runSeconds)}</td><td>${p.launches}</td><td>${fmtBytes(p.diskBytes)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    </div>`;
  const c = $('#da-cost'); if (c) c.onclick = () => { S.settingsTab = 'general'; go('settings'); };
  $$('[data-met]').forEach((b) => (b.onclick = async () => {
    const id = b.closest('[data-sess]').dataset.sess;
    const m = await quiet(call('profiles.metrics', id));
    if (m) $('#met-' + id).textContent = t('metricsLine', { tabs: m.tabs, heap: fmtBytes(m.jsHeapBytes), nodes: m.domNodes, up: fmtBytes(m.traffic.up), down: fmtBytes(m.traffic.down) });
  }));
}

// ---------- سجل النشاط ----------
async function renderActivity() {
  $('#page-actions').innerHTML = `<button class="btn" id="ac-csv">${ic('download')} CSV</button>`;
  const all = await quiet(call('audit.list', { limit: 5000 })) || [];
  if (S.page !== 'activity') return;
  const f = S.actFilter || (S.actFilter = { q: '', actor: '', type: '' });
  const types = [...new Set(all.map((a) => a.action.split('.')[0]))].sort();
  const draw = () => {
    const q = f.q.toLowerCase();
    const list = all.filter((a) => (!f.actor || a.actor === f.actor) && (!f.type || a.action.startsWith(f.type + '.')) && (!q || [a.action, actionLabel(a.action), (P(a.profileId) || {}).name, JSON.stringify(a.detail)].join(' ').toLowerCase().includes(q)));
    $('#ac-list').innerHTML = `<div class="table-wrap"><table class="tbl"><colgroup><col style="width:150px"><col style="width:90px"><col style="width:230px"><col style="width:180px"><col></colgroup><thead><tr><th>${t('time')}</th><th>${t('actor')}</th><th>${t('action')}</th><th>${t('profile')}</th><th>${t('details')}</th></tr></thead><tbody>${list.slice(0, 1000).map((a) => `<tr><td class="muted">${fmtDate(a.at)}</td><td><span class="badge">${esc(a.actor)}</span></td><td>${esc(actionLabel(a.action))}</td><td>${esc((P(a.profileId) || {}).name || '')}</td><td class="muted ltr" title="${esc(JSON.stringify(a.detail))}">${esc(detailText(a.detail))}</td></tr>`).join('')}</tbody></table></div><p class="muted small">${t('nEntries', { n: list.length })} · ${t('retentionInfo', { n: S.settings.auditRetentionDays })}</p>`;
    $('#ac-csv').onclick = () => {
      const rows = [['time', 'actor', 'action', 'profile', 'details'], ...list.map((a) => [new Date(a.at).toISOString(), a.actor, a.action, (P(a.profileId) || {}).name || '', JSON.stringify(a.detail || {})])];
      const blob = new Blob([rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'vajra-audit.csv'; a.click();
    };
  };
  $('#page').innerHTML = `<div class="toolbar"><div class="search-box"><span class="muted">${ic('search')}</span><input id="ac-q" type="search" value="${esc(f.q)}" placeholder="${esc(t('filter'))}"></div>
    <select id="ac-actor"><option value="">${t('allActors')}</option>${['app', 'api', 'cookiebot'].map((x) => opt(x, x, f.actor)).join('')}</select>
    <select id="ac-type"><option value="">${t('allActions')}</option>${types.map((x) => opt(x, x, f.type)).join('')}</select></div><div id="ac-list"></div>`;
  $('#ac-q').oninput = debounce((e) => { f.q = e.target.value; draw(); }, 150);
  $('#ac-actor').onchange = (e) => { f.actor = e.target.value; draw(); };
  $('#ac-type').onchange = (e) => { f.type = e.target.value; draw(); };
  draw();
}

// ---------- الإعدادات ----------
const SETTINGS_TABS = [['license', 'setLicense'], ['general', 'setGeneral'], ['defaults', 'setDefaults'], ['statuses', 'setStatuses'], ['engines', 'setEngines'], ['api', 'setApi'], ['backups', 'setBackups'], ['notifications', 'setNotifications'], ['account', 'setAccount']];
function renderSettings() {
  const tab = S.settingsTab || 'general';
  $('#page').innerHTML = `<div class="seg" id="st-tabs" style="margin-bottom:16px">${SETTINGS_TABS.map(([id, k]) => `<button data-v="${id}" class="${id === tab ? 'on' : ''}">${t(k)}</button>`).join('')}</div><div id="st-body" style="max-width:900px"></div>`;
  $('#st-tabs').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) { S.settingsTab = b.dataset.v; renderSettings(); } };
  SETTINGS[tab]($('#st-body'));
}
const saveSettings = async (patch, msg = true) => { const s = await quiet(call('settings.set', patch)); if (s) { S.settings = s; if (msg) toast(t('saved'), 'ok'); } return s; };

const SETTINGS = {
  general(el) {
    const s = S.settings;
    el.innerHTML = `<div class="card">
      <div class="grid2">
        ${field(t('language'), `<select id="sg-lang">${Object.entries(LOCALES).map(([k, v]) => opt(k, v.name, LANG)).join('')}</select>`)}
        ${field(t('theme'), `<select id="sg-theme">${opt('dark', t('themeDark'), THEME)}${opt('light', t('themeLight'), THEME)}${opt('system', t('themeSystem'), THEME)}</select>`)}
        ${field(t('maxConcurrent'), `<input id="sg-max" type="number" min="1" max="200" value="${s.maxConcurrent}">`)}
        ${field(t('costPerGB'), `<input id="sg-cost" type="number" step="0.01" min="0" value="${s.costPerGB || 0}">`)}
        ${field(t('currency'), `<select id="sg-cur">${['USD', 'EUR', 'TND', 'MAD', 'DZD', 'EGP', 'SAR', 'AED', 'GBP'].map((c) => opt(c, c, s.currency)).join('')}</select>`)}
        ${field(t('auditRetention'), `<input id="sg-ret" type="number" min="1" max="3650" value="${s.auditRetentionDays}">`)}
        ${field(t('trashRetention'), `<input id="sg-trash" type="number" min="1" max="365" value="${s.trashRetentionDays}">`)}
      </div>
      <label class="check"><input type="checkbox" id="sg-compact" ${document.body.classList.contains('compact') ? 'checked' : ''}> ${t('focusMode')}</label>
      <div class="row" style="margin-top:14px"><button class="btn primary" id="sg-save">${t('save')}</button><span class="spacer"></span><button class="btn" id="sg-dir">${ic('folder-open')} ${t('openDataDir')}</button></div>
    </div>`;
    $('#sg-lang').onchange = (e) => changeLang(e.target.value);
    $('#sg-theme').onchange = (e) => applyTheme(e.target.value);
    $('#sg-compact').onchange = (e) => { document.body.classList.toggle('compact', e.target.checked); LS.set('compact', e.target.checked); };
    $('#sg-dir').onclick = () => quiet(call('app.openDataDir'));
    $('#sg-save').onclick = () => saveSettings({ maxConcurrent: +$('#sg-max').value || 20, costPerGB: +$('#sg-cost').value || 0, currency: $('#sg-cur').value, auditRetentionDays: +$('#sg-ret').value || 90, trashRetentionDays: +$('#sg-trash').value || 30 });
  },

  defaults(el) {
    const d = S.defaults;
    el.innerHTML = `<div class="card"><h3>${t('setDefaults')}</h3><p class="muted small">${t('defaultsHint')}</p>
      <div class="grid2">
        ${field(t('os'), `<select id="sd-os">${Object.entries(OS_LABEL).map(([k, v]) => opt(k, v, d.os)).join('')}</select>`)}
        ${field(t('engine'), `<select id="sd-engine">${opt('auto', t('autoEngine'), d.engine)}${S.engines.map((e) => opt(e.id, `${e.name} ${e.version || ''}`, d.engine)).join('')}</select>`)}
        ${field(t('startUrl'), `<input id="sd-url" class="ltr" value="${esc(d.startUrl || '')}">`)}
        ${field(t('defaultProxy'), `<select id="sd-proxy"><option value="">${t('noProxy')}</option>${S.proxies.map((x) => opt(x.id, x.name, d.proxyId)).join('')}</select>`)}
        ${field(t('tzMode'), `<select id="sd-tz">${opt('auto', t('autoFromIp'), d.timezoneMode)}${opt('manual', t('manual'), d.timezoneMode)}</select>`)}
        ${field(t('langMode'), `<select id="sd-lang">${opt('auto', t('autoFromIp'), d.languageMode)}${opt('manual', t('manual'), d.languageMode)}</select>`)}
        ${field('WebRTC', `<select id="sd-rtc">${['proxy', 'disabled', 'real'].map((v) => opt(v, t('rtc_' + v), d.webrtc)).join('')}</select>`)}
        ${field(t('geolocation'), `<select id="sd-geo">${['prompt', 'allow', 'block'].map((v) => opt(v, t('geo_' + v), d.geolocationMode)).join('')}</select>`)}
      </div>
      <label class="check"><input type="checkbox" id="sd-img" ${d.blockImages ? 'checked' : ''}> ${t('blockImages')} <span class="muted small">(${t('saveBandwidth')})</span></label><br>
      <label class="check"><input type="checkbox" id="sd-restore" ${d.restoreSession !== false ? 'checked' : ''}> ${t('restoreSession')}</label>
      <div class="row" style="margin-top:14px"><button class="btn primary" id="sd-save">${t('save')}</button><button class="btn" id="sd-reset">${t('reset')}</button><span class="spacer"></span><button class="btn" id="sd-tpl">${ic('plus', 15)} ${t('saveAsTemplate')}</button></div></div>
      <div class="card" style="margin-top:14px"><h3>${t('templates')}</h3>${S.templates.length ? `<div class="list">${S.templates.map((x) => `<div class="li"><b>${esc(x.name)}</b><span class="muted small">${esc(OS_LABEL[x.config.os] || '')} · ${esc(x.config.startUrl || '')}</span><span class="spacer"></span><button class="btn xs danger" data-tpl-del="${x.id}">${ic('x')}</button></div>`).join('')}</div>` : `<p class="muted">${t('noTemplates')}</p>`}</div>`;
    const read = () => ({ os: $('#sd-os').value, engine: $('#sd-engine').value, startUrl: $('#sd-url').value.trim(), proxyId: $('#sd-proxy').value || null, timezoneMode: $('#sd-tz').value, languageMode: $('#sd-lang').value, webrtc: $('#sd-rtc').value, geolocationMode: $('#sd-geo').value, blockImages: $('#sd-img').checked, restoreSession: $('#sd-restore').checked });
    $('#sd-save').onclick = async () => { const r = await quiet(call('defaults.set', read())); if (r) { S.defaults = r; toast(t('saved'), 'ok'); } };
    $('#sd-reset').onclick = async () => { const r = await quiet(call('defaults.reset')); if (r) { S.defaults = r; SETTINGS.defaults(el); toast(t('resetDone'), 'ok'); } };
    $('#sd-tpl').onclick = async () => { const n = await promptBox(t('saveAsTemplate'), { placeholder: t('templateName') }); if (n) { await quiet(call('templates.save', n, read())); await reload(['templates']); SETTINGS.defaults(el); } };
    el.querySelectorAll('[data-tpl-del]').forEach((b) => (b.onclick = async () => { await quiet(call('templates.remove', b.dataset.tplDel)); await reload(['templates']); SETTINGS.defaults(el); }));
  },

  statuses(el) {
    const list = JSON.parse(JSON.stringify(S.statuses));
    const draw = () => {
      el.innerHTML = `<div class="card"><h3>${t('setStatuses')}</h3><div class="list">${list.map((s, i) => `<div class="li"><input type="color" value="${esc(s.color)}" data-i="${i}" data-k="color" style="width:36px;height:30px;padding:0;border:0;background:none"><input value="${esc(s.name)}" data-i="${i}" data-k="name" class="grow"><span class="muted small mono">${esc(s.id)}</span><button class="btn xs danger" data-del="${i}">${ic('x')}</button></div>`).join('')}</div>
        <div class="row" style="margin-top:12px"><button class="btn" id="ss-add">${ic('plus', 15)} ${t('addStatus')}</button><span class="spacer"></span><button class="btn primary" id="ss-save">${t('save')}</button></div></div>`;
      el.querySelectorAll('[data-k]').forEach((x) => (x.oninput = () => { list[+x.dataset.i][x.dataset.k] = x.value; }));
      el.querySelectorAll('[data-del]').forEach((x) => (x.onclick = () => { list.splice(+x.dataset.del, 1); draw(); }));
      $('#ss-add').onclick = () => { list.push({ id: 's' + Date.now().toString(36), name: t('newStatus'), color: '#4da3ff' }); draw(); };
      $('#ss-save').onclick = async () => { const r = await quiet(call('statuses.set', list)); if (r) { S.statuses = r; toast(t('saved'), 'ok'); } };
    };
    draw();
  },

  async engines(el) {
    const draw = (list) => {
      el.innerHTML = `<div class="card"><h3>${t('setEngines')}<span class="spacer"></span><button class="btn sm" id="en-ref">${ic('refresh-cw', 14)} ${t('refresh')}</button></h3>
        ${list.length ? `<div class="list">${list.map((e) => `<div class="li" data-eng="${e.id}"><b>${esc(e.name)}</b><span class="badge">${esc(e.channel)}</span><span class="mono">${esc(e.version || '?')}</span>${e.compatible ? '<span class="badge ok">✓</span>' : `<span class="badge err">${t('incompatible')}</span>`}${e.extensionsSupported ? '' : `<span class="badge warn">${t('noExtSupport')}</span>`}<span class="spacer"></span><span class="small" id="dg-${e.id}">${e.diagnostics ? (e.diagnostics.ok ? `<span class="ok-t">✓ ${e.diagnostics.startupMs}ms</span>` : `<span class="err-t">✕ ${esc(e.diagnostics.error || '')}</span>`) : ''}</span><button class="btn xs" data-diag>${ic('stethoscope')} ${t('diagnose')}</button></div>`).join('')}</div>` : `<div class="hint warn">${t('noEngines')}</div>`}
        <div class="section-title">${t('bundledChromium')}</div>
        <p class="muted small">${t('bundledHint')}</p>
        <div class="row"><button class="btn" id="en-dl">${ic('download')} ${t('downloadChromium')}</button><span id="en-prog" class="small muted"></span></div>
        <div class="section-title">${ic('compass', 15)} Safari (WebKit)</div>
        <p class="muted small">${t('safariHint')}</p>
        <div class="row">${list.some((e) => e.id === 'webkit') ? `<span class="badge ok">✓ ${t('safariInstalled')}</span>` : `<button class="btn primary" id="en-dl-wk">${ic('download')} ${t('safariInstall')}</button>`}<span id="en-prog-webkit" class="small muted"></span></div></div>`;
      $('#en-ref').onclick = async () => { const l = await quiet(call('engines.list', true)); if (l) { S.engines = l; draw(l); } };
      el.querySelectorAll('[data-diag]').forEach((b) => (b.onclick = async () => {
        const id = b.closest('[data-eng]').dataset.eng;
        $('#dg-' + id).textContent = '…';
        const r = await quiet(call('engines.verify', id));
        $('#dg-' + id).innerHTML = r ? (r.ok ? `<span class="ok-t">✓ ${r.startupMs}ms · ${esc(r.cdpVersion)}</span>` : `<span class="err-t">✕ ${esc(r.error)}</span>`) : '';
      }));
      const wk = $('#en-dl-wk');
      if (wk) wk.onclick = async () => {
        wk.disabled = true;
        const l = await quiet(call('engines.download', 'webkit'));
        wk.disabled = false;
        if (l) { S.engines = l; draw(l); toast(t('downloadDone'), 'ok'); }
      };
      $('#en-dl').onclick = async () => {
        $('#en-dl').disabled = true;
        const l = await quiet(call('engines.download'));
        $('#en-dl').disabled = false;
        if (l) { S.engines = l; draw(l); toast(t('downloadDone'), 'ok'); }
      };
    };
    draw(S.engines);
  },

  async api(el) {
    const s = S.settings;
    const st = await quiet(call('api.status')) || {};
    el.innerHTML = `<div class="card"><h3>${ic('plug')} ${t('localApi')} <span class="spacer"></span><span class="badge ${st.running ? 'ok' : ''}">${st.running ? t('on') : t('off')}</span></h3>
      <label class="check"><input type="checkbox" id="sa-on" ${s.apiEnabled ? 'checked' : ''}> ${t('enableApi')}</label>
      <div class="grid2" style="margin-top:10px">
        ${field(t('port'), `<input id="sa-port" type="number" value="${s.apiPort}">`)}
        ${field(t('token'), `<div class="row"><input id="sa-token" type="password" class="mono grow" readonly value="${esc(s.apiToken)}"><button class="icon-btn" id="sa-show">${ic('eye')}</button><button class="icon-btn" id="sa-copy">${ic('copy', 14)}</button></div>`)}
      </div>
      <div class="row"><button class="btn primary" id="sa-save">${t('save')}</button><button class="btn" id="sa-new">${ic('refresh-cw', 14)} ${t('newToken')}</button><span class="spacer"></span><button class="btn" id="sa-docs">${ic('book-open')} OpenAPI</button></div>
      <p class="muted small">${t('apiHint')}</p>
      <div class="section-title">${t('example')}</div>
      <textarea readonly rows="6" class="mono">curl -X POST http://127.0.0.1:${s.apiPort}/browser/start-profile \\
  -H "Authorization: Bearer &lt;TOKEN&gt;" -H "Content-Type: application/json" \\
  -d '{"profileId":"&lt;PROFILE_ID&gt;"}'
# → {"status":"success","wsUrl":"ws://127.0.0.1:…/devtools/browser/…"}</textarea>
      <p class="muted small">${st.running ? t('apiReqs', { n: st.requests, e: st.errors }) : ''}</p></div>`;
    $('#sa-show').onclick = () => { const i = $('#sa-token'); i.type = i.type === 'password' ? 'text' : 'password'; };
    $('#sa-copy').onclick = () => { navigator.clipboard.writeText(s.apiToken); toast(t('copied'), 'ok'); };
    $('#sa-save').onclick = async () => { if (await saveSettings({ apiEnabled: $('#sa-on').checked, apiPort: +$('#sa-port').value || 36912 })) SETTINGS.api(el); };
    $('#sa-new').onclick = async () => { if (await confirmBox(t('confirmNewToken'))) { const tok = await quiet(call('settings.newApiToken')); if (tok) { S.settings.apiToken = tok; SETTINGS.api(el); } } };
    $('#sa-docs').onclick = () => { if (!S.settings.apiEnabled) return toast(t('apiDisabledHint'), 'err'); quiet(call('api.openDocs')); };
  },

  async backups(el) {
    const ab = S.settings.autoBackup;
    const list = await quiet(call('backups.list')) || [];
    el.innerHTML = `<div class="card"><h3>${ic('shield-check')} ${t('autoBackup')}</h3>
      <label class="check"><input type="checkbox" id="sb-on" ${ab.enabled ? 'checked' : ''}> ${t('enableAutoBackup')}</label>
      <div class="grid3" style="margin-top:10px">
        ${field(t('everyHours'), `<input id="sb-h" type="number" min="1" value="${ab.everyHours}">`)}
        ${field(t('keepLast'), `<input id="sb-k" type="number" min="1" value="${ab.keep}">`)}
        ${field(t('passphrase'), `<input id="sb-p" type="password" value="${esc(ab.passphrase)}" placeholder="≥ 8">`)}
      </div>
      <p class="muted small">${t('backupHint')}</p>
      <div class="row"><button class="btn primary" id="sb-save">${t('save')}</button><button class="btn" id="sb-now">${ic('refresh-cw', 14)} ${t('backupNow')}</button></div></div>
      <div class="card" style="margin-top:14px"><h3>${t('backupFiles')}</h3>
      ${list.length ? `<div class="list">${list.map((b) => `<div class="li" data-bk="${esc(b.file)}"><b class="mono">${esc(b.name)}</b><span class="muted small">${fmtDate(b.createdAt)} · ${fmtBytes(b.size)}</span><span class="spacer"></span><span class="small" data-drres></span><button class="btn xs" data-dr>${ic('flask-conical')} ${t('drTest')}</button><button class="btn xs" data-rev>${ic('folder-open')}</button></div>`).join('')}</div>` : `<p class="muted">${t('noBackups')}</p>`}
      <p class="muted small">${t('drHint')}</p></div>
      <div class="card" style="margin-top:14px"><h3>${t('exportImport')}</h3><div class="row"><button class="btn" id="sb-exp">${ic('download')} ${t('exportAll')}</button><button class="btn" id="sb-imp">${ic('upload')} ${t('importProfiles')}</button></div></div>`;
    $('#sb-save').onclick = async () => {
      const p = $('#sb-p').value;
      if ($('#sb-on').checked && p.length < 8) return toast(t('ERR_WEAK_PASSPHRASE'), 'err');
      await saveSettings({ autoBackup: { enabled: $('#sb-on').checked, everyHours: +$('#sb-h').value || 24, keep: +$('#sb-k').value || 7, passphrase: p } });
    };
    $('#sb-now').onclick = async () => { const r = await quiet(call('backups.runNow')); if (r) { toast(t('backupDone', { n: r.profiles, s: fmtBytes(r.size) }), 'ok'); SETTINGS.backups(el); } };
    el.querySelectorAll('[data-dr]').forEach((b) => (b.onclick = async () => {
      const row = b.closest('[data-bk]');
      const res = row.querySelector('[data-drres]');
      res.textContent = '…';
      const r = await quiet(call('backups.drTest', row.dataset.bk));
      res.innerHTML = r ? (r.ok ? `<span class="ok-t">✓ ${t('drOk', { n: r.profiles.length, ms: r.durationMs })}</span>` : `<span class="err-t">✕ ${esc(errText(r.error || 'ERR_DR_MISMATCH'))}</span>`) : '';
    }));
    el.querySelectorAll('[data-rev]').forEach((b) => (b.onclick = () => quiet(call('backups.reveal', b.closest('[data-bk]').dataset.bk))));
    $('#sb-exp').onclick = () => exportProfiles(S.profiles.filter((p) => !p.deletedAt && p.state !== 'running').map((p) => p.id));
    $('#sb-imp').onclick = importProfiles;
  },

  notifications(el) {
    const n = S.settings.notifications;
    el.innerHTML = `<div class="card"><h3>${ic('bell')} ${t('setNotifications')}</h3>${['crash', 'proxyFail', 'botDone'].map((k) => `<label class="check"><input type="checkbox" data-n="${k}" ${n[k] ? 'checked' : ''}> ${t('notif_' + k)}</label><br>`).join('')}<button class="btn primary" id="sn-save" style="margin-top:10px">${t('save')}</button></div>`;
    $('#sn-save').onclick = () => { const o = {}; el.querySelectorAll('[data-n]').forEach((c) => (o[c.dataset.n] = c.checked)); saveSettings({ notifications: o }); };
  },

  async license(el) {
    const st = await quiet(call('license.status'));
    if (!st) return;
    const exp = st.expiresAt ? fmtDate(st.expiresAt) : t('lifetime');
    el.innerHTML = `<div class="card"><h3>${ic('key-round')} ${t('setLicense')} <span class="spacer"></span><span class="badge ${st.state === 'active' ? 'ok' : 'err'}">${t('lic_' + st.state)}</span></h3>
      <div class="grid2">
        ${field(t('licenseKey'), `<input readonly class="mono" value="${esc(st.key || '')}">`)}
        ${field(t('customer'), `<input readonly value="${esc(st.customer || '—')}">`)}
        ${field(t('plan'), `<input readonly value="${esc(st.plan === 'owner' ? t('planOwner') : (st.plan || ''))}">`)}
        ${field(t('expires'), `<input readonly value="${esc(exp)}">`)}
        ${field(t('devices'), `<input readonly value="${st.devicesUsed || 0} / ${st.maxDevices || 2}">`)}
        ${field(t('lastCheck'), `<input readonly value="${esc(st.lastCheckAt ? timeAgo(st.lastCheckAt) : '—')}">`)}
      </div>
      ${field(t('thisDevice'), `<div class="row"><span class="device-chip">${esc(st.deviceId)}</span><span class="muted small">${esc(st.deviceName)}</span></div>`)}
      <p class="muted small">${t('licenseHint', { n: st.maxDevices || 2 })}</p>
      <div class="row"><button class="btn" id="lc-ref">${ic('refresh-cw', 14)} ${t('checkNow')}</button><span class="spacer"></span><button class="btn danger" id="lc-deact">${t('deactivateDevice')}</button></div></div>`;
    $('#lc-ref').onclick = async () => { const r = await quiet(call('license.refresh')); if (r) { toast(t('lic_' + r.state), r.state === 'active' ? 'ok' : 'err'); if (r.state !== 'active') showGate(); else SETTINGS.license(el); } };
    $('#lc-deact').onclick = async () => { if (await confirmBox(t('confirmDeactivate'), { danger: true })) { await quiet(call('license.deactivate')); showGate(); } };
  },

  account(el) {
    el.innerHTML = `<div class="card"><h3>${ic('cloud')} ${t('cloudFeatures')}</h3><p class="muted">${t('cloudIntro')}</p>
      <div class="list">${['cloudSync', 'cloudBrowser', 'cloudAndroid', 'teams', 'signin', 'billing', 'marketplace', 'proxyDevices', 'ai'].map((k) => `<div class="li"><b>${t('cf_' + k)}</b><span class="spacer"></span><span class="badge warn">${t('blockedInfra')}</span></div>`).join('')}</div>
      <p class="muted small" style="margin-top:12px">${t('cloudOutro')}</p></div>`;
  }
};

// ---------- لوحة الأوامر (Ctrl+K) ----------
function openPalette() {
  if ($('.palette')) return;
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="palette"><input id="pl-q" placeholder="${esc(t('paletteHint'))}" autocomplete="off"><div class="res" id="pl-res"></div></div>`;
  ov._close = () => ov.remove();
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) ov.remove(); });
  $('#layer').appendChild(ov);
  const actions = [
    ...PAGES.map(([id, ico, k]) => ({ ico, label: t('goTo') + ' ' + t(k), kind: t('page'), run: () => go(id) })),
    { ico: ic('plus'), label: t('newProfile'), kind: t('action'), run: () => openEditor() },
    { ico: ic('plus'), label: t('addProxy'), kind: t('action'), run: () => openProxyEditor() },
    { ico: ic('zap'), label: t('checkAll'), kind: t('action'), run: checkAllProxies },
    { ico: ic('square'), label: t('stopAll'), kind: t('action'), run: async () => { await quiet(call('profiles.stopMany', S.profiles.filter((p) => p.state === 'running').map((p) => p.id))); reload(['profiles']); } },
    { ico: ic('octagon-x'), label: t('emergencyStop'), kind: t('action'), run: async () => { S.sync = await quiet(call('sync.stop', true)) || S.sync; toast(t('ev_SYNC_EMERGENCY_STOP'), 'err'); } },
    { ico: ic('shield-check'), label: t('backupNow'), kind: t('action'), run: async () => { const r = await quiet(call('backups.runNow')); if (r) toast(t('backupDone', { n: r.profiles, s: fmtBytes(r.size) }), 'ok'); } },
    { ico: ic('upload'), label: t('importProfiles'), kind: t('action'), run: importProfiles },
    { ico: ic('columns-3'), label: t('focusMode'), kind: t('action'), run: () => $('#btn-collapse').click() }
  ];
  let idx = 0, items = [];
  const draw = () => {
    const q = $('#pl-q').value.trim().toLowerCase();
    const prof = S.profiles.filter((p) => !p.deletedAt && (!q || [p.name, p.notes, p.tags.join(' '), proxyLabel(p), p.id].join(' ').toLowerCase().includes(q))).slice(0, 8)
      .flatMap((p) => [
        { ico: ic('app-window'), label: p.name, kind: t('profile') + (p.state === 'running' ? ic('activity') : ''), run: () => openEditor(p) },
        ...(q ? [{ ico: p.state === 'running' ? ic('square') : ic('play'), label: (p.state === 'running' ? t('stop') : t('start')) + ' — ' + p.name, kind: t('action'), run: () => profileAction(p, p.state === 'running' ? 'stop' : 'launch') }] : [])
      ]);
    const px = q ? S.proxies.filter((x) => [x.name, x.host, x.lastCheck && x.lastCheck.ip].join(' ').toLowerCase().includes(q)).slice(0, 5).map((x) => ({ ico: ic('globe'), label: x.name, kind: t('proxy'), run: () => { go('proxies'); openProxyEditor(x); } })) : [];
    const fo = q ? S.folders.filter((f) => f.name.toLowerCase().includes(q)).map((f) => ({ ico: ic('folder'), label: f.name, kind: t('folder'), run: () => { S.filter.nav = 'folder:' + f.id; go('profiles'); } })) : [];
    const tg = q ? [...new Set(S.profiles.flatMap((p) => p.tags))].filter((x) => x.toLowerCase().includes(q)).map((x) => ({ ico: '#', label: x, kind: t('tag'), run: () => { S.filter.tag = x; go('profiles'); } })) : [];
    const ac = actions.filter((a) => !q || a.label.toLowerCase().includes(q));
    items = [...prof, ...px, ...fo, ...tg, ...ac].slice(0, 40);
    idx = Math.min(idx, Math.max(0, items.length - 1));
    $('#pl-res').innerHTML = items.map((it, i) => `<div class="it ${i === idx ? 'on' : ''}" data-i="${i}"><span>${it.ico}</span><span>${esc(it.label)}</span><small>${esc(it.kind)}</small></div>`).join('') || `<div class="it muted">${t('noResults')}</div>`;
  };
  const run = (i) => { const it = items[i]; if (!it) return; ov.remove(); it.run(); };
  $('#pl-q').oninput = () => { idx = 0; draw(); };
  $('#pl-q').onkeydown = (e) => {
    if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); }
    if (e.key === 'Enter') run(idx);
  };
  $('#pl-res').onclick = (e) => { const it = e.target.closest('[data-i]'); if (it) run(+it.dataset.i); };
  draw();
  $('#pl-q').focus();
}
$('#btn-palette').onclick = openPalette;

// ---------- الإشعارات داخل التطبيق ----------
function pushNotif(level, text) {
  S.notifications.unshift({ at: Date.now(), level, text });
  S.notifications = S.notifications.slice(0, 50);
  $('#bell-dot').classList.remove('hidden');
}
$('#btn-bell').onclick = () => {
  if ($('.notif-panel')) return $('.notif-panel').remove();
  $('#bell-dot').classList.add('hidden');
  const el = document.createElement('div');
  el.className = 'notif-panel';
  el.innerHTML = S.notifications.length ? S.notifications.map((n) => `<div class="n"><span class="${n.level === 'error' ? 'err-t' : n.level === 'warn' ? 'warn-t' : 'muted'}">${ic('activity')}</span><div><div>${esc(n.text)}</div><div class="muted small">${timeAgo(n.at)}</div></div></div>`).join('') : `<div class="n muted">${t('noNotifications')}</div>`;
  document.body.appendChild(el);
};

// ---------- التحديثات ----------
function renderUpdate() {
  const u = S.appInfo.update || {};
  const v = t('version', { v: S.appInfo.version });
  let txt = v;
  if (u.state === 'checking') txt = t('updChecking');
  else if (u.state === 'latest') txt = `${v} · ${t('updLatest')}`;
  else if (u.state === 'downloading') txt = t('updDownloading', { v: u.version, p: u.percent || 0 });
  else if (u.state === 'ready') txt = t('updReady', { v: u.version });
  else if (u.state === 'error') txt = `${v} · ${t('updError')}`;
  $('#upd-text').textContent = txt;
  $('#upd-bar').classList.toggle('hidden', u.state !== 'downloading');
  $('#upd-fill').style.width = (u.percent || 0) + '%';
  $('#upd-install').classList.toggle('hidden', u.state !== 'ready');
  $('#upd-check').classList.toggle('hidden', !S.appInfo.packaged || ['downloading', 'ready', 'checking'].includes(u.state));
}
$('#upd-check').onclick = () => quiet(call('app.checkUpdate'));
$('#upd-install').onclick = () => quiet(call('app.installUpdate'));

// ---------- أحداث من العملية الرئيسية ----------
const softReload = debounce(() => reload(['profiles', 'proxies']), 250);
window.ml.onStatus((id, status) => {
  const p = P(id);
  if (p) { p.state = status === 'crashed' ? 'stopped' : status; if (S.page === 'profiles') renderTable(); renderNav(); }
  if (status !== 'launching') softReload();
});
window.ml.onEvent((e) => {
  const name = (P(e.profileId) || {}).name || '';
  if (e.type === 'crash') { pushNotif('error', t('notifCrash', { n: name })); toast(t('notifCrash', { n: name }), 'err'); }
  else if (e.type === 'page-crash') pushNotif('warn', t('notifPageCrash', { n: name }));
  else if (e.type === 'proxy-error') pushNotif('warn', `${name}: ${errText(e.message)}`);
  else if (e.type === 'warn') { pushNotif('warn', `${name}: ${t('w_' + e.code)}`); if (e.code === 'EXT_UNSUPPORTED_ENGINE') toast(t('w_' + e.code), 'err'); }
});
window.ml.onSync((s) => { S.sync = s; if (S.page === 'sync') renderSync(); });
const botRedraw = debounce(() => { if (S.page === 'bot') loadRuns(); }, 400);
window.ml.onBot((r) => { if (['done', 'done-with-errors', 'stopped', 'error'].includes(r.status)) pushNotif(r.status === 'done' ? 'info' : 'warn', t('notifBot', { s: t('run_' + r.status) })); botRedraw(); });
window.ml.onUpdate((u) => { S.appInfo.update = u; renderUpdate(); });
window.ml.onEngineDownload((d) => { const el = $(d.browser === 'webkit' ? '#en-prog-webkit' : '#en-prog') || $('#ed-wk-prog'); if (el) el.textContent = d.pct != null ? d.pct + '%' : d.line || ''; });

function changeLang(l) { setLang(l); if (licensed) { quiet(call('settings.set', { lang: l })); render(); } else showGate(); renderUpdate(); }
$('#lang-select').onchange = (e) => changeLang(e.target.value);
$$('[data-theme-set]').forEach((b) => (b.onclick = () => applyTheme(b.dataset.themeSet)));

// ---------- شاشة التفعيل ----------
let licensed = false;
function showGate(st) {
  licensed = false;
  const g = $('#gate');
  g.classList.remove('hidden');
  const draw = async (status) => {
    status = status || await window.ml.call('license.status').then((r) => r.data).catch(() => null) || {};
    const reason = status.state && status.state !== 'none' ? t('lic_' + status.state) : '';
    g.innerHTML = `<div class="gate-card">
      <svg class="logo-big" id="gk-logo" viewBox="0 0 32 32"><defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f7bff"/><stop offset="1" stop-color="#5ac8fa"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g2)"/><path d="M9.5 10.5h13M16 10.5v11.5" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/><circle cx="16" cy="22.2" r="1.2" fill="#fff"/></svg>
      <h2>${t('activateTitle')}</h2>
      <p class="sub">${t('activateSub')}</p>
      <input id="gk" class="key-input" placeholder="TRL-XXXX-XXXX-XXXX-XXXX" value="${esc(status.revokedKey || '')}" autocomplete="off" spellcheck="false">
      <button class="btn primary" id="gk-ok">${t('activate')}</button>
      <div class="err" id="gk-err">${esc(reason)}</div>
      <div class="owner-box hidden" id="gk-owner"><div class="owner-h">${ic('key-round', 15)} ${t('ownerTitle')}</div>
        <div class="row"><input id="gk-pass" type="password" placeholder="${esc(t('ownerPass'))}" autocomplete="current-password"><button class="btn" id="gk-pass-ok">${ic('log-in', 15)} ${t('ownerBtn')}</button></div></div>
      <div class="gate-foot"><a id="gk-buy">${t('buyKey')}</a><span>${t('thisDevice')}: <span class="device-chip">${esc((status.deviceId || '').slice(0, 12))}</span></span></div>
      <div class="gate-foot"><select id="gk-lang">${Object.entries(LOCALES).map(([k, v]) => opt(k, v.name, LANG)).join('')}</select><div class="theme-switch">${['light', 'system', 'dark'].map((m, i) => `<button data-theme-set="${m}" class="${THEME === m ? 'active' : ''}">${THEME_ICONS[i]}</button>`).join('')}</div></div>
    </div>`;
    const go = async () => {
      const btn = $('#gk-ok'); btn.disabled = true; btn.textContent = t('activating') + '…';
      const r = await window.ml.call('license.activate', $('#gk').value);
      if (r.ok && r.data.state === 'active') { hideGate(); toast(t('activated'), 'ok'); }
      else { $('#gk-err').textContent = r.ok ? t('lic_' + r.data.state) : errText(r.error); btn.disabled = false; btn.textContent = t('activate'); }
    };
    $('#gk-ok').onclick = go;
    // الدخول المخفي للمدير: 5 نقرات سريعة على الشعار أو Ctrl+Shift+Alt+A
    const ownerBox = $('#gk-owner');
    const openOwner = () => { ownerBox.classList.remove('hidden'); setTimeout(() => $('#gk-pass').focus(), 30); };
    let taps = [];
    $('#gk-logo').onclick = () => { const n = Date.now(); taps = taps.filter((x) => n - x < 2000); taps.push(n); if (taps.length >= 5) { taps = []; openOwner(); } };
    window.__gateOwner = openOwner;
    if (!window.__gateKeys) { window.__gateKeys = true; document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyA' && !$('#gate').classList.contains('hidden') && window.__gateOwner) { e.preventDefault(); window.__gateOwner(); } }); }
    const ownerGo = async () => {
      const b = $('#gk-pass-ok'); b.disabled = true;
      const r = await window.ml.call('license.owner', $('#gk-pass').value);
      if (r.ok && r.data.state === 'active') { hideGate(); toast(t('ownerWelcome'), 'ok'); }
      else { $('#gk-err').textContent = r.ok ? t('lic_' + r.data.state) : errText(r.error); $('#gk-pass').value = ''; b.disabled = false; }
    };
    $('#gk-pass-ok').onclick = ownerGo;
    $('#gk-pass').onkeydown = (e) => { if (e.key === 'Enter') ownerGo(); };
    $('#gk').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $('#gk-buy').onclick = () => window.ml.call('license.openBuy');
    $('#gk-lang').onchange = (e) => { setLang(e.target.value); draw(status); };
    g.querySelectorAll('[data-theme-set]').forEach((b) => (b.onclick = () => { applyTheme(b.dataset.themeSet); draw(status); }));
    setTimeout(() => { const i = $('#gk'); if (i) i.focus(); }, 50);
  };
  draw(st && st.state ? st : null);
}
async function hideGate() {
  $('#gate').classList.add('hidden');
  if (licensed) return;
  licensed = true;
  try { await bootstrap(); } catch { return; }
  applyStaticI18n();
  render();
  renderUpdate();
}
window.ml.onLicense((st) => { if (st.state === 'active') hideGate(); else { closeTop(); showGate(st); } });

// ---------- البدء ----------
(async () => {
  applyStaticI18n();
  const info = await window.ml.call('app.info');
  if (info.ok) S.appInfo = info.data;
  renderUpdate();
  const st = await window.ml.call('license.status');
  if (!st.ok || st.data.state !== 'active') return showGate(st.ok ? st.data : null);
  await hideGate();
  if (S.settings.lang && S.settings.lang !== LANG && !LS.get('langSet', false)) { setLang(S.settings.lang); render(); }
  setInterval(() => { if (S.page === 'profiles') renderTable(); }, 60000);
})();

// زر «بروفايل جديد» في الشريط الجانبي (مثل Add profile)
$('#sb-new').onclick = () => { if (S.page !== 'profiles') go('profiles'); openEditor(); };
