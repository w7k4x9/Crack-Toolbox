/*
 * 크랙 툴박스 — 내 작품(/my) · 수정 화면(/builder/story) 폴더 자동 입력
 *
 * 1) /my(내 작품): Dearest 폴더를 자동 스캔해 각 작품(S/US·남성향 포함)의 최신 YYMMDD-HHMM 폴더를 매칭.
 *    체크한 작품들을 순서대로 [⋯ → 수정하기]로 열어 프롬프트 + 패치노트까지 자동 입력하고,
 *    사용자가 [등록]을 누르면 자동으로 다음 작품으로 넘어간다.
 * 2) /builder/story(스토리 수정): 직접 [⋯ → 수정하기]로 들어왔을 때도 현재 작품에 맞는 최신 폴더를
 *    자동 인식해 원클릭(또는 열자마자 자동)으로 프롬프트 + 패치노트를 입력한다.
 */
(() => {
  'use strict';
  if (window.top !== window || window.__crackDearestAutoLoaded) return;
  window.__crackDearestAutoLoaded = true;

  const JOB_KEY = 'toolbox.dearestBatch';
  const PREFS_KEY = 'toolbox.dearestPrefs';
  const ALL_KINDS = ['main', 'start', 'guide', 'recs', 'keyword', 'shortcut', 'patchnote'];
  const KIND_LABEL = { main: 'main', start: 'start', guide: '가이드', recs: '추천', keyword: 'keyword', shortcut: 'shortcut', patchnote: '패치노트' };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stripSafetySuffix = (s) => String(s ?? '')
    .replace(/\s*ˢᵃᶠᵉᵗʸ\s*$/u, '')
    .normalize('NFKC')
    .replace(/\s*(?:safety|\(\s*u?s\s*\)|\[\s*u?s\s*\])\s*$/i, '')
    .trim();
  const normTitle = (s) => stripSafetySuffix(s).toLowerCase().replace(/[!！?？.,·・~〜\-–—_\s()（）\[\]【】]+/g, '');
  const visible = (el) => !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');

  const TAB_ID = (() => {
    let id = sessionStorage.getItem('toolboxDearestTab');
    if (!id) { id = Math.random().toString(36).slice(2); sessionStorage.setItem('toolboxDearestTab', id); }
    return id;
  })();

  const cs = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const sendBg = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(res || { ok: false });
      });
    } catch (e) { resolve({ ok: false, error: String(e?.message || e) }); }
  });

  async function getJob() {
    if (!cs) return null;
    const j = (await cs.get(JOB_KEY))[JOB_KEY] || null;
    // 이전 버전에서 남은 작업이거나 30분 이상 지난 미완료 작업은 자동 정리 (의도치 않은 자동 실행 방지)
    if (j && (!j.updatedAt || Date.now() - j.updatedAt > 30 * 60 * 1000)) {
      await cs.remove(JOB_KEY);
      return null;
    }
    return j;
  }
  async function setJob(j) { if (cs) await cs.set({ [JOB_KEY]: { ...j, updatedAt: Date.now() } }); }
  async function clearJob() { if (cs) await cs.remove(JOB_KEY); }
  async function getPrefs() {
    const raw = cs ? (await cs.get(PREFS_KEY))[PREFS_KEY] : null;
    return Object.assign({ kinds: [...ALL_KINDS], autoRunOnEdit: false, myMode: 'prompt' }, raw || {});
  }
  async function setPrefs(patch) {
    const next = Object.assign(await getPrefs(), patch);
    if (cs) await cs.set({ [PREFS_KEY]: next });
    return next;
  }

  function isMyPage() { return location.pathname === '/my' || location.pathname.startsWith('/my/'); }
  function editStoryId() {
    if (location.pathname !== '/builder/story') return null;
    const q = new URLSearchParams(location.search);
    return q.get('type') === 'edit' ? (q.get('storyId') || '') : null;
  }
  function detailStoryId() {
    const m = location.pathname.match(/^\/detail\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  async function waitFor(fn, ms = 10000, step = 150) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { const v = await fn(); if (v) return v; } catch (_) {}
      await sleep(step);
    }
    return null;
  }

  async function realClick(el) {
    try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) { el.scrollIntoView({ block: 'center' }); }
    await new Promise((r) => requestAnimationFrame(() => r()));
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }

  // ---------- MAIN world 브리지 통신 (/my 카드 읽기) ----------
  function scanMyStories() {
    return new Promise((resolve) => {
      const requestId = `my-scan-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { window.removeEventListener('message', onMsg); resolve([]); }, 2500);
      function onMsg(ev) {
        if (ev.source !== window || ev.data?.type !== 'DEAREST_MY_SCAN_RES' || ev.data?.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve(Array.isArray(ev.data.stories) ? ev.data.stories : []);
      }
      window.addEventListener('message', onMsg);
      window.postMessage({ type: 'DEAREST_MY_SCAN_REQ', requestId }, '*');
    });
  }

  async function loadMoreMyWorks(onTick) {
    const sc = document.scrollingElement || document.documentElement;
    const keep = sc.scrollTop;
    let last = (await scanMyStories()).length;
    let same = 0;
    for (let i = 0; i < 20 && same < 2; i++) {
      sc.scrollTop = sc.scrollHeight;
      await sleep(750);
      const n = (await scanMyStories()).length;
      if (onTick) onTick(n);
      same = n === last ? same + 1 : 0;
      last = n;
    }
    sc.scrollTop = keep;
    return scanMyStories();
  }

  // ---------- 내 작품 목록 가져오기 (크랙 API 우선 → 화면 스캔 폴백) ----------
  let cachedMyStories = null;
  let cachedMyAt = 0;

  async function fetchAllMyStories(force = false) {
    if (!force && cachedMyStories && Date.now() - cachedMyAt < 20000) return cachedMyStories;
    const api = await sendBg({ type: 'DEAREST_FETCH_MY_WORKS' });
    if (api?.ok && Array.isArray(api.stories) && api.stories.length) {
      cachedMyStories = api.stories;
      cachedMyAt = Date.now();
      return cachedMyStories;
    }
    const dom = await scanMyStories();
    if (dom.length) {
      cachedMyStories = dom;
      cachedMyAt = Date.now();
    }
    return dom;
  }

  // ---------- 현재 수정 화면 작품 정보 읽기 ----------
  function parseRawMeta(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = String(raw.name || '').trim();
    let isAdult = null;
    if (typeof raw.isAdult === 'boolean') isAdult = raw.isAdult;
    else if (typeof raw.adult === 'boolean') isAdult = raw.adult;
    else if (typeof raw.isSafety === 'boolean') isAdult = !raw.isSafety;
    else if (/\s*ˢᵃᶠᵉᵗʸ\s*$/u.test(name) || /\bsafety\s*$/i.test(name.normalize('NFKC'))) isAdult = false;
    return { name, isAdult, id: String(raw._id || raw.sourceId || raw.storyId || '') };
  }

  async function readEditMeta() {
    const sid = editStoryId();
    if (!sid) return null;
    try {
      const nd = document.getElementById('__NEXT_DATA__');
      if (nd?.textContent) {
        const raw = JSON.parse(nd.textContent)?.props?.pageProps?.initialSavedRawDataInEditMode;
        const m = parseRawMeta(raw);
        if (m && m.name && (!m.id || m.id === sid)) return m;
      }
    } catch (_) {}
    try {
      const res = await fetch(location.pathname + location.search, { credentials: 'include', cache: 'no-store' });
      if (res.ok) {
        const html = await res.text();
        const hit = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
        if (hit) {
          const raw = JSON.parse(hit[1])?.props?.pageProps?.initialSavedRawDataInEditMode;
          const m = parseRawMeta(raw);
          if (m && m.name) return m;
        }
      }
    } catch (_) {}
    return null;
  }

  // ---------- 작품 수정 화면 열기 (storyId 검증 후 바로 이동, 실패 시 ⋯ → 수정하기 폴백) ----------
  async function verifyEditUrl(id) {
    if (!id || id.startsWith('dom-')) return null;
    const url = `/builder/story?storyId=${encodeURIComponent(id)}&type=edit`;
    try {
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) return null;
      const html = await res.text();
      const hit = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (hit) {
        const raw = JSON.parse(hit[1])?.props?.pageProps?.initialSavedRawDataInEditMode;
        if (raw && typeof raw.name === 'string') return url;
      }
    } catch (_) {}
    return null;
  }

  async function openStoryFromMy(item) {
    // 1) 가장 확실한 경로: sourceId(또는 id)로 수정 화면 URL 검증 후 바로 이동
    const candidates = [...new Set([item.sourceId, item.storyId, item.id].filter((x) => x && !String(x).startsWith('dom-')))];
    for (const cid of candidates) {
      const validUrl = await verifyEditUrl(cid);
      if (validUrl) {
        location.assign(validUrl);
        return { ok: true };
      }
    }

    // 2) 폴백: 화면에 카드가 보이면 [⋯] → [수정하기] 직접 클릭
    if (isMyPage()) {
      const stories = await scanMyStories();
      const found = stories.find((s) => (item.storyId && !item.domOnly && s.storyId === item.storyId) || (normTitle(s.name) === normTitle(item.name) && s.isAdult === item.isAdult));
      const key = found?.storyId || item.storyId;
      const menuBtn = key ? document.querySelector(`button[data-tb-my-menu="${CSS.escape(key)}"]`) : null;
      if (menuBtn && visible(menuBtn)) {
        await realClick(menuBtn);
        const editItem = await waitFor(() =>
          [...document.querySelectorAll('[role="menuitem"],[role="option"],button,a,div,span')].find((el) =>
            visible(el) && el.children.length === 0 && /^(수정하기|수정)$/.test((el.textContent || '').trim())
          ),
          3000, 100
        );
        if (editItem) {
          await realClick(editItem);
          const moved = await waitFor(() => location.pathname === '/builder/story', 4500, 120);
          if (moved) return { ok: true };
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
      }
    }
    return { ok: false, error: '수정 화면 주소를 열지 못했어요. 페이지를 새로고침한 뒤 다시 시도해 주세요.' };
  }

  // ---------- 매칭 도우미 (클라이언트 측 인덱스 대조) ----------
  function matchInEntries(entries, story) {
    if (!entries?.length || !story?.name) return null;
    const rating = story.isAdult === true ? 'US' : story.isAdult === false ? 'S' : null;
    const target = normTitle(story.name);
    let pool = entries.filter((e) => normTitle(e.title) === target);
    if (rating) {
      pool = pool.filter((e) => e.rating === rating);
    }
    if (!pool.length) return null;
    if (pool.length === 1) return pool[0];
    const raw = stripSafetySuffix(story.name);
    if (/[?？]$/.test(raw) || /남성향/.test(raw)) return pool.find((e) => e.audience === 'male') || pool[0];
    if (/[!！]$/.test(raw) || /여성향/.test(raw)) return pool.find((e) => e.audience === 'female') || pool[0];
    return pool[0];
  }

  // ---------- 패널 UI ----------
  let host = null;
  let root = null;
  let collapsed = true;
  let mySelected = new Set(); // storyId set
  let editAutoRanKey = '';
  let busy = false;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Apple SD Gothic Neo", "Pretendard", "Malgun Gothic", system-ui, sans-serif; letter-spacing: -0.01em; }
    .card, .pill {
      --accent:#007AFF; --accent-soft:rgba(0,122,255,.18); --text:#1D1D1F; --text2:#6E6E73; --sep:rgba(60,60,67,.18);
      --fill:rgba(120,120,128,.12); --fill2:rgba(120,120,128,.22); --glass:rgba(242,242,247,.94);
      --glass-border:rgba(255,255,255,.65); --ring:rgba(0,0,0,.1); --ok:#1A7F37; --warn:#B25F00; --danger:#D70015; --shadow:0 22px 60px rgba(0,0,0,.22);
      --seg-bg:rgba(0,0,0,.065); --seg-on:#FFFFFF;
      color-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      .card, .pill {
        --accent:#0A84FF; --accent-soft:rgba(10,132,255,.28); --text:#F5F5F7; --text2:#A1A1A6; --sep:rgba(84,84,88,.6);
        --fill:rgba(120,120,128,.24); --fill2:rgba(120,120,128,.34); --glass:rgba(30,30,32,.9);
        --glass-border:rgba(255,255,255,.1); --ring:rgba(0,0,0,.5); --ok:#30D158; --warn:#FFB340; --danger:#FF453A; --shadow:0 22px 60px rgba(0,0,0,.55);
        --seg-bg:rgba(255,255,255,.07); --seg-on:#636366;
        color-scheme: dark;
      }
    }
    .pill { background: var(--glass); color: var(--text); border: .5px solid var(--glass-border); border-radius: 999px; padding: 7px 13px;
            font-size: 12px; font-weight: 600; cursor: pointer; box-shadow: 0 0 0 .5px var(--ring), 0 6px 18px rgba(0,0,0,.18);
            -webkit-backdrop-filter: blur(30px) saturate(180%); backdrop-filter: blur(30px) saturate(180%); }
    .pill:hover { filter: brightness(.97); }
    .card { width: 344px; max-width: calc(100vw - 32px); max-height: calc(100vh - 130px); display: flex; flex-direction: column;
            background: var(--glass); color: var(--text); border: .5px solid var(--glass-border); border-radius: 16px;
            font-size: 12.5px; line-height: 1.45; box-shadow: 0 0 0 .5px var(--ring), var(--shadow);
            -webkit-backdrop-filter: blur(30px) saturate(180%); backdrop-filter: blur(30px) saturate(180%); word-break: keep-all; }
    .hd { display: flex; align-items: center; gap: 6px; padding: 12px 14px 6px; }
    .hd b { font-size: 14.5px; font-weight: 700; flex: 1; }
    .icon { width: 24px; height: 24px; border-radius: 12px; background: var(--fill); border: 0; color: var(--text2); cursor: pointer; font-size: 13px; line-height: 1; padding: 0; }
    .icon:hover { background: var(--fill2); color: var(--text); }
    .sub { color: var(--text2); font-size: 11.5px; padding: 0 14px 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sec { padding: 6px 14px; border-top: .5px solid var(--sep); }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px; border-radius: 7px; background: var(--fill); font-size: 11.5px; cursor: pointer; user-select: none; }
    .chip input { margin: 0; accent-color: var(--accent); }
    .chip.dim { opacity: .45; }
    .quick { display: flex; gap: 6px; padding: 6px 14px 4px; flex-wrap: wrap; }
    .mini { border: 0; border-radius: 7px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer; background: var(--fill); color: var(--text); }
    .mini:hover { background: var(--fill2); }
    .list { overflow: auto; flex: 1; min-height: 60px; max-height: 310px; padding: 4px 8px 8px; }
    .row { display: flex; align-items: center; gap: 7px; padding: 6px 6px; border-radius: 9px; }
    .row:hover { background: var(--fill); }
    .row.miss { opacity: .5; }
    .row input[type=checkbox] { margin: 0; accent-color: var(--accent); flex: 0 0 auto; }
    .badge { font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 5px; flex: 0 0 auto; }
    .badge.s { background: var(--accent-soft); color: var(--accent); }
    .badge.us { background: rgba(215,0,21,.14); color: var(--danger); }
    .row .main { flex: 1; min-width: 0; }
    .row .t { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row .d { color: var(--text2); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .row .go1 { border: 0; border-radius: 6px; padding: 3px 7px; font-size: 11px; font-weight: 600; cursor: pointer; background: var(--fill); color: var(--accent); flex: 0 0 auto; }
    .row .go1:hover { background: var(--accent-soft); }
    .foot { padding: 10px 14px 12px; border-top: .5px solid var(--sep); display: flex; flex-direction: column; gap: 8px; }
    .btns { display: flex; gap: 8px; }
    .btn { flex: 1; border: 0; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; font-weight: 600; cursor: pointer; background: var(--accent); color: #fff; }
    .btn:hover { filter: brightness(.96); }
    .btn:disabled { opacity: .45; cursor: default; }
    .btn.sub { background: var(--fill); color: var(--text); flex: 0 0 auto; }
    .opt { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--text2); cursor: pointer; }
    .opt input { margin: 0; accent-color: var(--accent); }
    .msg { font-size: 12px; white-space: pre-wrap; margin: 0; }
    .msg.ok { color: var(--ok); }
    .msg.warn { color: var(--warn); }
    .msg.bad { color: var(--danger); }
    .st { width: 18px; text-align: center; flex: 0 0 auto; }
    .seg { display: flex; gap: 0; padding: 2px; margin: 2px 14px 6px; background: var(--seg-bg); border-radius: 7px; }
    .seg button { flex: 1; border: 0; background: transparent; color: var(--text); border-radius: 5px; padding: 3px 10px; min-height: 22px; font-size: 11.5px; font-weight: 500; cursor: pointer; }
    .seg button.on { background: var(--seg-on); box-shadow: 0 1px 2px rgba(0,0,0,.14), 0 0 0 .5px rgba(0,0,0,.05); font-weight: 600; }
  `;

  function paint(html, topPx = 68) {
    if (!host || !host.isConnected) {
      host = document.createElement('div');
      host.id = 'crack-dearest-auto-panel';
      root = host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
    }
    host.style.cssText = `position:fixed;top:${topPx}px;right:16px;z-index:2147482900;`;
    root.innerHTML = `<style>${CSS}</style>${html}`;
    return root;
  }
  function hide() { host?.remove(); host = null; root = null; }

  // ---------- 배치 실행 UI & 오케스트레이션 ----------
  const ICON = { wait: '○', opening: '↗', filling: '⏳', review: '👀', done: '✓', skip: '–', error: '⚠️' };
  let detailAutoRanKey = '';
  let commentNextTimer = null;

  function clearCommentNextTimer() {
    if (commentNextTimer) { clearTimeout(commentNextTimer); commentNextTimer = null; }
  }

  async function advanceBatchToNext(markDone = true) {
    clearCommentNextTimer();
    const j = await getJob();
    if (!j || !j.running) return;
    if (j.items[j.index]) j.items[j.index].status = markDone ? 'done' : 'skip';
    j.index++;
    j.phase = 'goto';
    if (j.index >= j.items.length) j.running = false;
    await setJob(j);
    if (j.running) {
      if (j.mode === 'comment') {
        const nextItem = j.items[j.index];
        const nextId = nextItem.sourceId || nextItem.storyId;
        location.assign(`/detail/${encodeURIComponent(nextId)}`);
      } else {
        if (!isMyPage()) location.assign('/my');
        else tick();
      }
    } else {
      renderBatchBanner(j, `끝났어요! ${j.items.filter((x) => x.status === 'done').length}개 작품을 처리했습니다.`);
    }
  }

  function renderBatchBanner(job, note = '', isError = false, extra = {}) {
    const isComment = job.mode === 'comment';
    const doneCount = job.items.filter((x) => x.status === 'done').length;
    const isEdit = !!editStoryId();
    const topPx = isEdit ? 108 : 68;
    const heading = job.running
      ? `${isComment ? '댓글 일괄 변경' : '폴더 일괄 입력'} (${Math.min(job.index + 1, job.items.length)}/${job.items.length})`
      : `${isComment ? '댓글 일괄 변경' : '폴더 일괄 입력'} 완료`;
    const r = paint(`
      <div class="card">
        <div class="hd">
          <b>${heading}</b>
          ${job.running ? '' : '<button class="icon" id="close">✕</button>'}
        </div>
        <div class="sub">완료 ${doneCount}개 · 전체 ${job.items.length}개</div>
        <div class="list" style="max-height:190px">
          ${job.items.map((it, i) => `
            <div class="row" style="${i === job.index && job.running ? 'background:var(--accent-soft)' : ''}">
              <span class="st">${ICON[it.status] || '○'}</span>
              <span class="badge ${it.isAdult ? 'us' : 's'}">${it.isAdult ? 'US' : 'S'}</span>
              <div class="main">
                <div class="t">${esc(it.name)}</div>
                <div class="d">${esc(it.error || (it.status === 'review' ? (isComment ? '아래 창에서 댓글 변경 진행' : '확인 후 [등록]을 눌러 주세요') : it.status === 'filling' ? (isComment ? '댓글세트 불러오는 중…' : '프롬프트·패치노트 입력 중…') : it.entry?.latestDir || ''))}</div>
              </div>
            </div>`).join('')}
        </div>
        <div class="foot">
          ${note ? `<p class="msg ${isError ? 'bad' : job.phase === 'review' ? 'ok' : ''}">${esc(note)}</p>` : ''}
          <div class="btns">
            ${extra.needPerm ? '<button class="btn" id="perm">폴더 권한 허용</button>' : ''}
            ${extra.countdown ? '<button class="btn sub" id="hold">잠깐 멈춤</button>' : ''}
            ${job.running && (job.phase === 'review' || isError) ? `<button class="btn" id="next">${extra.countdown ? '지금 이동 →' : '다음 작품으로 →'}</button>` : ''}
            ${job.running ? '<button class="btn sub" id="stop">중지</button>' : '<button class="btn" id="doneClose">닫기</button>'}
          </div>
        </div>
      </div>`, topPx);

    r.getElementById('perm')?.addEventListener('click', () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true }));
    r.getElementById('hold')?.addEventListener('click', () => {
      clearCommentNextTimer();
      renderBatchBanner(job, '자동 이동을 멈췄어요. 준비되면 [다음 작품으로 →]를 눌러 주세요.');
    });
    r.getElementById('next')?.addEventListener('click', () => advanceBatchToNext(job.phase === 'review'));
    r.getElementById('stop')?.addEventListener('click', async () => {
      clearCommentNextTimer();
      const j = await getJob();
      if (j) { j.running = false; await setJob(j); renderBatchBanner(j, '일괄 작업을 중지했어요.'); }
    });
    const finishClose = async () => { clearCommentNextTimer(); await clearJob(); tick(); };
    r.getElementById('close')?.addEventListener('click', finishClose);
    r.getElementById('doneClose')?.addEventListener('click', finishClose);
  }

  async function runCommentSetWithDearest({ name, isAdult, entry }) {
    const read = await sendBg({ type: 'DEAREST_READ_COMMENT', name, isAdult, entry });
    if (!read.ok) return read;
    const loader = await waitFor(() => window.__crackReplyRewriterLoad, 6000, 100);
    if (!loader) return { ok: false, error: '대댓글 바꾸기 스크립트가 아직 준비되지 않았어요.' };
    // reply/content.js의 ensureCommentTabOpen()이 [댓글] 탭을 자동으로 눌러 연다
    loader(read.text, read.name.replace(/\.(md|txt)$/i, ''));
    return { ok: true, fileName: read.name };
  }

  async function runAutofillWithDearest({ name, isAdult, entry, kinds, autoConfirmPatch = true }) {
    const read = await sendBg({ type: 'DEAREST_READ_FILES', name, isAdult, entry, kinds });
    if (!read.ok) return read;
    const fillKeys = Object.keys(read.files || {}).filter((k) => k !== 'patchnote');
    if (!fillKeys.length && !read.files?.patchnote) {
      return { ok: false, error: '선택한 항목에 해당하는 파일이 최신 폴더에 없어요.' };
    }
    const api = await waitFor(() => window.__CRACK_TXT_AUTOFILL_API__, 6000, 100);
    if (!api) return { ok: false, error: 'TXT 자동 입력 스크립트가 아직 준비되지 않았어요. 잠시 후 다시 시도해 주세요.' };
    if (!fillKeys.length && read.files.patchnote) {
      await api.runConfirmPatchOnly({
        patchNoteText: read.files.patchnote,
        patchNoteSource: read.fileSources.patchnote,
        fileSources: read.fileSources,
      });
      return { ok: true, patched: true };
    }
    return api.run({
      files: read.files,
      fileSources: read.fileSources,
      image: null,
      autoConfirmPatch,
    });
  }

  async function stepBatch(job) {
    if (job.owner !== TAB_ID) {
      if (isMyPage() || editStoryId()) {
        const r = paint(`
          <div class="card">
            <div class="hd"><b>폴더 일괄 입력</b></div>
            <div class="foot" style="border-top:0">
              <p class="msg">다른 탭에서 일괄 입력이 진행 중이에요. 그 탭을 닫았다면 작업을 지워 주세요.</p>
              <button class="btn sub" id="clearOther">작업 지우기</button>
            </div>
          </div>`, editStoryId() ? 108 : 68);
        r.getElementById('clearOther').onclick = async () => { await clearJob(); tick(); };
      } else hide();
      return;
    }

    if (!job.running) {
      renderBatchBanner(job, `끝났어요! ${job.items.filter((x) => x.status === 'done').length}개 작품을 처리했습니다.`);
      return;
    }

    if (job.index >= job.items.length) {
      job.running = false;
      await setJob(job);
      renderBatchBanner(job, `끝났어요! ${job.items.filter((x) => x.status === 'done').length}개 작품을 처리했습니다.`);
      return;
    }

    const item = job.items[job.index];

    // ---------- 댓글세트 일괄 변경 모드 ----------
    if (job.mode === 'comment') {
      const did = detailStoryId();
      const targetId = item.sourceId || item.storyId;
      if (job.phase === 'goto') {
        if (!did || (targetId && did !== targetId)) {
          item.status = 'opening';
          await setJob(job);
          renderBatchBanner(job, `(${job.index + 1}/${job.items.length}) ${item.name} 작품 화면 여는 중…`);
          location.assign(`/detail/${encodeURIComponent(targetId)}`);
          return;
        }
        job.phase = 'filling';
        await setJob(job);
      }
      if (job.phase === 'filling' && did && (!targetId || did === targetId)) {
        item.status = 'filling';
        await setJob(job);
        renderBatchBanner(job, `(${job.index + 1}/${job.items.length}) ${item.name} 댓글세트 불러오는 중…`);
        await sleep(800);
        const res = await runCommentSetWithDearest({ name: item.name, isAdult: item.isAdult, entry: item.entry });
        if (res?.needPermission || res?.needFolder) {
          renderBatchBanner(job, '폴더 읽기 권한을 다시 허용해 주세요. 허용하면 자동으로 이어서 진행해요.', true, { needPerm: true });
          return;
        }
        if (!res?.ok) {
          item.status = 'error';
          item.error = res?.error || '댓글세트를 불러오지 못했어요.';
          await setJob(job);
          renderBatchBanner(job, `${item.name}: ${item.error}`, true);
          return;
        }
        item.status = 'review';
        job.phase = 'review';
        await setJob(job);
        const next = job.items[job.index + 1];
        renderBatchBanner(
          job,
          next
            ? `댓글세트(${res.fileName})를 열었어요!\n오른쪽 아래 「대댓글 바꾸기」 창에서 바꾸기를 완료하면 다음 작품(${job.index + 2}/${job.items.length}: ${next.name})으로 넘어갈 수 있어요.`
            : `마지막 작품의 댓글세트(${res.fileName})를 열었어요!\n오른쪽 아래 「대댓글 바꾸기」 창에서 확인하고 진행해 주세요.`
        );
        return;
      }
      if (job.phase === 'review' && did && (!targetId || did === targetId)) {
        const next = job.items[job.index + 1];
        renderBatchBanner(
          job,
          next
            ? `오른쪽 아래 「대댓글 바꾸기」 창에서 바꾸기를 진행해 주세요.\n완료되면 자동으로 다음 작품(${job.index + 2}/${job.items.length}: ${next.name})으로 넘어가요.`
            : '오른쪽 아래 「대댓글 바꾸기」 창에서 확인하고 진행해 주세요.'
        );
      } else if (did && targetId && did !== targetId) {
        renderBatchBanner(job, `다른 작품 화면으로 이동했어요. 일괄 댓글 변경을 이어가려면 [다음 작품으로 →] 또는 [중지]를 눌러 주세요.`);
      }
      return;
    }

    const sid = editStoryId();

    // 1) [등록] 대기 중이었는데 수정 화면을 벗어남(/my 등으로 이동됨) → 저장 완료로 보고 다음 작품으로!
    if (job.phase === 'review' && !sid) {
      item.status = 'done';
      job.index++;
      job.phase = 'goto';
      if (job.index >= job.items.length) {
        job.running = false;
        await setJob(job);
        renderBatchBanner(job, `모두 완료했어요! (${job.items.filter((x) => x.status === 'done').length}개)`);
        return;
      }
      await setJob(job);
      renderBatchBanner(job, `${item.name} 저장 완료! 잠시 후 다음 작품으로 넘어갑니다…`);
      await sleep(1200);
      return stepBatch(job);
    }

    // 2) 다음 작품을 열어야 하는 단계
    if (job.phase === 'goto') {
      if (!sid) {
        item.status = 'opening';
        await setJob(job);
        renderBatchBanner(job, `(${job.index + 1}/${job.items.length}) ${item.name} 수정 화면 여는 중…`);
        const opened = await openStoryFromMy(item);
        if (!opened?.ok) {
          item.status = 'error';
          item.error = opened?.error || '수정 화면을 열지 못했어요.';
          await setJob(job);
          renderBatchBanner(job, `${item.name}: ${item.error}`, true);
        }
        return;
      }
      // 이미 수정 화면에 도착함 → 입력 단계로
      job.phase = 'filling';
      await setJob(job);
    }

    // 3) 수정 화면에서 자동 입력 + 패치노트 붙여넣기
    if (job.phase === 'filling' && sid) {
      item.status = 'filling';
      await setJob(job);
      renderBatchBanner(job, `(${job.index + 1}/${job.items.length}) ${item.name} 프롬프트·패치노트 입력 중…`);

      // 화면 메타 확인
      const meta = await waitFor(async () => await readEditMeta(), 8000, 300);
      if (meta && (normTitle(meta.name) !== normTitle(item.name) || (meta.isAdult !== null && meta.isAdult !== item.isAdult))) {
        item.status = 'error';
        item.error = `열린 작품(${meta.name})이 목록과 달라요.`;
        await setJob(job);
        renderBatchBanner(job, `열린 작품(${meta.name})이 예정된 작품(${item.name})과 달라 안전을 위해 멈췄어요.`, true);
        return;
      }

      const res = await runAutofillWithDearest({
        name: meta?.name || item.name,
        isAdult: meta?.isAdult ?? item.isAdult,
        entry: item.entry,
        kinds: job.kinds,
        autoConfirmPatch: true,
      });

      if (res?.needPermission || res?.needFolder) {
        renderBatchBanner(job, '폴더 읽기 권한을 다시 허용해 주세요. 허용하면 자동으로 이어서 진행해요.', true, { needPerm: true });
        return;
      }
      if (!res?.ok) {
        item.status = 'error';
        item.error = res?.error || '입력 중 오류가 났어요.';
        await setJob(job);
        renderBatchBanner(job, `${item.name}: ${item.error}`, true);
        return;
      }

      item.status = 'review';
      job.phase = 'review';
      await setJob(job);
      const next = job.items[job.index + 1];
      renderBatchBanner(
        job,
        next
          ? `입력과 패치노트 붙여넣기가 끝났어요!\n내용을 확인하고 [등록]을 누르면 자동으로 다음 작품(${job.index + 2}/${job.items.length}: ${next.name})으로 넘어가요.`
          : '마지막 작품의 입력과 패치노트 붙여넣기가 끝났어요!\n내용을 확인하고 [등록]을 눌러 마무리해 주세요.'
      );
      return;
    }

    // 4) [등록] 대기 중 (수정 화면에 그대로 있음)
    if (job.phase === 'review' && sid) {
      const next = job.items[job.index + 1];
      renderBatchBanner(
        job,
        next
          ? `내용과 패치노트를 확인한 뒤 [등록]을 눌러 주세요.\n저장되면 자동으로 다음 작품(${job.index + 2}/${job.items.length}: ${next.name})으로 넘어가요.`
          : '내용과 패치노트를 확인한 뒤 [등록]을 눌러 주세요.'
      );
    }
  }

  // ---------- /my(내 작품) 패널 ----------
  async function renderMyIdle() {
    if (collapsed) {
      const r = paint('<button class="pill" id="open">폴더 자동 입력</button>', 68);
      r.getElementById('open').onclick = () => { collapsed = false; tick(); };
      return;
    }

    const status = await sendBg({ type: 'DEAREST_STATUS' });
    const prefs = await getPrefs();

    if (status.needFolder) {
      const r = paint(`
        <div class="card">
          <div class="hd"><b>폴더 자동 입력</b><button class="icon" id="close">✕</button></div>
          <div class="foot" style="border-top:0">
            <p class="msg">먼저 작품이 들어 있는 <b>Dearest</b> 폴더를 한 번 연결해 주세요.</p>
            <button class="btn" id="connect">Dearest 폴더 연결하기</button>
          </div>
        </div>`, 68);
      r.getElementById('close').onclick = () => { collapsed = true; tick(); };
      r.getElementById('connect').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
      return;
    }

    if (status.needPermission) {
      const r = paint(`
        <div class="card">
          <div class="hd"><b>폴더 자동 입력</b><button class="icon" id="close">✕</button></div>
          <div class="sub">${esc(status.rootName || 'Dearest')}</div>
          <div class="foot" style="border-top:0">
            <p class="msg warn">크롬을 다시 열어서 폴더 읽기 권한을 한 번 더 허용해야 해요.</p>
            <button class="btn" id="grant">폴더 읽기 권한 다시 허용</button>
          </div>
        </div>`, 68);
      r.getElementById('close').onclick = () => { collapsed = true; tick(); };
      r.getElementById('grant').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
      return;
    }

    const stories = await fetchAllMyStories(false);
    const entries = status.entries || [];
    const myMode = prefs.myMode === 'comment' ? 'comment' : 'prompt';
    const isCommentMode = myMode === 'comment';
    const rows = stories.map((s) => {
      const e = matchInEntries(entries, s);
      const ok = isCommentMode ? !!(e && e.commentFile) : !!e;
      return { ...s, entry: e, ok };
    });
    const matchedRows = rows.filter((x) => x.ok);
    const newestDate = matchedRows.reduce((best, x) => {
      const d = (x.entry.latestDir || '').slice(0, 6);
      return d > best ? d : best;
    }, '');

    // 유효하지 않은 선택 정리
    const validIds = new Set(matchedRows.map((x) => x.storyId));
    for (const id of [...mySelected]) if (!validIds.has(id)) mySelected.delete(id);

    const r = paint(`
      <div class="card">
        <div class="hd">
          <b>폴더 자동 입력</b>
          <button class="icon" id="rescan" title="폴더·목록 새로고침">↻</button>
          <button class="icon" id="folder" title="폴더 변경">⋯</button>
          <button class="icon" id="close" title="접기">×</button>
        </div>
        <div class="seg">
          <button type="button" data-mode="prompt" class="${!isCommentMode ? 'on' : ''}">프롬프트 입력</button>
          <button type="button" data-mode="comment" class="${isCommentMode ? 'on' : ''}">댓글세트 변경</button>
        </div>
        <div class="sub">${esc(status.rootName)} · 내 스토리 ${rows.length}개 중 ${matchedRows.length}개 ${isCommentMode ? '댓글세트 매칭' : '매칭'}</div>
        ${!isCommentMode ? `
        <div class="sec">
          <div style="font-size:11px;color:var(--text2)">입력할 항목</div>
          <div class="chips">
            ${ALL_KINDS.map((k) => `<label class="chip"><input type="checkbox" data-kind="${k}" ${prefs.kinds.includes(k) ? 'checked' : ''}>${KIND_LABEL[k]}</label>`).join('')}
          </div>
        </div>` : ''}
        <div class="quick">
          ${newestDate ? `<button class="mini" id="selNewest">최신(${newestDate})만</button>` : ''}
          <button class="mini" id="selAll">매칭 전체</button>
          <button class="mini" id="selNone">해제</button>
        </div>
        <div class="list">
          ${rows.length ? rows.map((x) => {
            const on = mySelected.has(x.storyId);
            const e = x.entry;
            const cnt = e ? Object.keys(e.files || {}).filter((k) => k !== 'patchnote' && prefs.kinds.includes(k)).length : 0;
            const hasP = !!(e?.files?.patchnote && prefs.kinds.includes('patchnote'));
            const detail = isCommentMode
              ? (x.ok ? `${esc(e.latestDir)}${e.subDir ? '/' + esc(e.subDir) : ''} · 댓글세트${x.visibility === 'private' ? ' (비공개)' : ''}` : (e ? `${esc(e.latestDir)} · 댓글세트 파일 없음` : '일치하는 폴더 없음'))
              : (e ? `${esc(e.latestDir)}${e.subDir ? '/' + esc(e.subDir) : ''} · ${cnt}개${hasP ? '+패치' : ''}` : '일치하는 폴더 없음');
            return `<div class="row ${x.ok ? '' : 'miss'}">
              <input type="checkbox" data-sid="${esc(x.storyId)}" ${on ? 'checked' : ''} ${x.ok ? '' : 'disabled'}>
              <span class="badge ${x.isAdult ? 'us' : 's'}">${x.isAdult ? 'US' : 'S'}</span>
              <div class="main">
                <div class="t" title="${esc(x.name)}">${esc(x.name)}</div>
                <div class="d">${detail}</div>
              </div>
              ${x.ok ? `<button class="go1" data-one="${esc(x.storyId)}" title="이 작품만 바로 실행">▶</button>` : ''}
            </div>`;
          }).join('') : '<p class="msg" style="padding:10px">작품 목록을 읽는 중이에요. 잠시 후 ↻를 눌러 주세요.</p>'}
        </div>
        <div class="foot">
          <button class="btn" id="startBatch" ${mySelected.size && (isCommentMode || prefs.kinds.length) ? '' : 'disabled'}>
            선택한 ${mySelected.size}개 ${isCommentMode ? '댓글세트 순서대로 시작' : '순서대로 자동 입력'}
          </button>
        </div>
      </div>`, 68);

    const startItems = async (pickedRows) => {
      const p = await getPrefs();
      if (!pickedRows.length) return;
      if (!isCommentMode && !p.kinds.length) return;
      const job = {
        running: true,
        mode: myMode,
        owner: TAB_ID,
        kinds: p.kinds,
        index: 0,
        phase: 'goto',
        items: pickedRows.map((x) => ({
          storyId: x.storyId,
          sourceId: x.sourceId || x.storyId,
          id: x.id || x.storyId,
          domOnly: !!x.domOnly,
          name: x.name,
          isAdult: x.isAdult,
          entry: x.entry,
          status: 'wait',
          error: '',
        })),
      };
      await setJob(job);
      tick();
    };

    r.querySelectorAll('[data-mode]').forEach((b) => {
      b.onclick = async () => {
        mySelected.clear();
        await setPrefs({ myMode: b.dataset.mode });
        tick();
      };
    });
    r.getElementById('close').onclick = () => { collapsed = true; tick(); };
    r.getElementById('folder').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
    r.getElementById('rescan').onclick = async () => { await sendBg({ type: 'DEAREST_SCAN', force: true }); await fetchAllMyStories(true); tick(); };
    r.getElementById('selNewest')?.addEventListener('click', () => {
      mySelected = new Set(matchedRows.filter((x) => (x.entry.latestDir || '').startsWith(newestDate)).map((x) => x.storyId));
      tick();
    });
    r.getElementById('selAll').onclick = () => { mySelected = new Set(matchedRows.map((x) => x.storyId)); tick(); };
    r.getElementById('selNone').onclick = () => { mySelected.clear(); tick(); };
    r.querySelectorAll('[data-kind]').forEach((el) => {
      el.onchange = async () => {
        const next = [...r.querySelectorAll('[data-kind]:checked')].map((x) => x.dataset.kind);
        await setPrefs({ kinds: next });
        tick();
      };
    });
    r.querySelectorAll('[data-sid]').forEach((el) => {
      el.onchange = () => {
        const id = el.dataset.sid;
        if (el.checked) mySelected.add(id); else mySelected.delete(id);
        const btn = r.getElementById('startBatch');
        btn.disabled = !mySelected.size;
        btn.textContent = `선택한 ${mySelected.size}개 ${isCommentMode ? '댓글세트 순서대로 시작' : '순서대로 자동 입력'}`;
      };
    });
    r.querySelectorAll('[data-one]').forEach((el) => {
      el.onclick = () => {
        const row = matchedRows.find((x) => x.storyId === el.dataset.one);
        if (row) startItems([row]);
      };
    });
    r.getElementById('startBatch').onclick = () => {
      const picked = matchedRows.filter((x) => mySelected.has(x.storyId));
      startItems(picked);
    };
  }

  // ---------- /builder/story(수정 화면) 개별 자동 인식 패널 ----------
  async function renderEditIdle() {
    const sid = editStoryId();
    if (!sid) return hide();
    const meta = await readEditMeta();
    const prefs = await getPrefs();

    const matchedRes = meta?.name
      ? await sendBg({ type: 'DEAREST_MATCH', name: meta.name, isAdult: meta.isAdult })
      : await sendBg({ type: 'DEAREST_STATUS' });

    if (matchedRes.needFolder) {
      if (collapsed) {
        const r = paint('<button class="pill" id="open">폴더 자동 입력</button>', 108);
        r.getElementById('open').onclick = () => { collapsed = false; tick(); };
        return;
      }
      const r = paint(`
        <div class="card">
          <div class="hd"><b>폴더 자동 입력</b><button class="icon" id="close">✕</button></div>
          <div class="foot" style="border-top:0">
            <p class="msg">Dearest 폴더를 연결하면 이 작품의 최신 폴더를 알아서 불러와요.</p>
            <button class="btn" id="connect">Dearest 폴더 연결하기</button>
          </div>
        </div>`, 108);
      r.getElementById('close').onclick = () => { collapsed = true; tick(); };
      r.getElementById('connect').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
      return;
    }

    if (matchedRes.needPermission) {
      const r = paint('<button class="pill" id="grant">폴더 권한 허용</button>', 108);
      r.getElementById('grant').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
      return;
    }

    const entry = matchedRes.entry || null;
    if (collapsed) {
      const label = entry ? `${entry.latestDir} · 자동 입력` : '폴더 자동 입력';
      const r = paint(`<button class="pill" id="open">${esc(label)}</button>`, 108);
      r.getElementById('open').onclick = () => { collapsed = false; tick(); };
      // "수정 화면 열면 바로 자동 시작"이 켜져 있으면 첫 진입 시 즉시 자동 입력!
      if (entry && prefs.autoRunOnEdit && editAutoRanKey !== `${sid}:${entry.latestDir}`) {
        editAutoRanKey = `${sid}:${entry.latestDir}`;
        collapsed = false;
        runSingleEdit(meta, entry, prefs.kinds);
      }
      return;
    }

    const availKinds = entry ? ALL_KINDS.filter((k) => !!entry.files?.[k]) : [];
    const activeKinds = availKinds.filter((k) => prefs.kinds.includes(k));
    const r = paint(`
      <div class="card">
        <div class="hd">
          <b>폴더 자동 입력</b>
          <button class="icon" id="rescan" title="최신 폴더 다시 찾기">↻</button>
          <button class="icon" id="close" title="접기">✕</button>
        </div>
        <div class="sub">${meta?.name ? `${meta.isAdult ? '[US] ' : '[S] '}${esc(meta.name)}` : '작품 정보 읽는 중…'}</div>
        ${entry ? `
          <div class="sec">
            <div style="font-weight:600;font-size:12px">${esc(entry.latestDir)}${entry.subDir ? ` / ${esc(entry.subDir)}` : ''}</div>
            <div style="font-size:11px;color:var(--text2);margin-top:2px">${esc(entry.pathLabel)}</div>
            <div class="chips" style="margin-top:8px">
              ${ALL_KINDS.map((k) => {
                const has = !!entry.files?.[k];
                return `<label class="chip ${has ? '' : 'dim'}"><input type="checkbox" data-kind="${k}" ${has && prefs.kinds.includes(k) ? 'checked' : ''} ${has ? '' : 'disabled'}>${KIND_LABEL[k]}</label>`;
              }).join('')}
            </div>
          </div>
          <div class="foot">
            <label class="opt"><input type="checkbox" id="autoRun" ${prefs.autoRunOnEdit ? 'checked' : ''}>수정 화면 열면 바로 자동 입력 시작</label>
            <p class="msg" id="editMsg"></p>
            <button class="btn" id="runOne" ${activeKinds.length ? '' : 'disabled'}>최신 폴더 자동 입력 (+ 패치노트)</button>
          </div>
        ` : `
          <div class="foot" style="border-top:0">
            <p class="msg warn">Dearest 안에서 이 작품(${esc(meta?.name || '?')} · ${meta?.isAdult ? 'US' : 'S'})과 일치하는 최신 폴더를 못 찾았어요.</p>
            <button class="btn sub" id="folder">폴더 확인/변경</button>
          </div>
        `}
      </div>`, 108);

    r.getElementById('close').onclick = () => { collapsed = true; tick(); };
    r.getElementById('rescan').onclick = async () => { await sendBg({ type: 'DEAREST_SCAN', force: true }); tick(); };
    r.getElementById('folder')?.addEventListener('click', () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true }));
    r.querySelectorAll('[data-kind]').forEach((el) => {
      el.onchange = async () => {
        const chosen = [...r.querySelectorAll('[data-kind]:checked')].map((x) => x.dataset.kind);
        // 이 폴더에 없는 항목은 기존 prefs 유지
        const keepUnavailable = prefs.kinds.filter((k) => !entry.files?.[k]);
        await setPrefs({ kinds: [...new Set([...chosen, ...keepUnavailable])] });
        tick();
      };
    });
    r.getElementById('autoRun')?.addEventListener('change', async (ev) => {
      await setPrefs({ autoRunOnEdit: ev.target.checked });
    });
    r.getElementById('runOne')?.addEventListener('click', async () => {
      const p = await getPrefs();
      runSingleEdit(meta, entry, p.kinds);
    });
  }

  async function runSingleEdit(meta, entry, kinds) {
    const r = paint(`
      <div class="card">
        <div class="hd"><b>폴더 자동 입력 중</b></div>
        <div class="sub">${meta?.isAdult ? '[US] ' : '[S] '}${esc(meta?.name || entry.title)} · ${esc(entry.latestDir)}</div>
        <div class="foot" style="border-top:0">
          <p class="msg">최신 폴더 파일을 읽어 프롬프트와 패치노트를 입력하고 있어요…</p>
        </div>
      </div>`, 108);
    const res = await runAutofillWithDearest({
      name: meta?.name || entry.title,
      isAdult: meta?.isAdult,
      entry,
      kinds,
      autoConfirmPatch: true,
    });
    if (res?.ok) {
      const r2 = paint(`
        <div class="card">
          <div class="hd"><b>자동 입력 완료</b><button class="icon" id="close">✕</button></div>
          <div class="sub">${esc(meta?.name || entry.title)} · ${esc(entry.latestDir)}</div>
          <div class="foot" style="border-top:0">
            <p class="msg ok">프롬프트 입력과 패치노트 붙여넣기가 끝났어요. 내용을 확인한 뒤 [등록]을 눌러 주세요!</p>
            <button class="btn sub" id="back">닫기</button>
          </div>
        </div>`, 108);
      r2.getElementById('close').onclick = () => { collapsed = true; tick(); };
      r2.getElementById('back').onclick = () => { collapsed = true; tick(); };
    } else {
      const r2 = paint(`
        <div class="card">
          <div class="hd"><b>자동 입력 멈춤</b><button class="icon" id="close">✕</button></div>
          <div class="foot" style="border-top:0">
            <p class="msg bad">${esc(res?.error || '자동 입력을 완료하지 못했어요.')}</p>
            <div class="btns">
              ${res?.needPermission ? '<button class="btn" id="perm">폴더 권한 허용</button>' : ''}
              <button class="btn sub" id="retry">다시 열기</button>
            </div>
          </div>
        </div>`, 108);
      r2.getElementById('perm')?.addEventListener('click', () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true }));
      r2.getElementById('close').onclick = () => { collapsed = true; tick(); };
      r2.getElementById('retry').onclick = () => tick();
    }
  }

  // ---------- /detail/<storyId>(작품 상세) 댓글세트 개별 자동 인식 ----------
  async function readDetailStoryInfo(did) {
    const mine = await fetchAllMyStories(false);
    const hit = mine.find((s) => s.sourceId === did || s.storyId === did || s.id === did);
    if (hit) return { name: hit.name, isAdult: hit.isAdult };
    const h = document.querySelector('h1,h2');
    const name = (h?.textContent || document.title || '').replace(/\s*[-|·]\s*크랙.*$/i, '').trim();
    const pageText = document.body?.innerText?.slice(0, 1200) || '';
    const isAdult = pageText.includes('언세이프티') ? true : (pageText.includes('세이프티') || /\s*ˢᵃᶠᵉᵗʸ\s*$/u.test(name) ? false : null);
    return name ? { name, isAdult } : null;
  }

  async function renderDetailIdle() {
    const did = detailStoryId();
    if (!did) return hide();
    const info = await readDetailStoryInfo(did);
    const prefs = await getPrefs();
    const matchedRes = info?.name
      ? await sendBg({ type: 'DEAREST_MATCH', name: info.name, isAdult: info.isAdult })
      : await sendBg({ type: 'DEAREST_STATUS' });

    if (matchedRes.needFolder) return hide();
    if (matchedRes.needPermission) {
      const r = paint('<button class="pill" id="grant">폴더 권한 허용</button>', 68);
      r.getElementById('grant').onclick = () => sendBg({ type: 'DEAREST_OPEN_PICKER', autoClose: true });
      return;
    }

    const entry = matchedRes.entry || null;
    if (!entry?.commentFile) {
      if (collapsed) return hide();
      const r = paint(`
        <div class="card">
          <div class="hd"><b>댓글세트 자동 열기</b><button class="icon" id="close">×</button></div>
          <div class="foot" style="border-top:0">
            <p class="msg warn">이 작품(${esc(info?.name || '?')})의 최신 폴더에서 댓글세트 파일을 찾지 못했어요.</p>
          </div>
        </div>`, 68);
      r.getElementById('close').onclick = () => { collapsed = true; tick(); };
      return;
    }

    if (collapsed) {
      const r = paint(`<button class="pill" id="open">${esc(entry.latestDir)} · 댓글세트</button>`, 68);
      r.getElementById('open').onclick = () => { collapsed = false; tick(); };
      return;
    }

    const r = paint(`
      <div class="card">
        <div class="hd">
          <b>댓글세트 자동 열기</b>
          <button class="icon" id="rescan" title="최신 폴더 다시 찾기">↻</button>
          <button class="icon" id="close" title="접기">×</button>
        </div>
        <div class="sub">${info?.isAdult ? '[US] ' : '[S] '}${esc(info?.name || entry.title)}</div>
        <div class="sec">
          <div style="font-weight:600;font-size:12px">${esc(entry.latestDir)}${entry.subDir ? ` / ${esc(entry.subDir)}` : ''}</div>
          <div style="font-size:11px;color:var(--text2);margin-top:2px">${esc(entry.commentFileName)}</div>
        </div>
        <div class="foot">
          <p class="msg" id="detailMsg"></p>
          <button class="btn" id="openSet">최신 댓글세트 불러오기</button>
        </div>
      </div>`, 68);

    r.getElementById('close').onclick = () => { collapsed = true; tick(); };
    r.getElementById('rescan').onclick = async () => { await sendBg({ type: 'DEAREST_SCAN', force: true }); tick(); };
    r.getElementById('openSet').onclick = async () => {
      const msg = r.getElementById('detailMsg');
      msg.className = 'msg';
      msg.textContent = '댓글세트를 불러와서 댓글을 확인하는 중…';
      const res = await runCommentSetWithDearest({ name: info?.name || entry.title, isAdult: info?.isAdult, entry });
      if (res?.ok) {
        msg.className = 'msg ok';
        msg.textContent = '아래 「대댓글 바꾸기」 창에서 확인해 주세요.';
      } else {
        msg.className = 'msg bad';
        msg.textContent = res?.error || '불러오지 못했어요.';
      }
    };
  }

  // reply/content.js에서 대댓글 바꾸기가 완료되면 일괄 댓글 모드 자동 진행 안내
  window.addEventListener('CRACK_REPLY_RUN_DONE', async (ev) => {
    if (!ev?.detail?.ok) return;
    const job = await getJob();
    if (!job || !job.running || job.owner !== TAB_ID || job.mode !== 'comment' || job.phase !== 'review') return;
    const item = job.items[job.index];
    if (!item) return;
    item.status = 'done';
    await setJob(job);
    const next = job.items[job.index + 1];
    if (!next) {
      job.running = false;
      await setJob(job);
      renderBatchBanner(job, `모든 작품의 댓글 변경이 끝났어요! (${job.items.filter((x) => x.status === 'done').length}개)`);
      return;
    }
    renderBatchBanner(job, `✓ ${item.name} 변경 완료! 3초 뒤 다음 작품(${next.name})으로 이동해요…`, false, { countdown: true });
    clearCommentNextTimer();
    commentNextTimer = setTimeout(() => advanceBatchToNext(true), 3000);
  });

  // ---------- 메인 루프 (SPA 라우팅 & 포커스 복귀 감지) ----------
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const job = await getJob();
      if (job && (job.running || (job.owner === TAB_ID && job.items?.length))) {
        await stepBatch(job);
        return;
      }
      if (isMyPage()) await renderMyIdle();
      else if (editStoryId()) await renderEditIdle();
      else if (detailStoryId()) await renderDetailIdle();
      else hide();
    } finally {
      busy = false;
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _s, reply) => {
      if (msg?.type === 'DEAREST_OPEN_PANEL') {
        collapsed = false;
        tick();
        reply?.({ ok: true });
      }
    });
  }

  // folder.html에서 권한 허용 후 크랙 탭으로 돌아오면 자동 갱신/재개
  window.addEventListener('focus', () => {
    if (isMyPage() || editStoryId() || detailStoryId()) setTimeout(() => tick(), 350);
  });

  // Next.js SPA 페이지 전환 감지 (/detail/<id> 안에서 탭 전환으로 쿼리/해시만 바뀌는 건 무시)
  const routeKey = () => location.pathname === '/builder/story' ? location.pathname + location.search : location.pathname;
  let lastRoute = routeKey();
  setInterval(() => {
    const cur = routeKey();
    if (cur !== lastRoute) {
      lastRoute = cur;
      setTimeout(() => tick(), 600);
    }
  }, 600);

  setTimeout(() => tick(), 900);
})();
