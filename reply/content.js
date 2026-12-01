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
    el.scrollIntoView({ block: 'center' });
    const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' };
    el.dispatchEvent(new PointerEvent('pointerdown', o));
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new PointerEvent('pointerup', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
    el.dispatchEvent(new MouseEvent('click', o));
  }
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
  const findSubmit = (block) => [...block.querySelectorAll('button')].find((b) => b.innerText.trim() === '등록');

  function headerBlocks() {
    const out = [];
    document.querySelectorAll('button[aria-label^="답글"]').forEach((btn) => {
      const block = commentBlockOf(btn);
      if (block && replyBtnOf(block) === btn && isHeaderComment(block) && !out.includes(block)) out.push(block);
    });
    return out;
  }

  async function ensureExpanded(block) {
    const btn = replyBtnOf(block);
    if (btn.getAttribute('aria-expanded') !== 'true') {
      realClick(btn);
      await waitFor(() => findTextarea(block));
      // 목록이 다 뜰 때까지 잠깐
      const want = Number((btn.getAttribute('aria-label').match(/\d+/) || [0])[0]);
      await waitFor(() => replyItems(block).length >= want, 4000);
      await sleep(300);
    }
  }

  // ───────── 삭제 / 등록 ─────────
  async function deleteReply(block, item) {
    const text = bodyOf(item).textContent;
    const before = replyItems(block).length;
    realClick(item.querySelector('button[aria-label="댓글 옵션 더보기"]'));
    const del = await waitFor(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === '삭제하기'), 4000);
    if (!del) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      throw new Error('삭제하기 메뉴가 없어요. 내 대댓글이 아니거나 다른 계정으로 로그인돼 있어요.');
    }
    realClick(del);
    const ok = await waitFor(() => {
      const dlg = [...document.querySelectorAll('[role="alertdialog"],[role="dialog"]')].pop();
      if (!dlg) return null;
      return [...dlg.querySelectorAll('button')].reverse().find((b) => /^(삭제|삭제하기|확인|네)$/.test(b.innerText.trim()));
    }, 3000);
    if (ok) realClick(ok);
    const gone = await waitFor(() => !item.isConnected || replyItems(block).length < before || !replyItems(block).some((it) => bodyOf(it).textContent === text));
    if (!gone) throw new Error('삭제가 반영되지 않았어요.');
  }

  async function postReply(block, text) {
    await ensureExpanded(block);
    const ta = await waitFor(() => findTextarea(block));
    if (!ta) throw new Error('답글 입력칸을 찾지 못했어요.');
    const before = replyItems(block).length;
    setReactValue(ta, text);
    const btn = await waitFor(() => { const b = findSubmit(block); return b && !b.disabled ? b : null; }, 4000);
    if (!btn) throw new Error('등록 버튼이 켜지지 않았어요.');
    realClick(btn);
    const ok = await waitFor(() => replyItems(block).length > before || replyItems(block).some((it) => bodyOf(it).textContent.trim() === text.trim()));
    if (!ok) throw new Error('등록이 반영되지 않았어요. (글자 수 제한일 수 있어요)');
    await waitFor(() => !findTextarea(block)?.value, 3000);
  }

  // 맨 위 댓글 입력칸 (댓글 덩어리 밖에 있는 textarea)
  function topComposer() {
    const ta = [...document.querySelectorAll('textarea')].find((t) => !t.closest('div.border-b') && !t.closest('#crack-reply-rewriter'));
    if (!ta) return null;
    let c = ta, btn = null;
    for (let i = 0; i < 6 && c && !btn; i++) { c = c.parentElement; btn = c && [...c.querySelectorAll('button')].find((b) => b.innerText.trim() === '등록'); }
    return btn ? { ta, btn } : null;
  }
  const blockByTitle = (title) => headerBlocks().find((b) => norm(titleOf(b)) === norm(title));

  async function postTopComment(text, title) {
    const c = topComposer();
    if (!c) throw new Error('댓글 입력칸을 찾지 못했어요.');
    setReactValue(c.ta, text);
    const btn = await waitFor(() => { const x = topComposer(); return x && !x.btn.disabled ? x.btn : null; }, 4000);
    if (!btn) throw new Error('댓글 등록 버튼이 켜지지 않았어요.');
    realClick(btn);
    const block = await waitFor(() => blockByTitle(title));
    if (!block) throw new Error('새 댓글이 화면에 나타나지 않았어요.');
    await sleep(500);
    return block;
  }

  // ───────── 상태 ─────────
  let loadedSet = null; // { name, blocks: [{title, header, replies}] }
  let panel = null;
  const closePanel = () => { panel?.remove(); panel = null; };

  // ───────── 패널 ─────────
  // targets: [{ block, title, oldReplies:[{author,text}], newReplies:[string], source }]
  // missing: 세트에는 있는데 화면에 없는 제목
  function showPanel(targets, missing = [], heading = '') {
    closePanel();
    const max = Math.max(...targets.map((t) => { const ta = t.block && findTextarea(t.block); return ta && ta.maxLength > 0 ? ta.maxLength : DEFAULT_MAX; }), 0) || DEFAULT_MAX;

    panel = document.createElement('div');
    panel.id = 'crack-reply-rewriter';
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:440px;max-width:calc(100vw - 32px);max-height:82vh;display:flex;flex-direction:column;background:#1e1e1e;color:#eee;border:1px solid #444;border-radius:12px;font:13px/1.45 system-ui,-apple-system,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)';
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px 6px">
        <b>↻ 대댓글 바꾸기</b><button data-x style="background:none;border:0;color:#aaa;font-size:18px;cursor:pointer">×</button>
      </div>
      <div style="padding:0 14px;color:#aaa">${esc(heading)}</div>
      <div data-list style="overflow:auto;padding:8px 14px;flex:1"></div>
      <div style="padding:8px 14px 12px;border-top:1px solid #333">
        <label style="display:flex;gap:6px;align-items:center;color:#ccc;margin-bottom:6px"><input type="checkbox" data-split checked> ${max}자 넘는 대댓글은 문단 단위로 나눠 달기</label>
        <div style="display:flex;gap:6px">
          <button data-run style="flex:1;padding:8px;border-radius:8px;border:0;background:#e5484d;color:#fff;cursor:pointer;font-weight:600">체크한 댓글 바꾸기</button>
          <button data-bak style="padding:8px;border-radius:8px;border:1px solid #555;background:#2a2a2a;color:#eee;cursor:pointer">백업만 받기</button>
        </div>
        <div data-log style="margin-top:8px;white-space:pre-line;color:#9cdcfe;max-height:120px;overflow:auto"></div>
      </div>`;
    const list = panel.querySelector('[data-list]');

    if (missing.length) {
      const m = document.createElement('div');
      m.style.cssText = 'border:1px solid #6b4b00;background:#2b2210;border-radius:8px;padding:8px;margin-bottom:8px;color:#ffcf70';
      m.innerHTML = `<b>화면에 없는 댓글 ${missing.length}개</b> (댓글 입력칸을 못 찾아서 건너뛰어요)<br>${missing.map((t) => '· ' + esc(t)).join('<br>')}<br><span style="color:#bbb">댓글이 아직 안 달렸거나, 아래로 더 내려야 보이는 경우예요.</span>`;
      list.appendChild(m);
    }
    if (!targets.length) list.insertAdjacentHTML('beforeend', '<div style="color:#f99">바꿀 댓글이 없어요. 작품 화면의 댓글이 보이는 상태에서 다시 해 주세요.</div>');

    targets.forEach((t, ti) => {
      const row = document.createElement('div');
      row.style.cssText = 'border:1px solid #333;border-radius:8px;padding:8px;margin-bottom:8px';
      const mineOld = t.create ? [] : t.oldReplies.filter((r) => r.author === t.author);
      const others = t.oldReplies.length - mineOld.length;
      row.innerHTML = `
        <label style="display:flex;gap:6px;align-items:flex-start;cursor:pointer">
          <input type="checkbox" data-on="${ti}" checked style="margin-top:3px">
          <span>${t.create ? '<span style="background:#1f6f43;color:#fff;border-radius:4px;padding:0 5px;font-size:11px;margin-right:4px">새로 작성</span>' : ''}<b>${esc(t.title)}</b><br><span style="color:#aaa" data-sum="${ti}"></span>${others ? `<br><span style="color:#ffcf70">다른 사람 대댓글 ${others}개는 그대로 둬요</span>` : ''}</span>
        </label>
        <details style="margin-top:6px"><summary style="cursor:pointer;color:#9cdcfe">새 대댓글 보기·고치기</summary><div data-new="${ti}"></div></details>`;
      list.appendChild(row);
      const box = row.querySelector(`[data-new="${ti}"]`);
      t.newReplies.forEach((txt, ri) => {
        const ta = document.createElement('textarea');
        ta.dataset.t = `${ti}:${ri}`;
        ta.rows = 4;
        ta.style.cssText = 'width:100%;margin-top:6px;background:#111;color:#ddd;border:1px solid #333;border-radius:6px;font:12px/1.4 monospace;box-sizing:border-box';
        ta.value = txt;
        ta.oninput = refresh;
        box.appendChild(ta);
      });
    });
    document.body.appendChild(panel);

    const log = (m) => { const el = panel?.querySelector('[data-log]'); if (el) { el.textContent += m + '\n'; el.scrollTop = 1e9; } };
    const plan = () => {
      const split = panel.querySelector('[data-split]').checked;
      return targets.map((t, ti) => {
        const raw = [...panel.querySelectorAll(`[data-new="${ti}"] textarea`)].map((x) => x.value.replace(/\s+$/, '')).filter((x) => x.trim());
        const posts = split ? raw.flatMap((x) => splitLong(x, max)) : raw;
        return { ...t, on: panel.querySelector(`[data-on="${ti}"]`).checked, posts, tooLong: posts.filter((p) => p.length > max).length };
      });
    };
    function refresh() {
      plan().forEach((p, ti) => {
        const mine = p.create ? 0 : p.oldReplies.filter((r) => r.author === p.author).length;
        const n = p.posts.length;
        const raw = p.newReplies.length;
        panel.querySelector(`[data-sum="${ti}"]`).innerHTML =
          (p.create ? `머릿말 댓글을 새로 쓰고 → 대댓글 ${n}개 달기` : `기존 ${mine}개 지우고 → 새로 ${n}개 달기`) + (n !== raw ? ` <span style="color:#ffcf70">(${raw}개를 나눠서 ${n}개)</span>` : '') +
          (p.tooLong ? ` <span style="color:#f88">${max}자 넘는 글 ${p.tooLong}개</span>` : '') +
          (p.source === 'keep' ? ' <span style="color:#888">· 지금 내용 그대로</span>' : '');
      });
    }
    panel.querySelector('[data-split]').onchange = refresh;
    refresh();

    const backup = (ps) => {
      const entry = { at: new Date().toISOString(), url: location.href, set: loadedSet?.name || null,
        comments: ps.map((p) => ({ title: p.title, created: !!p.create, old: p.create ? [] : p.oldReplies.filter((r) => r.author === p.author).map((r) => r.text), new: p.posts })) };
      const txt = entry.comments.map((c) => `＾ ${c.title}\n` + c.old.map((o, i) => `(기존 대댓${i + 1})\n${o}`).join('\n\n')).join('\n\n\n');
      return { entry, txt };
    };

    panel.querySelector('[data-x]').onclick = closePanel;
    panel.querySelector('[data-bak]').onclick = async () => {
      const { entry, txt } = backup(plan().filter((p) => p.on));
      await saveBackup(entry);
      downloadText(`대댓글백업_${stamp()}.txt`, txt);
      log(`백업 저장했어요 (댓글 ${entry.comments.length}개).`);
    };
    panel.querySelector('[data-run]').onclick = async (ev) => {
      const ps = plan().filter((p) => p.on);
      if (!ps.length) return log('체크한 댓글이 없어요.');
      if (ps.some((p) => !p.posts.length)) return log('새 대댓글이 비어 있는 댓글이 있어요.');
      if (ps.some((p) => p.tooLong)) return log(`${max}자 넘는 글이 있어요. 나눠 달기를 켜거나 줄여 주세요.`);
      const delN = ps.reduce((a, p) => a + (p.create ? 0 : p.oldReplies.filter((r) => r.author === p.author).length), 0);
      const addN = ps.reduce((a, p) => a + p.posts.length, 0);
      const newN = ps.filter((p) => p.create).length;
      if (!confirm(`댓글 ${ps.length}개의 대댓글을 바꿔요.\n\n${newN ? `새로 쓸 머릿말 댓글 ${newN}개 · ` : ''}지울 대댓글 ${delN}개 · 새로 달 대댓글 ${addN}개\n\n삭제는 되돌릴 수 없어요. 지우기 전에 원문을 백업 파일로 받아요. 진행할까요?`)) return;
      ev.target.disabled = true;
      const { entry, txt } = backup(ps);
      await saveBackup(entry);
      downloadText(`대댓글백업_${stamp()}.txt`, txt);
      log('백업 저장 완료');
      let done = 0;
      // 새로 쓰는 댓글은 최신이 맨 위에 오니까 파일의 뒤쪽부터 써서 파일 순서대로 보이게
      const order = [...ps.filter((p) => p.create).reverse(), ...ps.filter((p) => !p.create)];
      try {
        for (const p of order) {
          log(`■ ${p.title}`);
          if (p.create) {
            const existing = blockByTitle(p.title);
            if (existing) { p.block = existing; }
            else { log('  머릿말 댓글 쓰는 중'); p.block = await postTopComment(p.header, p.title); await jitter(1200, 2000); }
            p.author = authorOf(p.block);
          }
          await ensureExpanded(p.block);
          // 화면에서 다시 읽어 작성자 본인 것만
          const mine = replyItems(p.block).filter((it) => authorOf(it) === p.author);
          for (const [i, it] of mine.entries()) {
            log(`  지우는 중 ${i + 1}/${mine.length}`);
            await deleteReply(p.block, it);
            await jitter(700, 1400);
          }
          for (const [i, txt2] of p.posts.entries()) {
            log(`  다는 중 ${i + 1}/${p.posts.length}`);
            await postReply(p.block, txt2);
            await jitter(1200, 2200);
          }
          done++;
        }
        log(`✅ 댓글 ${done}개 다 바꿨어요.`);
      } catch (e) {
        log(`⚠️ 멈췄어요: ${e.message}\n여기까지 끝난 댓글 ${done}개. 원문은 백업 파일에 있어요.`);
      } finally {
        ev.target.disabled = false;
      }
    };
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

  // 댓글은 아래로 내려야 더 불러와진다. 끝까지 내려서 다 불러온 뒤 원래 자리로.
  function scrollerOf(el) {
    let sc = el;
    while (sc && sc !== document.body) {
      if (sc.scrollHeight > sc.clientHeight + 10 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY)) return sc;
      sc = sc.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }
  async function loadAllComments() {
    const first = document.querySelector('button[aria-label^="답글"]') || topComposer()?.ta;
    if (!first) return;
    const sc = scrollerOf(first);
    const keep = sc.scrollTop;
    let last = -1, same = 0;
    for (let i = 0; i < 30 && same < 2; i++) {
      sc.scrollTop = sc.scrollHeight;
      await sleep(900);
      const n = document.querySelectorAll('button[aria-label^="답글"]').length;
      same = n === last ? same + 1 : 0;
      last = n;
    }
    sc.scrollTop = keep;
  }

  // 세트 전체로 열기
  async function openWithSet() {
    if (!loadedSet) return { ok: false, error: '댓글 세트가 없어요.' };
    await loadAllComments();
    const blocks = headerBlocks();
    if (!blocks.length && !topComposer()) return { ok: false, error: '이 화면에서 댓글을 못 찾았어요. 작품 화면에서 댓글이 보이게 한 뒤 다시 눌러 주세요.' };
    const targets = [];
    const matched = new Set();
    for (const b of blocks) {
      const e = setEntryFor(b);
      if (!e || matched.has(e)) continue;
      matched.add(e);
      targets.push(await snapshot(b, e.replies, 'set'));
    }
    const missingEntries = loadedSet.blocks.filter((e) => !matched.has(e));
    const missing = missingEntries.map((e) => e.title);
    const canCreate = !!topComposer();
    for (const e of missingEntries) if (canCreate) targets.push({ block: null, create: true, title: e.title, header: e.header, author: '', oldReplies: [], newReplies: e.replies, source: 'set' });
    // 파일 순서대로 보여 주기
    const idx = (t) => loadedSet.blocks.findIndex((e) => norm(e.title) === norm(t.title));
    targets.sort((a, b) => idx(a) - idx(b));
    showPanel(targets, canCreate ? [] : missing, `「${loadedSet.name}」 · 있는 댓글 ${matched.size}개` + (missing.length ? ` · 새로 쓸 댓글 ${missing.length}개` : ''));
    return { ok: true, matched: matched.size, total: loadedSet.blocks.length, missing, create: canCreate };
  }

  // 댓글 하나로 열기
  async function openOne(block) {
    const e = setEntryFor(block);
    const t = await snapshot(block, e ? e.replies : null, e ? 'set' : 'keep');
    showPanel([t], [], e ? `세트 「${loadedSet.name}」 내용으로 바꿔요` : '세트가 없어서 지금 대댓글을 그대로 다시 달아요');
  }

  // ───────── 버튼 붙이기 ─────────
  function decorate() {
    for (const block of headerBlocks()) {
      if (block.dataset.rrDone) continue;
      block.dataset.rrDone = '1';
      const btn = replyBtnOf(block);
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '↻ 대댓글';
      b.title = '크랙 툴박스: 이 댓글의 대댓글 바꾸기';
      b.style.cssText = 'height:24px;padding:0 8px;font-size:12px;border:1px solid #555;border-radius:4px;background:transparent;color:inherit;cursor:pointer;margin-left:4px';
      b.onclick = (e) => { e.stopPropagation(); openOne(block); };
      btn.insertAdjacentElement('afterend', b);
    }
  }
  decorate();
  new MutationObserver(() => { clearTimeout(decorate.t); decorate.t = setTimeout(decorate, 300); })
    .observe(document.body, { childList: true, subtree: true });

  // 세트 기억 (새로고침해도 유지)
  (async () => { try { if (cs) loadedSet = (await cs.get(SET_KEY))[SET_KEY] || null; } catch (e) {} })();

  // ───────── 팝업과 주고받기 ─────────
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
        loadSet(msg.text, msg.name).then(reply, (e) => reply({ ok: false, error: e.message }));
        return true;
      }
      if (msg?.type === 'RR_OPEN') {
        openWithSet().then(reply, (e) => reply({ ok: false, error: e.message }));
        return true;
      }
      if (msg?.type === 'RR_PING') { reply({ ok: true, set: loadedSet ? { name: loadedSet.name, n: loadedSet.blocks.length } : null }); return; }
    });
  }

  // 테스트용
  window.__crackReplyRewriterParse = parseSet;
  window.__crackReplyRewriterSplit = splitLong;
  window.__crackReplyRewriterLoad = loadSet;
})();
