/* ============================================================
 * 字句 · 每日文案
 * 数据整体加密后存于 Supabase；密码即密钥，忘记无法找回。
 * ============================================================ */

'use strict';

/* ---------------- 配置 ---------------- */
const LS_CFG_URL = 'ziju_sb_url';
const LS_CFG_KEY = 'ziju_sb_key';
const TABLE = (window.APP_CONFIG && window.APP_CONFIG.tableName) || 'notes_app';

function getConfig() {
  return {
    url: (localStorage.getItem(LS_CFG_URL) || (window.APP_CONFIG && window.APP_CONFIG.supabaseUrl) || '').replace(/\/$/, ''),
    key: localStorage.getItem(LS_CFG_KEY) || (window.APP_CONFIG && window.APP_CONFIG.supabaseKey) || ''
  };
}
function configReady() {
  const c = getConfig();
  return /^(https:\/\/.+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(c.url) && c.key.length > 20;
}

/* ---------------- 状态 ---------------- */
let cryptoKey = null;   // CryptoKey，仅存于内存
let vaultMeta = null;   // { id, salt, iv, data, updated_at }
let state = { notes: [], days: {} };  // 解密后的明文
let sessionPassword = '';             // 本次会话密码（仅内存，用于同步/校验）
let activeView = 'library';
let selectedDate = null;       // 'YYYY-MM-DD'
let calYear, calMonth;         // 当前显示的年月
let activeTag = null;
let searchQuery = '';

/* ---------------- DOM 速查 ---------------- */
const $ = (id) => document.getElementById(id);
const gate = $('gate'), app = $('app'), modal = $('modal');

/* ---------------- 工具 ---------------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function todayKey() { return dateKey(new Date()); }

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}
function setSync(text, isError) {
  const a = $('syncStatus'), b = $('syncStatus2');
  if (a) { a.textContent = text; a.classList.toggle('error', !!isError); }
  if (b) { b.textContent = text; b.style.color = isError ? 'var(--danger)' : 'var(--success)'; }
}
function extractTags(text) {
  const out = [];
  const re = /#([^\s#，。,.!！?？]+)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out.slice(0, 8);
}
function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}
function fileIcon(type, name) {
  if ((type || '').startsWith('image/')) return '🖼️';
  if ((type || '').includes('pdf')) return '📕';
  if (/\.(txt|md|doc|docx|rtf)$/i.test(name || '')) return '📄';
  if (/\.(zip|rar|7z)$/i.test(name || '')) return '🗜️';
  return '📎';
}
const MAX_FILE = 2 * 1024 * 1024; // 单个文件上限 2MB（加密后 base64 会膨胀约 1/3）

function readFileAsync(file) {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_FILE) { reject(new Error(`「${file.name}」超过 2MB，暂不支持`)); return; }
    const reader = new FileReader();
    reader.onload = () => resolve({
      id: uid(), name: file.name, type: file.type || 'application/octet-stream',
      size: file.size, data: reader.result   // data URL
    });
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

/* 附件查看器 */
let viewerFile = null;
function openViewer(file) {
  viewerFile = file;
  $('viewerName').textContent = file.name;
  const body = $('viewerBody');
  body.innerHTML = '';
  if ((file.type || '').startsWith('image/')) {
    const img = document.createElement('img');
    img.src = file.data;
    img.alt = file.name;
    body.appendChild(img);
  } else {
    const box = document.createElement('div');
    box.className = 'viewer-file';
    box.innerHTML = `<div class="vf-ico">${fileIcon(file.type, file.name)}</div><p>${esc(file.name)}<br><span style="opacity:.6;font-size:12px">${fmtSize(file.size)}</span></p>`;
    body.appendChild(box);
  }
  $('viewer').classList.remove('hidden');
}
function downloadFile(file) {
  const a = document.createElement('a');
  a.href = file.data;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/* ---------------- 加密模块 ---------------- */
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}
function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(password, saltBytes) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 260000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}
async function encryptState(plain, password, saltBytes) {
  const key = password ? await deriveKey(password, saltBytes) : cryptoKey;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(plain)));
  return { salt: b64(saltBytes), iv: b64(iv), data: b64(cipher) };
}
async function decryptMeta(meta, password) {
  const salt = unb64(meta.salt);
  const key = await deriveKey(password, salt);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(meta.iv) }, key, unb64(meta.data)
    );
    return { key, state: JSON.parse(dec.decode(plain)) };
  } catch (e) {
    throw new Error('WRONG_PASSWORD');
  }
}

