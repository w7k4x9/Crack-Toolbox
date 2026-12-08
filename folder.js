'use strict';
const D = self.ToolboxDearest;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const autoClose = new URLSearchParams(location.search).get('auto') === '1';

let handle = null;

function showMsg(kind, text) {
  const el = $('msg');
  if (!text) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = `<div class="${kind}">${esc(text)}</div>`;
}

function renderList(index) {
  const list = $('list');
  const entries = index?.entries || [];
  if (!entries.length) { list.hidden = true; list.innerHTML = ''; return; }
  list.hidden = false;
  list.innerHTML = entries.map((e) => {
    const kinds = Object.keys(e.files || {}).filter((k) => k !== 'patchnote').length;
    const hasPatch = !!e.files?.patchnote;
    const hasCmt = !!e.commentFile;
    const aud = e.audience === 'male' ? ' · 남성향' : '';
    return `<div class="item">
      <span class="badge ${e.rating === 'US' ? 'us' : 's'}">${e.rating}</span>
      <span class="t" title="${esc(e.pathLabel)}">${esc(e.title)}${aud}</span>
      <span class="p">${esc(e.latestDir)} · ${kinds}개${hasPatch ? '+패치' : ''}${hasCmt ? '+댓글' : ''}</span>
    </div>`;
  }).join('');
}

async function scanAndSave(dirHandle) {
  showMsg('ok', '폴더를 스캔하는 중…');
  const index = await D.scanDearest(dirHandle);
  await chrome.storage.local.set({ [D.CACHE_KEY]: index });
  $('title').textContent = `📁 ${index.rootName} 연결됨`;
  $('sub').textContent = `작품 버전 ${index.entries.length}개 인식됨 (최신 폴더 기준)`;
  showMsg('ok', index.entries.length
    ? `최신 폴더 ${index.entries.length}개를 인식했어요. 이제 크랙 내 작품이나 수정 화면에서 바로 자동 입력할 수 있어요!`
    : '폴더는 연결됐지만 YYMMDD-HHMM 형식의 최신 폴더를 못 찾았어요. Dearest 최상위 폴더를 골랐는지 확인해 주세요.');
  renderList(index);
  $('grant').hidden = true;
  $('pick').classList.remove('primary');
  $('pick').textContent = '다른 폴더 고르기';
  $('rescan').hidden = false;
  $('clear').hidden = false;
  $('close').hidden = false;
  $('close').classList.add('primary');
  if (autoClose && index.entries.length) {
    setTimeout(() => window.close(), 700);
  }
}

async function refresh() {
  handle = await D.getRootHandle();
  const cached = (await chrome.storage.local.get(D.CACHE_KEY))[D.CACHE_KEY] || null;
  if (!handle) {
    $('title').textContent = '작품 폴더 연결';
    $('sub').textContent = 'Dearest 폴더를 한 번만 고르면 최신 폴더(YYMMDD-HHMM)를 알아서 찾아요';
    $('grant').hidden = true;
    $('pick').classList.add('primary');
    $('pick').textContent = 'Dearest 폴더 고르기';
    $('rescan').hidden = true;
    $('clear').hidden = true;
    $('close').hidden = true;
    renderList(null);
    return;
  }
  const perm = await D.queryReadPermission(handle);
  if (perm === 'granted') {
    await scanAndSave(handle);
    return;
  }
  $('title').textContent = `📁 ${handle.name || 'Dearest'} 권한 필요`;
  $('sub').textContent = '크롬을 다시 열어서 읽기 권한을 한 번 더 허용해야 해요';
  $('grant').hidden = false;
  $('pick').classList.remove('primary');
  $('pick').textContent = '다른 폴더 고르기';
  $('rescan').hidden = true;
  $('clear').hidden = false;
  $('close').hidden = true;
  if (cached) renderList(cached);
}

$('grant').onclick = async () => {
  if (!handle) return;
  try {
    const res = await handle.requestPermission({ mode: 'read' });
    if (res === 'granted') await scanAndSave(handle);
    else showMsg('warn', '읽기 권한이 허용되지 않았어요.');
  } catch (e) {
    showMsg('warn', `권한 요청 실패: ${e.message || e}`);
  }
};

$('pick').onclick = async () => {
  try {
    const picked = await window.showDirectoryPicker({ id: 'crack-toolbox-dearest', mode: 'read' });
    handle = picked;
    await D.setRootHandle(picked);
    await scanAndSave(picked);
  } catch (e) {
    if (e?.name === 'AbortError') return;
    showMsg('warn', `폴더를 열지 못했어요: ${e.message || e}`);
  }
};

$('rescan').onclick = async () => {
  if (!handle) return;
  try { await scanAndSave(handle); } catch (e) { showMsg('warn', `스캔 실패: ${e.message || e}`); }
};

$('clear').onclick = async () => {
  await D.clearRootHandle();
  await chrome.storage.local.remove(D.CACHE_KEY);
  showMsg('', '');
  await refresh();
};

$('close').onclick = () => window.close();

refresh();
