/*
 * 크랙 툴박스 - 대댓글 바꾸기
 *
 * 머릿말(＾ 0o0 / ミ ・ 。・ ミ / —○———○———)로 시작하는 댓글의 대댓글을
 * 지우고 새로 단다.
 *
 * 1) 팝업 「댓글 세트 넣기」로 .md 파일을 고르면, 파일의 제목 줄(예: 🎮 PLAY - 시작설정 · 단축어)과
 *    같은 댓글을 화면에서 찾아 (대댓1)(대댓2)… 내용으로 바꾼다.
 * 2) 댓글 옆 [↻ 대댓글] 버튼은 그 댓글 하나만 연다. 세트를 넣었으면 세트 내용, 아니면 지금 대댓글 그대로.
 *
 * - 클릭·입력만 대신한다. 크랙 API·토큰은 다루지 않는다.
 * - 지우기 전에 원문을 .txt 로 내려받고 chrome.storage 에도 남긴다(최근 50건).
 * - 입력칸 글자 수(1000자)를 넘는 대댓글은 문단 단위로 나눠 여러 개로 단다.
 */
(() => {
  'use strict';
  if (window.top !== window || window.__crackReplyRewriter) return;
  window.__crackReplyRewriter = true;

  // ───────── 설정 ─────────
  const HEADER_TEST = (t) => /0o0/.test(t) && /ミ/.test(t) && /—○/.test(t);
  const BACKUP_KEY = 'crackReplyRewriterBackups';
  const SET_KEY = 'crackReplyRewriterSet';
  const STEP_TIMEOUT = 12000;
  const DEFAULT_MAX = 1000;

  // ───────── 유틸 ─────────
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (a, b) => sleep(a + Math.random() * (b - a));
  async function waitFor(fn, timeout = STEP_TIMEOUT, every = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(every);
    }
    return null;
  }
  // Radix 메뉴는 pointerdown 으로 열린다
  function realClick(el) {
    try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) { el.scrollIntoView({ block: 'center' }); }
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }
  async function safeClick(el) {
    try { el.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) { el.scrollIntoView({ block: 'center' }); }
    await new Promise((r) => requestAnimationFrame(() => r()));
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }
  const isVisible = (el) => !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden');
  // React 가 관리하는 textarea 에 값 넣기
  function setReactValue(ta, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    ta.focus();
    setter.call(ta, value);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').replace(/[︎️‍]/g, '').replace(/\s+/g, '').trim();
  const cs = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  async function saveBackup(entry) {
    try {
      if (cs) {
        const cur = (await cs.get(BACKUP_KEY))[BACKUP_KEY] || [];
        cur.unshift(entry);
        await cs.set({ [BACKUP_KEY]: cur.slice(0, 50) });
        return;
      }
    } catch (e) { /* 아래로 */ }
    try {
      const cur = JSON.parse(localStorage.getItem(BACKUP_KEY) || '[]');
      cur.unshift(entry);
      localStorage.setItem(BACKUP_KEY, JSON.stringify(cur.slice(0, 50)));
    } catch (e) {}
  }
  function downloadText(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');

  // ───────── 댓글 세트 파일 읽기 ─────────
  // 머릿말 3줄 + 제목 줄, 그 아래 (대댓1) (대댓2) … 구간
  function parseSet(text) {
    const s = String(text || '').replace(/\r\n?/g, '\n');
    const lines = s.split('\n');
    const starts = [];
    lines.forEach((l, i) => { if (/^\s*＾\s*0o0/.test(l) || /^\s*\^\s*0o0/.test(l)) starts.push(i); });
    const out = [];
    starts.forEach((st, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] : lines.length;
      const body = lines.slice(st, end);
      // 제목 = 머릿말 3줄 다음의 첫 비어있지 않은 줄
      let ti = 3; while (ti < body.length && !body[ti].trim()) ti++;
      const title = (body[ti] || '').trim();
      const header = body.slice(0, ti + 1).join('\n').trim();
      const replies = [];
      let cur = null;
      for (const l of body.slice(ti + 1)) {
        const m = l.match(/^\s*\(\s*대댓\s*(\d+)\s*\)\s*$/);
        if (m) { cur = []; replies.push(cur); continue; }
        if (cur) cur.push(l);
      }
      out.push({ title, header, replies: replies.map((r) => r.join('\n').replace(/^\n+|\s+$/g, '')).filter(Boolean) });
    });
    return out.filter((b) => b.title);
  }

  // 글자 수 넘으면 빈 줄 → 줄 → 글자 순으로 나눈다
  function splitLong(text, max) {
    if (text.length <= max) return [text];
    const parts = [];
    let buf = '';
    const push = () => { if (buf.trim()) parts.push(buf.replace(/^\n+|\s+$/g, '')); buf = ''; };
    const units = text.split(/(\n\s*\n)/); // 문단 + 구분자
    for (const u of units) {
      if ((buf + u).length <= max) { buf += u; continue; }
      push();
      if (u.length <= max) { buf = u; continue; }
      for (const line of u.split('\n')) {
        const add = (buf ? '\n' : '') + line;
        if ((buf + add).length <= max) { buf += add; continue; }
        push();
        let rest = line;
        while (rest.length > max) { parts.push(rest.slice(0, max)); rest = rest.slice(max); }
        buf = rest;
      }
    }
    push();
    return parts;
  }

  // ───────── 화면 읽기 ─────────
  const commentBlockOf = (replyBtn) => replyBtn.closest('div.border-b') || replyBtn.closest('div.py-5')?.parentElement;
  const replyBtnOf = (block) => block.querySelector('button[aria-label^="답글"]');
  const bodyOf = (el) => el.querySelector('span.whitespace-pre-line');
  const isHeaderComment = (block) => HEADER_TEST(bodyOf(block)?.textContent || '');
  const titleOf = (block) => (bodyOf(block)?.textContent || '').trim().split('\n').map((s) => s.trim()).filter(Boolean).pop() || '';
  const authorOf = (el) => el.innerText.split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
  const replyItems = (block) => [...block.querySelectorAll('div.pl-9')].filter((el) => bodyOf(el) && el.querySelector('button[aria-label="댓글 옵션 더보기"]'));
  const readReply = (item) => ({ author: authorOf(item), text: bodyOf(item).textContent });
  const findTextarea = (block) => block.querySelector('textarea');
  const findSubmit = (block) => [...block.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '등록');

  function headerBlocks() {
    const out = [];
    document.querySelectorAll('button[aria-label^="답글"]').forEach((btn) => {
      const block = commentBlockOf(btn);
      if (block && replyBtnOf(block) === btn && isHeaderComment(block) && !out.includes(block)) out.push(block);
    });
    return out;
  }

  // 답글 버튼의 "답글 N개" = 실제 대댓글 수 (화면에는 10개까지만 보이고 나머지는 [더보기])
  const replyCount = (block) => Number(((replyBtnOf(block)?.getAttribute('aria-label') || '').match(/\d+/) || [0])[0]);
  function moreBtnOf(block, skip = null) {
    const replyBtn = replyBtnOf(block);
    return [...block.querySelectorAll('button')].find((b) => {
      if (skip && skip.has(b)) return false;
      if (!isVisible(b) || b.disabled) return false;
      const t = (b.textContent || '').trim();
      if (!/^(?:답글\s*)?(?:\d+\s*개\s*)?더보기$/.test(t)) return false;
      if (b.closest('span.whitespace-pre-line')) return false;
      // 개별 대댓글 본문의 텍스트 펼치기 [더보기]는 제외 (페이지네이션 버튼만 클릭)
      const inReply = b.closest('div.pl-9');
      if (inReply && inReply.querySelector('button[aria-label="댓글 옵션 더보기"]')) return false;
      // 원댓글 본문의 텍스트 펼치기 [더보기](답글 버튼보다 위)도 제외
      if (replyBtn && !(replyBtn.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      return true;
    }) || null;
  }

  async function expandAll(block) {
    const expectedTotal = replyCount(block);
    const tried = new WeakSet();
    let stalls = 0;
    for (let i = 0; i < 30; i++) {
      if (expectedTotal > 0 && replyItems(block).length >= expectedTotal) break;
      const more = moreBtnOf(block, tried);
      if (!more) break;
      const n = replyItems(block).length;
      await safeClick(more);
      const changed = await waitFor(() => replyItems(block).length > n || !more.isConnected || !isVisible(more), 4000);
      if (!changed || replyItems(block).length <= n) {
        tried.add(more);
        stalls++;
        if (stalls >= 2) break;
      } else {
        stalls = 0;
      }
      await sleep(220);
    }
  }

  async function ensureExpanded(block) {
    const btn = replyBtnOf(block);
    if (!btn) throw new Error('답글 버튼을 찾지 못했어요.');
    const isOpen = () => btn.getAttribute('aria-expanded') === 'true' || !!findTextarea(block);
    if (!isOpen()) {
      await safeClick(btn);
      let opened = await waitFor(isOpen, 6000);
      if (!opened) {
        btn.click();
        opened = await waitFor(isOpen, 6000);
      }
      if (!opened) throw new Error('답글 목록을 열지 못했어요.');
      const expected = Math.min(replyCount(block), 10);
      if (expected > 0) {
        await waitFor(() => block.querySelectorAll('div.pl-9').length >= expected, 4000);
      }
      await sleep(250);
    }
    await expandAll(block);
  }

  // ───────── 삭제 / 등록 ─────────
  async function deleteReply(block, item) {
    const before = replyItems(block).length, beforeN = replyCount(block);
    const optBtn = item.querySelector('button[aria-label="댓글 옵션 더보기"]');
    if (!optBtn) throw new Error('대댓글 옵션 버튼(⋯)을 찾지 못했어요.');
    await safeClick(optBtn);
    const del = await waitFor(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => (e.textContent || '').trim() === '삭제하기'), 5000);
    if (!del) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      throw new Error('삭제하기 메뉴가 없어요. 내 대댓글이 아니거나 다른 계정으로 로그인돼 있어요.');
    }
    await safeClick(del);
    const ok = await waitFor(() => {
      const dlg = [...document.querySelectorAll('[role="alertdialog"],[role="dialog"]')].pop();
      if (!dlg) return null;
      return [...dlg.querySelectorAll('button')].reverse().find((b) => /^(삭제|삭제하기|확인|네)$/.test((b.textContent || '').trim()));
    }, 3000);
    if (ok) await safeClick(ok);
    const gone = await waitFor(() => replyCount(block) < beforeN || !item.isConnected || replyItems(block).length < before);
    if (!gone) throw new Error('삭제가 반영되지 않았어요.');
  }

  async function postReply(block, text) {
    await ensureExpanded(block);
    const ta = await waitFor(() => findTextarea(block));
    if (!ta) throw new Error('답글 입력칸을 찾지 못했어요.');
    const beforeN = replyCount(block);
    setReactValue(ta, text);
    const btn = await waitFor(() => { const b = findSubmit(block); return b && !b.disabled ? b : null; }, 4000);
    if (!btn) throw new Error('등록 버튼이 켜지지 않았어요.');
    await safeClick(btn);
    // "답글 N개" 숫자가 늘면 등록된 것 (10개 넘으면 새 글이 [더보기] 뒤에 숨어서 목록만 보면 안 됨)
    const ok = await waitFor(() => replyCount(block) > beforeN, 15000);
    if (!ok) {
      const left = findTextarea(block)?.value;
      throw new Error(left ? '등록이 안 됐어요. 입력칸에 글이 그대로 남아 있어요.' : '등록됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.');
    }
    await waitFor(() => !findTextarea(block)?.value, 3000);
    await expandAll(block);
  }

  // 맨 위 댓글 입력칸 (댓글 덩어리 밖에 있는 textarea)
  function topComposer() {
    const ta = [...document.querySelectorAll('textarea')].find((t) => !t.closest('div.border-b') && !t.closest('#crack-reply-rewriter'));
    if (!ta) return null;
    let c = ta, btn = null;
    for (let i = 0; i < 6 && c && !btn; i++) { c = c.parentElement; btn = c && [...c.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '등록'); }
    return btn ? { ta, btn } : null;
  }
  const blockByTitle = (title) => headerBlocks().find((b) => norm(titleOf(b)) === norm(title));

  async function postTopComment(text, title) {
    const c = topComposer();
    if (!c) throw new Error('댓글 입력칸을 찾지 못했어요.');
    setReactValue(c.ta, text);
    const btn = await waitFor(() => { const x = topComposer(); return x && !x.btn.disabled ? x.btn : null; }, 4000);
    if (!btn) throw new Error('댓글 등록 버튼이 켜지지 않았어요.');
    await safeClick(btn);
    const block = await waitFor(() => blockByTitle(title));
    if (!block) throw new Error('새 댓글이 화면에 나타나지 않았어요.');
    await sleep(500);
    return block;
  }

  // ───────── 상태 ─────────
  let loadedSet = null; // { name, blocks: [{title, header, replies}] }
  let host = null, root = null;
  let running = false, stopAsked = false;
  let loading = false, loadCancel = null, suppressDecorate = false;
  const closePanel = () => { if (running || loading) return; host?.remove(); host = null; root = null; };

  // ───────── 패널 (버전 설정 창과 같은 모양) ─────────
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Apple SD Gothic Neo", "Pretendard", "Malgun Gothic", system-ui, sans-serif; letter-spacing: -0.01em; }
    .card {
      --accent:#007AFF; --accent-soft:rgba(0,122,255,.2); --text:#1D1D1F; --text2:#6E6E73; --sep:rgba(60,60,67,.18);
      --fill:rgba(120,120,128,.12); --fill2:rgba(120,120,128,.2); --field:#FFFFFF; --glass:rgba(242,242,247,.94);
      --glass-border:rgba(255,255,255,.65); --ring:rgba(0,0,0,.1); --ok:#1A7F37; --warn:#B25F00; --danger:#D70015; --shadow:0 22px 60px rgba(0,0,0,.22);
      color-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      .card {
        --accent:#0A84FF; --accent-soft:rgba(10,132,255,.3); --text:#F5F5F7; --text2:#A1A1A6; --sep:rgba(84,84,88,.6);
        --fill:rgba(120,120,128,.24); --fill2:rgba(120,120,128,.34); --field:rgba(120,120,128,.24); --glass:rgba(30,30,32,.9);
        --glass-border:rgba(255,255,255,.1); --ring:rgba(0,0,0,.5); --ok:#30D158; --warn:#FFB340; --danger:#FF453A; --shadow:0 22px 60px rgba(0,0,0,.55);
        color-scheme: dark;
      }
    }
    .card { width: 380px; max-width: calc(100vw - 32px); max-height: calc(100vh - 100px); display: flex; flex-direction: column;
            background: var(--glass); color: var(--text); border: .5px solid var(--glass-border); border-radius: 16px;
            font-size: 13px; line-height: 1.45; box-shadow: 0 0 0 .5px var(--ring), var(--shadow);
            -webkit-backdrop-filter: blur(30px) saturate(180%); backdrop-filter: blur(30px) saturate(180%); word-break: keep-all; }
    .card.mini .body, .card.mini .foot { display: none; }
    .hd { display: flex; align-items: center; gap: 8px; padding: 12px 14px 8px; }
    .hd b { font-size: 15px; font-weight: 700; flex: 1; }
    .icon { width: 24px; height: 24px; border-radius: 12px; background: var(--fill); border: 0; color: var(--text2); cursor: pointer; font-size: 14px; line-height: 1; padding: 0; }
    .icon:hover { background: var(--fill2); color: var(--text); }
    .sub { color: var(--text2); font-size: 12px; padding: 0 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .stats { display: flex; gap: 6px; padding: 8px 14px 0; flex-wrap: wrap; }
    .stat { background: var(--fill); border-radius: 8px; padding: 4px 8px; font-size: 12px; color: var(--text2); }
    .stat b { color: var(--text); font-variant-numeric: tabular-nums; }
    .body { overflow: auto; padding: 8px 10px; flex: 1; min-height: 60px; }
    .row { border-radius: 10px; padding: 8px; display: flex; gap: 8px; align-items: flex-start; }
    .row:hover { background: var(--fill); }
    .row input[type=checkbox] { margin: 3px 0 0; accent-color: var(--accent); }
    .row .main { flex: 1; min-width: 0; }
    .row .t { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row .d { color: var(--text2); font-size: 12px; }
    .row .st { font-size: 13px; width: 18px; text-align: center; }
    .badge { display: inline-block; font-size: 10.5px; font-weight: 600; border-radius: 5px; padding: 0 5px; margin-right: 4px; vertical-align: 1px; }
    .badge.new { background: var(--accent-soft); color: var(--accent); }
    .badge.split { background: var(--fill2); color: var(--text2); }
    .badge.bad { background: rgba(215,0,21,.12); color: var(--danger); }
    .edit { color: var(--accent); font-size: 12px; background: none; border: 0; padding: 0; cursor: pointer; }
    .eds { margin-top: 6px; }
    .eds .cap { display: flex; justify-content: space-between; font-size: 11px; color: var(--text2); margin-top: 6px; }
    .eds .cap .over { color: var(--danger); font-weight: 600; }
    textarea { width: 100%; margin-top: 2px; background: var(--field); color: var(--text); border: .5px solid var(--sep); border-radius: 8px;
               padding: 6px 8px; font-size: 12px; line-height: 1.4; outline: none; resize: vertical; min-height: 64px; }
    textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    .note { margin: 4px 8px 8px; padding: 8px 10px; border-radius: 10px; background: var(--fill); color: var(--text2); font-size: 12px; }
    .note.warn { color: var(--warn); }
    .foot { padding: 10px 14px 14px; border-top: .5px solid var(--sep); }
    .opt { display: flex; align-items: center; gap: 6px; color: var(--text2); font-size: 12px; margin-bottom: 4px; cursor: pointer; }
    .opt input { accent-color: var(--accent); margin: 0; }
    .btns { display: flex; gap: 8px; margin-top: 10px; }
    .btn { flex: 1; border: 0; border-radius: 8px; padding: 9px; font-size: 13px; font-weight: 600; cursor: pointer; background: var(--accent); color: #fff; }
    .btn:hover { filter: brightness(.96); }
    .btn:disabled { opacity: .45; cursor: default; }
    .btn.gray { flex: 0 0 auto; background: var(--fill); color: var(--text); padding: 9px 12px; }
    .btn.danger { background: var(--danger); }
    .bar { height: 6px; background: var(--fill); border-radius: 99px; overflow: hidden; margin: 2px 0 8px; }
    .bar i { display: block; height: 100%; background: var(--accent); transition: width .3s; }
    .msg { font-size: 12.5px; white-space: pre-wrap; }
    .msg.good { color: var(--ok); } .msg.bad { color: var(--danger); }
  `;

  function mount() {
    if (!host || !host.isConnected) {
      host = document.createElement('div');
      host.id = 'crack-reply-rewriter';
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000;';
      root = host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
    }
    return root;
  }

  // targets: [{ block, create, title, header, author, oldReplies:[{author,text}], newReplies:[string], source }]
  // missing: 세트에는 있는데 화면에 없고, 새로 쓸 수도 없는 제목
  function showPanel(targets, missing = [], heading = '') {
    if (running) return;
    const r = mount();
    const max = Math.max(...targets.map((t) => { const ta = t.block && findTextarea(t.block); return ta && ta.maxLength > 0 ? ta.maxLength : DEFAULT_MAX; }), 0) || DEFAULT_MAX;
    // 편집 상태
    const st = targets.map((t) => ({ on: true, texts: [...t.newReplies], open: false }));
    const opts = { split: true, file: true };
    let armed = 0; // 확인 대기 타이머

    const oldMine = (t) => (t.create ? [] : t.oldReplies.filter((x) => x.author === t.author));
    const postsOf = (i) => {
      const raw = st[i].texts.map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim());
      return opts.split ? raw.flatMap((x) => splitLong(x, max)) : raw;
    };
    const plan = () => targets.map((t, i) => ({ ...t, i, on: st[i].on, posts: postsOf(i), old: oldMine(t) }));

    function render() {
      const ps = plan(), sel = ps.filter((p) => p.on);
      const del = sel.reduce((a, p) => a + p.old.length, 0), add = sel.reduce((a, p) => a + p.posts.length, 0);
      const mk = sel.filter((p) => p.create).length, over = sel.some((p) => p.posts.some((x) => x.length > max));
      const empty = sel.some((p) => !p.posts.length);
      r.innerHTML = `<style>${CSS}</style>
        <div class="card">
          <div class="hd"><b>대댓글 바꾸기</b><button class="icon" data-min title="접기">–</button><button class="icon" data-x title="닫기">✕</button></div>
          <div class="sub">${esc(heading)}</div>
          <div class="stats">
            <span class="stat">댓글 <b>${sel.length}</b></span>
            ${mk ? `<span class="stat">새로 쓰기 <b>${mk}</b></span>` : ''}
            <span class="stat">지울 대댓글 <b>${del}</b></span>
            <span class="stat">달 대댓글 <b>${add}</b></span>
          </div>
          <div class="body">
            ${missing.length ? `<div class="note warn">화면에 없는 댓글 ${missing.length}개는 건너뛰어요<br>${missing.map((x) => '· ' + esc(x)).join('<br>')}</div>` : ''}
            ${targets.length ? '' : '<div class="note">바꿀 댓글이 없어요. 작품 화면의 댓글이 보이는 상태에서 다시 해 주세요.</div>'}
            ${ps.map((p) => {
              const raw = st[p.i].texts.filter((x) => x.trim()).length;
              const others = p.create ? 0 : p.oldReplies.length - p.old.length;
              const tooLong = p.posts.filter((x) => x.length > max).length;
              return `<div class="row">
                <input type="checkbox" data-on="${p.i}" ${p.on ? 'checked' : ''}>
                <div class="main">
                  <div class="t">${p.create ? '<span class="badge new">새로 작성</span>' : ''}${esc(p.title)}</div>
                  <div class="d">${p.create ? '머릿말 댓글을 쓰고 ' : `기존 ${p.old.length}개 지우고 → `}새로 ${p.posts.length}개 달기
                    ${p.posts.length !== raw ? '<span class="badge split">나눠 달기</span>' : ''}${tooLong ? `<span class="badge bad">${max}자 넘음</span>` : ''}
                    ${p.source === 'keep' ? '· 지금 내용 그대로' : ''}${others ? ` · 다른 사람 대댓글 ${others}개는 그대로` : ''}
                    <button class="edit" data-ed="${p.i}">${st[p.i].open ? '접기' : '내용 보기'}</button></div>
                  ${st[p.i].open ? `<div class="eds">${st[p.i].texts.map((x, k) => `
                    <div class="cap"><span>대댓${k + 1}</span><span class="${x.length > max && !opts.split ? 'over' : ''}">${x.length}자${x.length > max && opts.split ? ` → ${splitLong(x, max).length}개로` : ''}</span></div>
                    <textarea data-tx="${p.i}:${k}">${esc(x)}</textarea>`).join('')}</div>` : ''}
                </div></div>`;
            }).join('')}
          </div>
          <div class="foot">
            <label class="opt"><input type="checkbox" data-opt="split" ${opts.split ? 'checked' : ''}>${max}자 넘는 글은 문단 단위로 나눠 달기</label>
            <label class="opt"><input type="checkbox" data-opt="file" ${opts.file ? 'checked' : ''}>지우기 전에 원문을 .txt로 받기</label>
            <div class="msg ${over || empty ? 'bad' : ''}" data-msg>${over ? `${max}자 넘는 글이 있어요. 나눠 달기를 켜거나 줄여 주세요.` : empty ? '새 대댓글이 비어 있는 댓글이 있어요.' : armed ? (del ? `지운 대댓글 ${del}개는 되돌릴 수 없어요. 한 번 더 누르면 시작해요.` : '한 번 더 누르면 시작해요.') : ''}</div>
            <div class="btns">
              <button class="btn gray" data-bak>백업만 받기</button>
              <button class="btn ${armed ? 'danger' : ''}" data-run ${!sel.length || over || empty ? 'disabled' : ''}>${armed ? '정말 바꾸기' : `${sel.length}개 댓글 바꾸기`}</button>
            </div>
          </div>
        </div>`;
      wire();
    }

    function wire() {
      r.querySelector('[data-x]').onclick = closePanel;
      r.querySelector('[data-min]').onclick = () => r.querySelector('.card').classList.toggle('mini');
      r.querySelectorAll('[data-on]').forEach((el) => { el.onchange = () => { st[+el.dataset.on].on = el.checked; armed = 0; render(); }; });
      r.querySelectorAll('[data-ed]').forEach((el) => { el.onclick = () => { st[+el.dataset.ed].open = !st[+el.dataset.ed].open; render(); }; });
      r.querySelectorAll('[data-opt]').forEach((el) => { el.onchange = () => { opts[el.dataset.opt] = el.checked; render(); }; });
      r.querySelectorAll('[data-tx]').forEach((el) => {
        el.oninput = () => { const [i, k] = el.dataset.tx.split(':').map(Number); st[i].texts[k] = el.value; };
        el.onchange = () => render(); // 다 고치고 나면 숫자 다시 계산
      });
      r.querySelector('[data-bak]').onclick = async () => {
        const ps = plan().filter((p) => p.on);
        const { entry, txt } = backup(ps);
        await saveBackup(entry);
        downloadText(`대댓글백업_${stamp()}.txt`, txt);
        const m = r.querySelector('[data-msg]'); m.className = 'msg good'; m.textContent = `백업 받았어요 (댓글 ${ps.length}개).`;
      };
      r.querySelector('[data-run]').onclick = () => {
        if (!armed) { armed = setTimeout(() => { armed = 0; if (!running) render(); }, 5000); render(); return; }
        clearTimeout(armed); armed = 0;
        run(plan().filter((p) => p.on));
      };
    }

    const backup = (ps) => {
      const entry = { at: new Date().toISOString(), url: location.href, set: loadedSet?.name || null,
        comments: ps.map((p) => ({ title: p.title, created: !!p.create, old: p.old.map((x) => x.text), new: p.posts })) };
      const txt = `${document.title}\n${location.href}\n${new Date().toLocaleString()}\n\n` +
        entry.comments.map((c) => `＾ ${c.title}${c.created ? ' (새로 작성)' : ''}\n` + (c.old.length ? c.old.map((o, i) => `(기존 대댓${i + 1})\n${o}`).join('\n\n') : '(기존 대댓글 없음)')).join('\n\n\n');
      return { entry, txt };
    };

    async function run(ps) {
      running = true; stopAsked = false;
      const { entry, txt } = backup(ps);
      await saveBackup(entry);
      if (opts.file && ps.some((p) => p.old.length)) downloadText(`대댓글백업_${stamp()}.txt`, txt);
      const total = ps.reduce((a, p) => a + (p.create ? 1 : 0) + p.old.length + p.posts.length, 0) || 1;
      let stepDone = 0;
      const status = Object.fromEntries(ps.map((p) => [p.i, 'wait']));
      let now = '', result = null;
      const icon = { wait: '○', run: '⏳', ok: '✓', bad: '⚠️', skip: '–' };
      const paintRun = () => {
        r.innerHTML = `<style>${CSS}</style>
          <div class="card">
            <div class="hd"><b>${result ? (result.ok ? '다 바꿨어요' : '멈췄어요') : '대댓글 바꾸는 중'}</b><button class="icon" data-min title="접기">–</button>${result ? '<button class="icon" data-x title="닫기">✕</button>' : ''}</div>
            <div class="sub">${esc(heading)}</div>
            <div class="body">
              ${ps.map((p) => `<div class="row"><span class="st">${icon[status[p.i]]}</span><div class="main"><div class="t">${esc(p.title)}</div>
                <div class="d">${status[p.i] === 'run' ? esc(now) : status[p.i] === 'ok' ? `${p.create ? '새로 쓰고 ' : `${p.old.length}개 지우고 `}${p.posts.length}개 달았어요` : status[p.i] === 'skip' ? '하지 않았어요' : status[p.i] === 'bad' ? esc(result?.error || '') : '기다리는 중'}</div></div></div>`).join('')}
            </div>
            <div class="foot">
              <div class="bar"><i style="width:${Math.round((stepDone / total) * 100)}%"></i></div>
              <div class="msg ${result ? (result.ok ? 'good' : 'bad') : ''}">${result ? esc(result.msg) : stopAsked ? '지금 하던 것만 끝내고 멈춰요…' : '이 탭은 화면에 띄워 두세요. 끝날 때까지 다른 곳을 누르지 마세요.'}</div>
              <div class="btns">${result ? '<button class="btn gray" data-bak2>백업 다시 받기</button><button class="btn" data-close>닫기</button>' : `<button class="btn gray" data-stop ${stopAsked ? 'disabled' : ''} style="flex:1">중지</button>`}</div>
            </div>
          </div>`;
        r.querySelector('[data-min]').onclick = () => r.querySelector('.card').classList.toggle('mini');
        r.querySelector('[data-stop]')?.addEventListener('click', () => { stopAsked = true; paintRun(); });
        r.querySelector('[data-x]')?.addEventListener('click', closePanel);
        r.querySelector('[data-close]')?.addEventListener('click', closePanel);
        r.querySelector('[data-bak2]')?.addEventListener('click', () => downloadText(`대댓글백업_${stamp()}.txt`, txt));
      };
      const step = (text) => { now = text; paintRun(); };
      const tick = () => { stepDone++; paintRun(); };
      const checkStop = () => { if (stopAsked) throw Object.assign(new Error('중지했어요.'), { stopped: true }); };
      let done = 0;
      // 새로 쓰는 댓글은 최신이 맨 위에 오니까 파일의 뒤쪽부터 써서 파일 순서대로 보이게
      const order = [...ps.filter((p) => p.create).reverse(), ...ps.filter((p) => !p.create)];
      paintRun();
      let cur = null;
      try {
        for (const p of order) {
          cur = p; checkStop();
          status[p.i] = 'run';
          if (p.create) {
            const existing = blockByTitle(p.title);
            if (existing) p.block = existing;
            else { step('머릿말 댓글 쓰는 중'); p.block = await postTopComment(p.header, p.title); await jitter(1200, 2000); }
            tick();
            p.author = authorOf(p.block);
          } else if (!p.block || !p.block.isConnected) {
            p.block = blockByTitle(p.title);
            if (!p.block) throw new Error(`댓글을 화면에서 다시 찾지 못했어요: ${p.title}`);
          }
          step('답글 여는 중');
          await ensureExpanded(p.block);
          const mineNow = () => replyItems(p.block).filter((it) => authorOf(it) === p.author);
          const delTotal = mineNow().length;
          for (let k = 0; k < 60; k++) {
            const it = mineNow()[0];
            if (!it) break;
            step(`지우는 중 ${k + 1}/${delTotal}`);
            await deleteReply(p.block, it);
            if (k < p.old.length) tick();
            await jitter(700, 1400);
            await expandAll(p.block);
          }
          for (const [k, t] of p.posts.entries()) {
            step(`다는 중 ${k + 1}/${p.posts.length}`);
            await postReply(p.block, t);
            tick();
            await jitter(1200, 2200);
          }
          status[p.i] = 'ok'; done++;
        }
        result = { ok: true, msg: `댓글 ${done}개를 바꿨어요.${opts.file && ps.some((p) => p.old.length) ? ' 원문은 받은 백업 파일에 있어요.' : ''}` };
      } catch (e) {
        if (cur) status[cur.i] = e.stopped ? 'skip' : 'bad';
        ps.forEach((p) => { if (status[p.i] === 'wait') status[p.i] = 'skip'; });
        result = { ok: false, error: e.message, msg: `${e.stopped ? '중지했어요.' : e.message}\n끝난 댓글 ${done}개 · 원문은 백업에 있어요.` };
      } finally {
        running = false;
        paintRun();
        try { window.dispatchEvent(new CustomEvent('CRACK_REPLY_RUN_DONE', { detail: { ok: !!result?.ok, msg: result?.msg || '' } })); } catch (_) {}
      }
    }

    render();
  }

  // 준비 중 / 오류 표시용 패널 (댓글이 많을 때 화면이 얼어 보이지 않게)
  function paintStatusPanel({ title = '대댓글 바꾸기', sub = '', msg = '', isError = false, canUseNow = false, onUseNow = null, onCancel = null, onRetry = null }) {
    const r = mount();
    r.innerHTML = `<style>${CSS}</style>
      <div class="card">
        <div class="hd"><b>${esc(title)}</b><button class="icon" data-min title="접기">–</button>${!loading && !running ? '<button class="icon" data-x title="닫기">✕</button>' : ''}</div>
        ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
        <div class="foot" style="border-top:0">
          <div class="msg ${isError ? 'bad' : ''}">${esc(msg)}</div>
          <div class="btns">
            ${canUseNow ? '<button class="btn" data-use-now>지금까지 찾은 것으로 열기</button>' : ''}
            ${onCancel ? '<button class="btn gray" data-cancel>취소</button>' : ''}
            ${onRetry ? '<button class="btn" data-retry>다시 시도</button>' : ''}
            ${!loading && !running && !onCancel ? '<button class="btn gray" data-close>닫기</button>' : ''}
          </div>
        </div>
      </div>`;
    r.querySelector('[data-min]')?.addEventListener('click', () => r.querySelector('.card').classList.toggle('mini'));
    r.querySelector('[data-x]')?.addEventListener('click', closePanel);
    r.querySelector('[data-close]')?.addEventListener('click', closePanel);
    if (onUseNow) r.querySelector('[data-use-now]')?.addEventListener('click', onUseNow);
    if (onCancel) r.querySelector('[data-cancel]')?.addEventListener('click', onCancel);
    if (onRetry) r.querySelector('[data-retry]')?.addEventListener('click', onRetry);
  }

  async function snapshot(block, newReplies, source) {
    await ensureExpanded(block);
    const author = authorOf(block);
    const oldReplies = replyItems(block).map(readReply);
    return { block, title: titleOf(block), author, oldReplies, newReplies: newReplies ?? oldReplies.filter((r) => r.author === author).map((r) => r.text), source };
  }

  function setEntryFor(block) {
    if (!loadedSet) return null;
    const k = norm(titleOf(block));
    return loadedSet.blocks.find((b) => norm(b.title) === k) || null;
  }

  // 댓글은 아래로 내려야 더 불러와진다.
  // - 세트의 모든 머릿말 댓글을 찾으면 즉시 조기 종료
  // - 댓글이 수백~수천 개여도 끝까지 내려가고, 멈칫하면 위로 살짝 올렸다 다시 내려 옵저버를 재자극
  function scrollerOf(el) {
    let sc = el?.parentElement;
    while (sc && sc !== document.body && sc !== document.documentElement) {
      const oy = getComputedStyle(sc).overflowY;
      if (/(auto|scroll|overlay)/.test(oy) && sc.clientHeight >= 250 && sc.scrollHeight > sc.clientHeight + 20) return sc;
      sc = sc.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function findTopLevelMoreBtn() {
    return [...document.querySelectorAll('button')].find((b) => {
      if (!isVisible(b) || b.disabled) return false;
      if (b.closest('#crack-reply-rewriter') || b.closest('div.border-b') || b.closest('div.pl-9')) return false;
      return /^(?:댓글\s*)?더보기$/.test((b.textContent || '').trim());
    }) || null;
  }

  // 크랙 작품 상세 화면이 [미리보기 | 정보 | 댓글] 탭 구조로 바뀜 → 댓글 탭을 먼저 눌러 연다
  function findCommentTab() {
    const insidePanel = (el) => !!el.closest('#crack-reply-rewriter');
    const isCommentLabel = (el) => /^댓글(?:\s*\d+)?$/.test((el.textContent || '').trim());

    // 1순위: role="tab" 중 '댓글'
    const roleTab = [...document.querySelectorAll('[role="tab"]')].find((el) => isVisible(el) && !insidePanel(el) && isCommentLabel(el));
    if (roleTab) return roleTab;

    // 2순위: 같은 탭바(부모/조부모) 안에 '미리보기' 또는 '정보'가 함께 있는 '댓글' 요소
    const hasTabSibling = (el) => {
      let p = el.parentElement;
      for (let i = 0; p && i < 3; i++, p = p.parentElement) {
        const txt = (p.textContent || '').replace(/\s+/g, ' ');
        if (txt.includes('미리보기') && txt.includes('정보')) return true;
      }
      return false;
    };
    const candidates = [...document.querySelectorAll('button,a,[role="button"],div,span')]
      .filter((el) => isVisible(el) && !insidePanel(el) && isCommentLabel(el) && hasTabSibling(el));
    if (candidates.length) {
      // button/a/[role=button] 우선, 아니면 가장 안쪽(자식이 없는) 요소의 클릭 가능한 조상
      const interactive = candidates.find((el) => el.matches('button,a,[role="button"]'));
      if (interactive) return interactive;
      const leaf = candidates.find((el) => el.children.length === 0) || candidates[candidates.length - 1];
      return leaf.closest('button,a,[role="button"],[role="tab"]') || leaf;
    }

    // 3순위: 화면에 보이는 정확한 '댓글' 버튼/링크
    return [...document.querySelectorAll('button,a,[role="button"]')].find((el) => isVisible(el) && !insidePanel(el) && (el.textContent || '').trim() === '댓글') || null;
  }

  async function ensureCommentTabOpen() {
    const hasCommentsArea = () => document.querySelector('button[aria-label^="답글"]') || topComposer()?.ta;
    if (hasCommentsArea()) return true;
    const tab = await waitFor(findCommentTab, 5000, 150);
    if (!tab) return false;
    await safeClick(tab);
    let ready = await waitFor(hasCommentsArea, 2500, 150);
    if (!ready) {
      try { tab.click(); } catch (_) {}
      ready = await waitFor(hasCommentsArea, 4500, 150);
    }
    if (ready) await sleep(350);
    return !!ready;
  }

  async function loadAllComments(wantedNormTitles = null, onProgress = null) {
    let first = document.querySelector('button[aria-label^="답글"]') || topComposer()?.ta;
    if (!first) {
      // [미리보기 | 정보 | 댓글] 탭 구조면 먼저 '댓글' 탭을 눌러 연다
      await ensureCommentTabOpen();
      first = document.querySelector('button[aria-label^="답글"]') || topComposer()?.ta;
    }
    if (!first) {
      // 구형 스크롤 구조 폴백: 아래로 내려서 댓글 영역을 깨운다
      const docSc = document.scrollingElement || document.documentElement;
      for (let i = 0; i < 8 && !first && !loadCancel; i++) {
        window.scrollTo(0, docSc.scrollHeight);
        docSc.scrollTop = docSc.scrollHeight;
        await sleep(450);
        first = document.querySelector('button[aria-label^="답글"]') || topComposer()?.ta;
      }
      if (!first) return { loaded: 0, matched: 0, aborted: loadCancel === 'abort' };
    }
    const sc = scrollerOf(first);
    const isDoc = sc === document.scrollingElement || sc === document.documentElement || sc === document.body;
    const keep = isDoc ? window.scrollY : sc.scrollTop;
    const scrollToY = (y) => { if (isDoc) window.scrollTo(0, y); else sc.scrollTop = y; };
    const countMatched = () => {
      if (!wantedNormTitles || !wantedNormTitles.size) return 0;
      const found = new Set(headerBlocks().map((b) => norm(titleOf(b))));
      let c = 0;
      for (const k of wantedNormTitles) if (found.has(k)) c++;
      return c;
    };

    suppressDecorate = true;
    try {
      let last = document.querySelectorAll('button[aria-label^="답글"]').length;
      let matched = countMatched();
      if (onProgress) onProgress(last, matched);
      if (wantedNormTitles && wantedNormTitles.size && matched >= wantedNormTitles.size) {
        return { loaded: last, matched, aborted: false };
      }

      let same = 0;
      for (let i = 0; i < 250 && same < 4 && !loadCancel; i++) {
        const more = findTopLevelMoreBtn();
        if (more) await safeClick(more);

        const allBtns = document.querySelectorAll('button[aria-label^="답글"]');
        const tail = allBtns[allBtns.length - 1];
        if (tail) {
          try { tail.scrollIntoView({ block: 'end', behavior: 'instant' }); } catch (_) { tail.scrollIntoView({ block: 'end' }); }
        }
        scrollToY(sc.scrollHeight);

        // 새 댓글이 빨리 오면 200ms 단위로 즉시 다음 단계로 진행 (최대 1.4초 대기)
        let n = last;
        const deadline = Date.now() + 1400;
        while (Date.now() < deadline && !loadCancel) {
          await sleep(200);
          n = document.querySelectorAll('button[aria-label^="답글"]').length;
          if (n > last) break;
        }
        if (loadCancel) break;

        matched = countMatched();
        if (onProgress) onProgress(n, matched);
        if (wantedNormTitles && wantedNormTitles.size && matched >= wantedNormTitles.size) break;

        if (n === last) {
          same++;
          // 옵저버/무한스크롤이 멈칫했을 때 살짝 올렸다 다시 바닥으로 내려 재트리거
          if (same < 4) {
            const back = Math.max(0, sc.scrollHeight - Math.max(350, sc.clientHeight * 0.6));
            scrollToY(back);
            await sleep(180);
            scrollToY(sc.scrollHeight);
            await sleep(300);
          }
        } else {
          same = 0;
          last = n;
        }
      }
      return { loaded: last, matched, aborted: loadCancel === 'abort' };
    } finally {
      suppressDecorate = false;
      scrollToY(keep);
      decorate();
    }
  }

  // 세트 전체로 열기
  async function openWithSet() {
    if (!loadedSet) return { ok: false, error: '댓글 세트가 없어요.' };
    if (running) return { ok: false, error: '이미 대댓글을 바꾸는 중이에요.' };
    if (loading) return { ok: true, started: true };
    loading = true;
    loadCancel = null;
    const totalWanted = loadedSet.blocks.length;
    const wantedNorms = new Set(loadedSet.blocks.map((b) => norm(b.title)));
    const heading = `「${loadedSet.name}」`;
    try {
      paintStatusPanel({
        title: '댓글 불러오는 중',
        sub: heading,
        msg: '댓글을 확인하고 있어요…',
        canUseNow: true,
        onUseNow: () => { loadCancel = 'now'; },
        onCancel: () => { loadCancel = 'abort'; },
      });

      const scan = await loadAllComments(wantedNorms, (loaded, matched) => {
        paintStatusPanel({
          title: '댓글 불러오는 중',
          sub: heading,
          msg: `댓글 ${loaded.toLocaleString()}개 읽음 · 머릿말 ${matched}/${totalWanted}개 찾음`,
          canUseNow: true,
          onUseNow: () => { loadCancel = 'now'; },
          onCancel: () => { loadCancel = 'abort'; },
        });
      });

      if (scan.aborted) {
        loading = false;
        closePanel();
        return { ok: false, error: '취소했어요.' };
      }
      loadCancel = null;

      const blocks = headerBlocks();
      if (!blocks.length && !topComposer()) {
        loading = false;
        paintStatusPanel({
          title: '댓글을 못 찾았어요',
          sub: heading,
          msg: '이 화면에서 댓글을 못 찾았어요. 작품 화면에서 댓글이 보이게 한 뒤 다시 눌러 주세요.',
          isError: true,
          onRetry: () => openWithSet(),
        });
        return { ok: false, error: '이 화면에서 댓글을 못 찾았어요. 작품 화면에서 댓글이 보이게 한 뒤 다시 눌러 주세요.' };
      }

      const matchedPairs = [];
      const matched = new Set();
      for (const b of blocks) {
        const e = setEntryFor(b);
        if (!e || matched.has(e)) continue;
        matched.add(e);
        matchedPairs.push({ b, e });
      }

      const targets = [];
      for (let i = 0; i < matchedPairs.length; i++) {
        if (loadCancel === 'abort') {
          loading = false;
          closePanel();
          return { ok: false, error: '취소했어요.' };
        }
        const { b, e } = matchedPairs[i];
        paintStatusPanel({
          title: '대댓글 읽는 중',
          sub: heading,
          msg: `(${i + 1}/${matchedPairs.length}) ${e.title}\n답글 목록을 펼치고 있어요…`,
          onCancel: () => { loadCancel = 'abort'; },
        });
        targets.push(await snapshot(b, e.replies, 'set'));
      }

      const missingEntries = loadedSet.blocks.filter((e) => !matched.has(e));
      const missing = missingEntries.map((e) => e.title);
      const canCreate = !!topComposer();
      for (const e of missingEntries) if (canCreate) targets.push({ block: null, create: true, title: e.title, header: e.header, author: '', oldReplies: [], newReplies: e.replies, source: 'set' });
      // 파일 순서대로 보여 주기
      const idx = (t) => loadedSet.blocks.findIndex((e) => norm(e.title) === norm(t.title));
      targets.sort((a, b) => idx(a) - idx(b));
      loading = false;
      showPanel(targets, canCreate ? [] : missing, `「${loadedSet.name}」 · 있는 댓글 ${matched.size}개` + (missing.length ? ` · 새로 쓸 댓글 ${missing.length}개` : ''));
      return { ok: true, matched: matched.size, total: loadedSet.blocks.length, missing, create: canCreate };
    } catch (err) {
      loading = false;
      const msg = err?.message || String(err);
      paintStatusPanel({
        title: '준비 중 멈췄어요',
        sub: heading,
        msg,
        isError: true,
        onRetry: () => openWithSet(),
      });
      return { ok: false, error: msg };
    } finally {
      loading = false;
      loadCancel = null;
    }
  }

  // 댓글 하나로 열기
  async function openOne(block) {
    if (running || loading) return;
    loading = true;
    const title = titleOf(block);
    try {
      paintStatusPanel({
        title: '대댓글 읽는 중',
        sub: title,
        msg: '답글 목록을 펼치고 있어요…',
      });
      const e = setEntryFor(block);
      const t = await snapshot(block, e ? e.replies : null, e ? 'set' : 'keep');
      loading = false;
      showPanel([t], [], e ? `세트 「${loadedSet.name}」 내용으로 바꿔요` : '세트가 없어서 지금 대댓글을 그대로 다시 달아요');
    } catch (err) {
      loading = false;
      paintStatusPanel({
        title: '대댓글을 읽지 못했어요',
        sub: title,
        msg: err?.message || String(err),
        isError: true,
      });
    } finally {
      loading = false;
    }
  }

  // ───────── 버튼 붙이기 ─────────
  function decorate() {
    if (suppressDecorate) return;
    for (const block of headerBlocks()) {
      if (block.dataset.rrDone) continue;
      block.dataset.rrDone = '1';
      const btn = replyBtnOf(block);
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '↻ 대댓글 바꾸기';
      b.title = '크랙 툴박스: 이 댓글의 대댓글 바꾸기';
      b.className = btn.className; // 크랙 답글 버튼과 같은 모양
      b.style.cssText = 'margin-left:4px;padding:0 8px';
      b.onclick = (e) => { e.stopPropagation(); openOne(block); };
      btn.insertAdjacentElement('afterend', b);
    }
  }
  decorate();
  new MutationObserver(() => { if (suppressDecorate) return; clearTimeout(decorate.t); decorate.t = setTimeout(decorate, 300); })
    .observe(document.body, { childList: true, subtree: true });

  // 세트 기억 (새로고침해도 유지)
  (async () => { try { if (cs) loadedSet = (await cs.get(SET_KEY))[SET_KEY] || null; } catch (e) {} })();

  // ───────── 팝업과 주고받기 ─────────
  function startLoadSet(text, name) {
    const blocks = parseSet(text);
    if (!blocks.length) return { ok: false, error: '파일에서 머릿말 댓글(＾ 0o0 …)을 찾지 못했어요.' };
    loadedSet = { name: name || '댓글 세트', blocks };
    if (cs) cs.set({ [SET_KEY]: loadedSet }).catch(() => {});
    openWithSet();
    return { ok: true, started: true, total: blocks.length };
  }
  async function loadSet(text, name) {
    const blocks = parseSet(text);
    if (!blocks.length) return { ok: false, error: '파일에서 머릿말 댓글(＾ 0o0 …)을 찾지 못했어요.' };
    loadedSet = { name: name || '댓글 세트', blocks };
    if (cs) cs.set({ [SET_KEY]: loadedSet }).catch(() => {});
    return openWithSet();
  }
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _s, reply) => {
      if (msg?.type === 'RR_LOAD_SET') {
        reply(startLoadSet(msg.text, msg.name));
        return;
      }
      if (msg?.type === 'RR_OPEN') {
        if (!loadedSet) { reply({ ok: false, error: '댓글 세트가 없어요.' }); return; }
        openWithSet();
        reply({ ok: true, started: true, total: loadedSet.blocks.length });
        return;
      }
      if (msg?.type === 'RR_PING') { reply({ ok: true, set: loadedSet ? { name: loadedSet.name, n: loadedSet.blocks.length } : null }); return; }
    });
  }

  // 테스트용
  window.__crackReplyRewriterParse = parseSet;
  window.__crackReplyRewriterSplit = splitLong;
  window.__crackReplyRewriterLoad = loadSet;
})();