/* ---------------- Supabase 读写 ---------------- */
async function sbFetch(path, options) {
  const c = getConfig();
  const res = await fetch(`${c.url}/rest/v1/${TABLE}${path}`, {
    ...options,
    headers: {
      'apikey': c.key,
      'Authorization': `Bearer ${c.key}`,
      ...(options && options.headers ? options.headers : {})
    }
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${txt.slice(0, 120)}`);
  }
  return res;
}
async function remoteLoad() {
  const res = await sbFetch('?id=eq.vault&select=*', { method: 'GET' });
  const rows = await res.json();
  return rows && rows[0] ? rows[0] : null;
}
async function remoteSave(meta) {
  const body = [{
    id: 'vault',
    salt: meta.salt,
    iv: meta.iv,
    data: meta.data,
    updated_at: new Date().toISOString()
  }];
  await sbFetch('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(body)
  });
}

/* 串行化保存，避免并发写冲突 */
let saveChain = Promise.resolve();
function scheduleSave() {
  setSync('同步中…', false);
  saveChain = saveChain.then(async () => {
    const snapshot = await encryptState(state, null, unb64(vaultMeta.salt));
    await remoteSave(snapshot);
    vaultMeta = { ...vaultMeta, ...snapshot };
    setSync('已同步', false);
  }).catch((e) => {
    console.error('保存失败', e);
    setSync('同步失败', true);
    toast('保存失败，请检查网络或配置');
  });
  return saveChain;
}

/* ---------------- 解锁 / 创建 ---------------- */
async function bootGate() {
  if (!configReady()) {
    // 未配置：显示配置区，默认解锁模式
    $('gateConfig').querySelector('details').open = true;
    $('cfgUrl').value = getConfig().url;
    $('cfgKey').value = getConfig().key;
    showGateMode('unlock');
    return;
  }
  try {
    const meta = await remoteLoad();
    if (meta) { showGateMode('unlock'); }
    else { showGateMode('new'); }
  } catch (e) {
    showGateMode('unlock');
    $('unlockErr').textContent = '无法连接云端，请检查配置与网络';
  }
}
function showGateMode(mode) {
  $('gateModeNew').classList.toggle('hidden', mode !== 'new');
  $('gateModeUnlock').classList.toggle('hidden', mode !== 'unlock');
  $('gateConfig').classList.toggle('hidden', false);
  if (mode === 'unlock') setTimeout(() => $('unlockPwd').focus(), 60);
}

async function doCreate() {
  const p1 = $('setupPwd').value.trim();
  const p2 = $('setupPwd2').value.trim();
  if (p1.length < 4) { toast('密码至少 4 位'); return; }
  if (p1 !== p2) { toast('两次密码不一致'); return; }
  $('setupBtn').disabled = true;
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const blank = { notes: [], days: {} };
    const snapshot = await encryptState(blank, p1, salt);
    await remoteSave(snapshot);
    cryptoKey = await deriveKey(p1, unb64(snapshot.salt));
    vaultMeta = { id: 'vault', ...snapshot };
    state = blank;
    sessionPassword = p1;
    enterApp();
  } catch (e) {
    toast('创建失败：' + e.message);
  } finally {
    $('setupBtn').disabled = false;
  }
}

async function doUnlock() {
  const pwd = $('unlockPwd').value;
  if (!pwd) { toast('请输入密码'); return; }
  $('unlockBtn').disabled = true;
  $('unlockErr').textContent = '';
  try {
    const meta = await remoteLoad();
    if (!meta) { $('unlockErr').textContent = '云端还没有数据，请先创建'; return; }
    const { key, state: plain } = await decryptMeta(meta, pwd);
    cryptoKey = key;
    vaultMeta = meta;
    state = normalizeState(plain);
    sessionPassword = pwd;
    $('unlockPwd').value = '';
    enterApp();
  } catch (e) {
    $('unlockErr').textContent = e.message === 'WRONG_PASSWORD' ? '密码错误，请重试' : '解锁失败：' + e.message;
  } finally {
    $('unlockBtn').disabled = false;
  }
}

function normalizeState(s) {
  return {
    notes: Array.isArray(s && s.notes) ? s.notes.filter(n => n && n.id).map(n => ({
      id: String(n.id), text: String(n.text || ''), tags: Array.isArray(n.tags) ? n.tags : [],
      files: Array.isArray(n.files) ? n.files.filter(f => f && f.data).map(f => ({
        id: String(f.id || uid()), name: String(f.name || '文件'), type: String(f.type || ''),
        size: Number(f.size) || 0, data: String(f.data)
      })) : [],
      createdAt: n.createdAt || new Date().toISOString()
    })) : [],
    days: (s && s.days && typeof s.days === 'object') ? s.days : {}
  };
}

function enterApp() {
  gate.classList.add('hidden');
  app.classList.remove('hidden');
  const now = new Date();
  calYear = now.getFullYear();
  calMonth = now.getMonth();
  selectedDate = todayKey();
  setSync('已同步', false);
  switchView('library');
  renderLibrary();
  renderCalendar();
}

function lockApp() {
  cryptoKey = null;
  sessionPassword = '';
  vaultMeta = null;
  state = { notes: [], days: {} };
  app.classList.add('hidden');
  gate.classList.remove('hidden');
  $('unlockPwd').value = '';
  bootGate();
}

/* ---------------- 视图切换 ---------------- */
function switchView(view) {
  activeView = view;
  ['library', 'calendar', 'settings'].forEach(v => {
    $('view-' + v).classList.toggle('hidden', v !== view);
  });
  document.querySelectorAll('.nav-item').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  if (view === 'library') renderLibrary();
  if (view === 'calendar') renderCalendar();
}

/* ---------------- 文案库 ---------------- */
function noteById(id) { return state.notes.find(n => n.id === id); }
function usedCount(id) {
  return Object.values(state.days).filter(ids => Array.isArray(ids) && ids.includes(id)).length;
}

function renderLibrary() {
  const tags = new Set();
  state.notes.forEach(n => (n.tags || []).forEach(t => tags.add(t)));
  const fc = $('tagFilters');
  fc.innerHTML = '';
  if (tags.size) {
    const all = document.createElement('span');
    all.className = 'tag-chip' + (activeTag === null ? ' active' : '');
    all.textContent = '全部';
    all.onclick = () => { activeTag = null; renderLibrary(); };
    fc.appendChild(all);
    [...tags].sort().forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'tag-chip' + (activeTag === t ? ' active' : '');
      chip.textContent = '#' + esc(t);
      chip.onclick = () => { activeTag = (activeTag === t ? null : t); renderLibrary(); };
      fc.appendChild(chip);
    });
  }

  const q = searchQuery.trim().toLowerCase();
  const list = state.notes
    .filter(n => !activeTag || (n.tags || []).includes(activeTag))
    .filter(n => !q || n.text.toLowerCase().includes(q) || (n.tags || []).some(t => t.toLowerCase().includes(q)))
    .slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const box = $('noteList');
  box.innerHTML = '';
  $('libraryEmpty').classList.toggle('hidden', list.length > 0);
  list.forEach(n => {
    const card = document.createElement('div');
    card.className = 'note-card';
    const tagsHtml = (n.tags || []).map(t => `<span class="note-tag">#${esc(t)}</span>`).join('');
    const used = usedCount(n.id);
    const usedHtml = used ? `<span class="note-used">已用于 ${used} 天</span>` : '';
    const filesHtml = (n.files && n.files.length) ? `<span class="note-files">📎 ${n.files.length}</span>` : '';
    const date = n.createdAt ? new Date(n.createdAt).toLocaleDateString('zh-CN') : '';
    card.innerHTML = `
      <h3>${esc(n.text.split('\n')[0].slice(0, 40) || '（仅附件）')}</h3>
      <p class="note-text">${esc(n.text)}</p>
      <div class="note-meta">${tagsHtml}${usedHtml}${filesHtml}<span class="note-date">${esc(date)}</span></div>`;
    card.onclick = () => openNoteEditor(n.id);
    box.appendChild(card);
  });
}

