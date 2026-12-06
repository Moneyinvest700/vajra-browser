// الإشارات المرجعية: تحليل الصيغ وكتابتها في ملف Bookmarks الخاص بكروم قبل التشغيل
// Bookmarks: parse "folder::name::url" | "name::url" | "url", write into Chrome's Bookmarks file.
const fs = require('fs');
const path = require('path');

const MANAGED = 'Vajra Browser';

function normUrl(u) {
  u = String(u || '').trim();
  if (!u) return null;
  if (!/^[a-z][\w+.-]*:/i.test(u)) u = 'https://' + u;
  try { return new URL(u).href; } catch { return null; }
}

function parseBookmarks(text) {
  const ok = [], bad = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const l = line.trim();
    if (!l || l.startsWith('#')) return;
    const parts = l.split('::').map((x) => x.trim());
    let folder = '', name, url;
    if (parts.length >= 3) { [folder, name] = parts; url = parts.slice(2).join('::'); }
    else if (parts.length === 2) { [name, url] = parts; }
    else { url = parts[0]; }
    const href = normUrl(url);
    if (!href) { bad.push({ line: i + 1, text: l }); return; }
    if (!name) { try { name = new URL(href).hostname.replace(/^www\./, ''); } catch { name = href; } }
    ok.push({ folder, name, url: href });
  });
  return { ok, bad };
}

function formatBookmarks(list) {
  return list.map((b) => (b.folder ? `${b.folder}::${b.name}::${b.url}` : `${b.name}::${b.url}`)).join('\n');
}

// تصدير بصيغة HTML القياسية (Netscape) — تقبلها كل المتصفحات
function toNetscapeHTML(list) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const groups = {};
  for (const b of list) (groups[b.folder || ''] = groups[b.folder || ''] || []).push(b);
  let out = '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n';
  for (const [f, items] of Object.entries(groups)) {
    const ind = f ? '        ' : '    ';
    if (f) out += `    <DT><H3>${esc(f)}</H3>\n    <DL><p>\n`;
    for (const b of items) out += `${ind}<DT><A HREF="${esc(b.url)}">${esc(b.name)}</A>\n`;
    if (f) out += '    </DL><p>\n';
  }
  return out + '</DL><p>\n';
}

function fromNetscapeHTML(html) {
  const out = [];
  const stack = [];
  const re = /<DT><H3[^>]*>([^<]*)<\/H3>|<DT><A[^>]*HREF="([^"]+)"[^>]*>([^<]*)<\/A>|<\/DL>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) stack.push(decode(m[1]));
    else if (m[2]) { const url = normUrl(decode(m[2])); if (url) out.push({ folder: stack.join(' / '), name: decode(m[3]) || url, url }); }
    else stack.pop();
  }
  return out;
}
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// كتابة الإشارات داخل مجلد مُدار "Vajra" في شريط الإشارات، مع إبقاء ما أضافه المستخدم بنفسه
function writeChromeBookmarks(userDataDir, list) {
  const file = path.join(userDataDir, 'Default', 'Bookmarks');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = null; }
  if (!data || !data.roots) {
    data = { roots: {
      bookmark_bar: { children: [], name: 'Bookmarks bar', type: 'folder', id: '1', date_added: '0', date_modified: '0' },
      other: { children: [], name: 'Other bookmarks', type: 'folder', id: '2', date_added: '0', date_modified: '0' },
      synced: { children: [], name: 'Mobile bookmarks', type: 'folder', id: '3', date_added: '0', date_modified: '0' }
    }, version: 1 };
  }
  delete data.checksum; // كروم يعيد حسابه
  const bar = data.roots.bookmark_bar;
  bar.children = (bar.children || []).filter((c) => !(c.type === 'folder' && c.meta_info && c.meta_info.vajra));
  // أعلى معرّف مستخدم حالياً
  let maxId = 3;
  const walk = (n) => { const i = parseInt(n.id, 10); if (i > maxId) maxId = i; (n.children || []).forEach(walk); };
  Object.values(data.roots).forEach((r) => r && typeof r === 'object' && walk(r));
  const nextId = () => String(++maxId);
  const chromeTime = String((Date.now() + 11644473600000) * 1000); // ميكروثانية منذ 1601
  if (list.length) {
    const root = { type: 'folder', name: MANAGED, id: nextId(), date_added: chromeTime, date_modified: chromeTime, children: [], meta_info: { vajra: '1' } };
    const folders = {};
    for (const b of list) {
      let parent = root;
      if (b.folder) {
        if (!folders[b.folder]) { folders[b.folder] = { type: 'folder', name: b.folder, id: nextId(), date_added: chromeTime, date_modified: chromeTime, children: [] }; root.children.push(folders[b.folder]); }
        parent = folders[b.folder];
      }
      parent.children.push({ type: 'url', name: b.name, url: b.url, id: nextId(), date_added: chromeTime });
    }
    bar.children.unshift(root);
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 3));
  // إظهار شريط الإشارات
  const pref = path.join(userDataDir, 'Default', 'Preferences');
  let prefs = {};
  try { prefs = JSON.parse(fs.readFileSync(pref, 'utf8')); } catch {}
  prefs.bookmark_bar = { ...(prefs.bookmark_bar || {}), show_on_all_tabs: list.length > 0 };
  fs.writeFileSync(pref, JSON.stringify(prefs));
}

module.exports = { parseBookmarks, formatBookmarks, toNetscapeHTML, fromNetscapeHTML, writeChromeBookmarks, normUrl };