/* ---------------- 弹窗 ---------------- */
function openModal(title, bodyHtml, footHtml) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  $('modalFoot').innerHTML = footHtml || '';
  modal.classList.remove('hidden');
}
function closeModal() { modal.classList.add('hidden'); }

function openNoteEditor(noteId, presetDay) {
  const n = noteId ? noteById(noteId) : null;
  let files = n ? JSON.parse(JSON.stringify(n.files || [])) : [];  // 编辑中的附件草稿

  const body = `
    <label class="field-label">文案内容（用 #标签 自动归类）</label>
    <textarea id="neText" class="input" placeholder="写下你想收藏的句子…">${esc(n ? n.text : '')}</textarea>
    <div id="neTagPreview" class="note-meta"></div>
    <div class="att-section">
      <span class="att-label">附件（图片 / 文档，单个不超过 2MB）</span>
      <label class="att-drop">
        <span>＋</span><span>点击添加文件（可多选）</span>
        <input id="neFiles" type="file" multiple />
      </label>
      <div id="neAttList" class="att-list"></div>
    </div>`;
  const foot = `
    ${n ? `<button id="neDelete" class="btn btn-danger">删除</button>` : ''}
    <button id="neCancel" class="btn btn-ghost">取消</button>
    <button id="neSave" class="btn btn-primary">保存</button>`;
  openModal(n ? '编辑文案' : '新文案', body, foot);

  const ta = $('neText');
  const preview = () => {
    const tags = extractTags(ta.value);
    $('neTagPreview').innerHTML = tags.map(t => `<span class="note-tag">#${esc(t)}</span>`).join('');
  };
  ta.addEventListener('input', preview);
  preview();
  setTimeout(() => ta.focus(), 60);

  // 渲染附件草稿列表
  const renderFiles = () => {
    const box = $('neAttList');
    box.innerHTML = '';
    files.forEach((f, idx) => {
      const item = document.createElement('div');
      item.className = 'att-item';
      item.innerHTML = `
        <span class="att-ico">${fileIcon(f.type, f.name)}</span>
        <span class="att-info"><span class="att-name">${esc(f.name)}</span><span class="att-size">${fmtSize(f.size)}</span></span>
        <button class="att-remove" title="移除">×</button>`;
      item.querySelector('.att-remove').onclick = () => { files.splice(idx, 1); renderFiles(); };
      box.appendChild(item);
    });
  };
  renderFiles();
  $('neFiles').addEventListener('change', async (e) => {
    const picked = Array.from(e.target.files || []);
    for (const file of picked) {
      try { files.push(await readFileAsync(file)); }
      catch (err) { toast(err.message); }
    }
    e.target.value = '';
    renderFiles();
  });

  $('neCancel').onclick = closeModal;
  if (n) {
    $('neDelete').onclick = async () => {
      if (!confirm('确定删除这条文案？它会从所有日期中移除。')) return;
      state.notes = state.notes.filter(x => x.id !== n.id);
      Object.keys(state.days).forEach(d => {
        state.days[d] = (state.days[d] || []).filter(id => id !== n.id);
      });
      closeModal();
      refreshAll();
      await scheduleSave();
      toast('已删除');
    };
  }
  $('neSave').onclick = async () => {
    const text = ta.value.trim();
    if (!text && !files.length) { toast('文案和附件不能都为空'); return; }
    const tags = extractTags(text);
    if (n) {
      n.text = text; n.tags = tags; n.files = files;
    } else {
      const note = { id: uid(), text, tags, files, createdAt: new Date().toISOString() };
      state.notes.push(note);
      if (presetDay) {
        if (!Array.isArray(state.days[presetDay])) state.days[presetDay] = [];
        state.days[presetDay].push(note.id);
      }
    }
    closeModal();
    refreshAll();
    await scheduleSave();
    toast(n ? '已保存' : '已收藏');
  };
}

/* ---------------- 日历 ---------------- */
function renderCalendar() {
  $('monthLabel').textContent = `${calYear}年 ${calMonth + 1}月`;
  const grid = $('calGrid');
  grid.innerHTML = '';

  const first = new Date(calYear, calMonth, 1);
  const startOffset = (first.getDay() + 6) % 7; // 周一为 0
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const today = todayKey();

  for (let i = 0; i < startOffset; i++) {
    const cell = document.createElement('div');
    cell.className = 'cal-cell empty';
    grid.appendChild(cell);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(new Date(calYear, calMonth, d));
    const ids = state.days[key];
    const marked = Array.isArray(ids) && ids.length > 0;
    const cell = document.createElement('button');
    cell.className = 'cal-cell' + (marked ? ' marked' : '') + (key === today ? ' today' : '') + (key === selectedDate ? ' selected' : '');
    cell.textContent = d;
    cell.onclick = () => { selectedDate = key; renderCalendar(); renderDayPanel(); };
    grid.appendChild(cell);
  }
  renderDayPanel();
}

function renderDayPanel() {
  const title = $('dayTitle'), sub = $('daySub'), actions = $('dayActions'), box = $('dayNotes');
  if (!selectedDate) {
    title.textContent = '选择日期';
    sub.textContent = '点击上方日历中的某一天';
    actions.classList.add('hidden');
    box.innerHTML = '<div class="day-empty">这天还没有记录</div>';
    return;
  }
  const d = new Date(selectedDate + 'T00:00:00');
  title.textContent = `${d.getMonth() + 1}月${d.getDate()}日`;
  const week = ['周日','周一','周二','周三','周四','周五','周六'][d.getDay()];
  sub.textContent = `${d.getFullYear()}年 · ${week}`;
  actions.classList.remove('hidden');

  const ids = (state.days[selectedDate] || []).filter(id => noteById(id));
  box.innerHTML = '';
  if (!ids.length) {
    box.innerHTML = '<div class="day-empty">这天还没有文案，点右上角「+ 写一条」或「从文案库选」</div>';
    return;
  }
  ids.forEach(id => {
    const n = noteById(id);
    if (!n) return;
    const el = document.createElement('div');
    el.className = 'day-note';
    const tagHtml = (n.tags || []).map(t => `<span class="dn-tag">#${esc(t)}</span>`).join('  ');
    const attHtml = (n.files && n.files.length)
      ? `<div class="day-att-row">${n.files.map((f, i) => `<span class="att-chip" data-i="${i}">${fileIcon(f.type, f.name)} <span class="ac-name">${esc(f.name)}</span></span>`).join('')}</div>`
      : '';
    el.innerHTML = `
      <button class="dn-del" title="从这天移除">×</button>
      <div class="dn-text">${esc(n.text)}</div>
      ${tagHtml ? `<div>${tagHtml}</div>` : ''}
      ${attHtml}`;
    el.querySelectorAll('.att-chip').forEach(chip => {
      chip.onclick = () => openViewer(n.files[Number(chip.dataset.i)]);
    });
    el.querySelector('.dn-del').onclick = async () => {
      state.days[selectedDate] = (state.days[selectedDate] || []).filter(x => x !== id);
      if (!state.days[selectedDate].length) delete state.days[selectedDate];
      renderCalendar();
      await scheduleSave();
      toast('已从这天移除');
    };
    box.appendChild(el);
  });
}

function openPicker() {
  const day = selectedDate;
  const current = state.days[day] || [];
  const body = `
    <input id="pkSearch" type="text" class="input" placeholder="搜索文案…" />
    <div id="pkList" class="picker-list"></div>`;
  const foot = `<button id="pkCancel" class="btn btn-ghost">取消</button><button id="pkSave" class="btn btn-primary">完成</button>`;
  openModal('从文案库选 · ' + day, body, foot);

  let picked = new Set(current);
  const render = () => {
    const q = ($('pkSearch').value || '').trim().toLowerCase();
    const list = $('pkList');
    list.innerHTML = '';
    const items = state.notes.filter(n => !q || n.text.toLowerCase().includes(q) || (n.tags||[]).some(t => t.toLowerCase().includes(q)));
    if (!items.length) { list.innerHTML = '<div class="day-empty">没有匹配的文案</div>'; return; }
    items.forEach(n => {
      const label = document.createElement('label');
      label.className = 'picker-item';
      const checked = picked.has(n.id) ? 'checked' : '';
      label.innerHTML = `<input type="checkbox" ${checked} value="${esc(n.id)}" /><span class="pi-text">${esc(n.text)}</span>`;
      label.querySelector('input').onchange = (e) => {
        if (e.target.checked) picked.add(n.id); else picked.delete(n.id);
      };
      list.appendChild(label);
    });
  };
  $('pkSearch').addEventListener('input', render);
  render();
  $('pkCancel').onclick = closeModal;
  $('pkSave').onclick = async () => {
    const ids = state.notes.filter(n => picked.has(n.id)).map(n => n.id);
    if (ids.length) state.days[day] = ids; else delete state.days[day];
    closeModal();
    renderCalendar();
    await scheduleSave();
    toast('已更新这天的文案');
  };
}

/* ---------------- 设置 ---------------- */
async function doChangePassword() {
  const body = `
    <label class="field-label">新密码</label>
    <input id="cp1" type="password" class="input" placeholder="至少 4 位" />
    <label class="field-label">再输入一次</label>
    <input id="cp2" type="password" class="input" placeholder="确认新密码" />
    <p class="cfg-help">修改后请用新密码解锁。旧密码将无法打开。</p>`;
  const foot = `<button id="cpCancel" class="btn btn-ghost">取消</button><button id="cpSave" class="btn btn-primary">确认修改</button>`;
  openModal('修改密码', body, foot);
  $('cpCancel').onclick = closeModal;
  $('cpSave').onclick = async () => {
    const p1 = $('cp1').value.trim(), p2 = $('cp2').value.trim();
    if (p1.length < 4) { toast('密码至少 4 位'); return; }
    if (p1 !== p2) { toast('两次密码不一致'); return; }
    $('cpSave').disabled = true;
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const snapshot = await encryptState(state, p1, salt);
      await remoteSave(snapshot);
      cryptoKey = await deriveKey(p1, unb64(snapshot.salt));
      vaultMeta = { id: 'vault', ...snapshot };
      sessionPassword = p1;
      closeModal();
      toast('密码已修改');
    } catch (e) {
      toast('修改失败：' + e.message);
    } finally {
      $('cpSave').disabled = false;
    }
  };
}

function doExport() {
  const data = JSON.stringify({ app: '字句', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `字句备份_${todayKey()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast('备份已导出');
}

function doImport(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const obj = JSON.parse(reader.result);
      if (!Array.isArray(obj.notes) || !obj.days) throw new Error('格式不正确');
      const incoming = normalizeState(obj);
      if (!confirm(`将导入 ${incoming.notes.length} 条文案，覆盖当前全部数据。确定继续？`)) return;
      state = incoming;
      refreshAll();
      await scheduleSave();
      toast('导入成功');
    } catch (e) {
      toast('导入失败：' + e.message);
    }
  };
  reader.readAsText(file);
  $('importFile').value = '';
}

async function doWipe() {
  if (!confirm('确定清空全部文案和记录？此操作不可恢复（建议先导出备份）。')) return;
  if (!confirm('再次确认：真的要清空吗？')) return;
  state = { notes: [], days: {} };
  refreshAll();
  await scheduleSave();
  toast('已清空');
}

async function doSyncNow() {
  setSync('同步中…', false);
  try {
    const meta = await remoteLoad();
    if (!meta) { toast('云端暂无数据'); setSync('已同步', false); return; }
    let plain;
    try {
      plain = (await decryptMeta(meta, sessionPassword)).state;
    } catch (e) {
      if (e.message === 'WRONG_PASSWORD') {
        setSync('同步失败', true);
        toast('云端密码已变更，请重新解锁');
        return;
      }
      throw e;
    }
    state = normalizeState(plain);
    vaultMeta = meta;
    refreshAll();
    setSync('已同步', false);
    toast('已从云端更新');
  } catch (e) {
    setSync('同步失败', true);
    toast('同步失败：' + e.message);
  }
}

/* ---------------- 全局刷新 ---------------- */
function refreshAll() {
  if (activeView === 'library') renderLibrary();
  else if (activeView === 'calendar') renderCalendar();
}

/* ---------------- 事件绑定 ---------------- */
function bind() {
  $('setupBtn').onclick = doCreate;
  $('unlockBtn').onclick = doUnlock;
  $('unlockPwd').addEventListener('keydown', e => { if (e.key === 'Enter') doUnlock(); });
  $('setupPwd2').addEventListener('keydown', e => { if (e.key === 'Enter') doCreate(); });

  $('cfgSave').onclick = () => {
    localStorage.setItem(LS_CFG_URL, $('cfgUrl').value.trim().replace(/\/$/, ''));
    localStorage.setItem(LS_CFG_KEY, $('cfgKey').value.trim());
    toast('配置已保存到本设备');
    bootGate();
  };

  $('lockBtn').onclick = lockApp;
  document.querySelectorAll('.nav-item').forEach(b => {
    b.onclick = () => switchView(b.dataset.view);
  });

  $('addNoteBtn').onclick = () => openNoteEditor(null);
  $('searchInput').addEventListener('input', e => { searchQuery = e.target.value; renderLibrary(); });

  $('prevMonth').onclick = () => {
    calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
    renderCalendar();
  };
  $('nextMonth').onclick = () => {
    calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
    renderCalendar();
  };
  $('dayWriteBtn').onclick = () => openNoteEditor(null, selectedDate);
  $('dayPickBtn').onclick = openPicker;

  $('exportBtn').onclick = doExport;
  $('importFile').addEventListener('change', e => doImport(e.target.files[0]));
  $('changePwdBtn').onclick = doChangePassword;
  $('syncBtn').onclick = doSyncNow;
  $('wipeBtn').onclick = doWipe;

  $('modalClose').onclick = closeModal;
  modal.querySelector('.modal-mask').onclick = closeModal;
  $('viewerClose').onclick = () => $('viewer').classList.add('hidden');
  $('viewerDownload').onclick = () => { if (viewerFile) downloadFile(viewerFile); };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!$('viewer').classList.contains('hidden')) $('viewer').classList.add('hidden');
      else closeModal();
    }
  });
}

/* ---------------- 启动 ---------------- */
if (!window.crypto || !crypto.subtle) {
  document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">当前浏览器不支持加密功能，请使用最新版 Chrome / Safari / Edge，并通过 HTTPS 或 localhost 打开本网站。</div>';
} else {
  bind();
  bootGate();
}
