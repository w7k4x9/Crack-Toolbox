/*
 * 크랙 툴박스 - 대댓글 재작성 (삭제 후 다시 등록)
 *
 * 머릿말(＾ 0o0 / ミ ・ 。・ ミ / —○———○———)로 시작하는 댓글을 찾아
 * 그 댓글 옆에 [↻ 대댓글 재작성] 버튼을 붙인다.
 * 누르면: 답글 펼치기 → 내 대댓글 목록 표시(체크/수정 가능) → 백업 저장
 *         → 선택한 대댓글을 ⋯ → 삭제하기로 지움 → 입력칸에 다시 써서 등록.
 *
 * - 클릭·입력은 사람이 하던 것을 대신할 뿐, 크랙 API·토큰은 다루지 않는다.
 * - 지우기 전에 원문을 .txt 로 내려받고 chrome.storage 에도 남긴다(최근 50건).
 */
(() => {
  if (window.top !== window || window.__crackReplyRewriter) return;
  window.__crackReplyRewriter = true;

  // ───────── 설정 ─────────
  const HEADER_TEST = (t) => /0o0/.test(t) && /ミ/.test(t) && /—○/.test(t);
  const BACKUP_KEY = 'crackReplyRewriterBackups';
  const STEP_TIMEOUT = 10000;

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
  const replyCountOf = (btn) => {
    const m = (btn?.getAttribute('aria-label') || '').match(/답글\s*(\d+)/);
    return m ? +m[1] : null;
  };

  async function saveBackup(entry) {
    try {
      if (window.chrome?.storage?.local) {
        const cur = (await chrome.storage.local.get(BACKUP_KEY))[BACKUP_KEY] || [];
        cur.unshift(entry);
        await chrome.storage.local.set({ [BACKUP_KEY]: cur.slice(0, 50) });
      }
    } catch (e) { /* 아래 localStorage 로 */ }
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

  // ───────── DOM 찾기 ─────────
  // 댓글 한 덩어리 = 답글 버튼을 품은 .border-b 블록
  const commentBlockOf = (replyBtn) => replyBtn.closest('div.border-b') || replyBtn.closest('div.py-5')?.parentElement;
  const replyBtnOf = (block) => block.querySelector('button[aria-label^="답글"]');
  const bodyOf = (el) => el.querySelector('span.whitespace-pre-line');
  const isHeaderComment = (block) => HEADER_TEST(bodyOf(block)?.textContent || '');

  // 대댓글 항목들 (들여쓰기 pl-9 줄)
  function replyItems(block) {
    return [...block.querySelectorAll('div.pl-9')].filter((el) => bodyOf(el) && el.querySelector('button[aria-label="댓글 옵션 더보기"]'));
  }
  function readReply(item) {
    const lines = item.innerText.split('\n').map((s) => s.trim()).filter(Boolean);
    return {
      author: lines[0] || '',
      text: bodyOf(item).textContent, // 줄바꿈 그대로
    };
  }
  const authorOfComment = (block) => block.innerText.split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
  const findTextarea = (block) => block.querySelector('textarea');
  const findSubmit = (block) => [...block.querySelectorAll('button')].find((b) => b.innerText.trim() === '등록');

  async function ensureExpanded(block) {
    const btn = replyBtnOf(block);
    if (btn.getAttribute('aria-expanded') !== 'true') {
      realClick(btn);
      await waitFor(() => findTextarea(block));
      await sleep(600);
    }
  }

  // ───────── 동작: 삭제 / 등록 ─────────
  async function deleteReply(block, text) {
    const item = replyItems(block).find((it) => bodyOf(it).textContent === text);
    if (!item) throw new Error('지울 대댓글을 찾지 못했어요');
    const before = replyItems(block).length;
    realClick(item.querySelector('button[aria-label="댓글 옵션 더보기"]'));
    const del = await waitFor(() =>
      [...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === '삭제하기'));
    if (!del) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      throw new Error('삭제하기 메뉴가 없어요 (내 대댓글이 아니거나 로그인 계정이 달라요)');
    }
    realClick(del);
    // 확인 창이 뜨면 '삭제'/'확인' 누르기
    const ok = await waitFor(() => {
      const dlg = document.querySelector('[role="alertdialog"],[role="dialog"]');
      if (!dlg) return null;
      return [...dlg.querySelectorAll('button')].reverse().find((b) => /^(삭제|삭제하기|확인|네)$/.test(b.innerText.trim()));
    }, 3000);
    if (ok) realClick(ok);
    const gone = await waitFor(() => replyItems(block).length < before || !replyItems(block).some((it) => bodyOf(it).textContent === text));
    if (!gone) throw new Error('삭제가 반영되지 않았어요');
  }

  async function postReply(block, text) {
    await ensureExpanded(block);
    const ta = await waitFor(() => findTextarea(block));
    if (!ta) throw new Error('답글 입력칸을 찾지 못했어요');
    if (text.length > (ta.maxLength > 0 ? ta.maxLength : 1e9)) throw new Error(`글자 수 초과 (${text.length}/${ta.maxLength})`);
    const before = replyItems(block).length;
    setReactValue(ta, text);
    const btn = await waitFor(() => { const b = findSubmit(block); return b && !b.disabled ? b : null; }, 4000);
    if (!btn) throw new Error('등록 버튼이 켜지지 않았어요');
    realClick(btn);
    const ok = await waitFor(() => replyItems(block).some((it) => bodyOf(it).textContent === text) || replyItems(block).length > before);
    if (!ok) throw new Error('등록이 반영되지 않았어요');
  }

  // ───────── 패널 ─────────
  let panel;
  function closePanel() { panel?.remove(); panel = null; }

  async function openPanel(block) {
    closePanel();
    await ensureExpanded(block);
    const commentAuthor = authorOfComment(block);
    const title = (bodyOf(block)?.textContent || '').trim().split('\n').pop();
    const replies = replyItems(block).map(readReply);

    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:420px;max-height:80vh;overflow:auto;background:#1e1e1e;color:#eee;border:1px solid #444;border-radius:12px;padding:14px;font:13px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)';
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <b>↻ 대댓글 재작성</b><button data-x style="background:none;border:0;color:#aaa;font-size:18px;cursor:pointer">×</button>
      </div>
      <div style="color:#aaa;margin-bottom:8px">${escapeHtml(title)}</div>
      <div data-list></div>
      <div style="color:#aaa;margin:8px 0">체크한 대댓글을 지우고, 아래 순서대로 다시 등록해요. 내용은 바로 고칠 수 있어요. 시작 전에 백업이 저장돼요.</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button data-run style="flex:1;padding:8px;border-radius:8px;border:0;background:#e5484d;color:#fff;cursor:pointer">삭제 후 다시 등록</button>
        <button data-bak style="padding:8px;border-radius:8px;border:1px solid #555;background:#2a2a2a;color:#eee;cursor:pointer">백업만 받기</button>
      </div>
      <div data-log style="margin-top:8px;white-space:pre-line;color:#9cdcfe"></div>`;
    const list = panel.querySelector('[data-list]');
    if (!replies.length) list.innerHTML = '<div style="color:#f99">대댓글이 없어요.</div>';
    replies.forEach((r, i) => {
      const mine = r.author === commentAuthor;
      const row = document.createElement('div');
      row.style.cssText = 'border:1px solid #333;border-radius:8px;padding:8px;margin-bottom:6px';
      row.innerHTML = `<label style="display:flex;gap:6px;align-items:center;cursor:pointer">
          <input type="checkbox" ${mine ? 'checked' : ''} data-i="${i}">
          <span>${i + 1}. <b>${escapeHtml(r.author)}</b> · ${r.text.length}자 · ${escapeHtml(r.text.split('\n')[0].slice(0, 30))}</span></label>
        <textarea data-t="${i}" rows="3" style="width:100%;margin-top:6px;background:#111;color:#ddd;border:1px solid #333;border-radius:6px;font:12px/1.4 monospace;box-sizing:border-box"></textarea>`;
      row.querySelector('textarea').value = r.text;
      list.appendChild(row);
    });
    document.body.appendChild(panel);

    const log = (m) => { panel && (panel.querySelector('[data-log]').textContent += m + '\n'); };
    const selected = () => replies.map((r, i) => ({
      original: r.text,
      text: panel.querySelector(`[data-t="${i}"]`).value,
      on: panel.querySelector(`[data-i="${i}"]`).checked,
      author: r.author,
    })).filter((x) => x.on);

    const backupEntry = (sel) => ({
      at: new Date().toISOString(), url: location.href, comment: title,
      replies: sel.map((s) => ({ original: s.original, repost: s.text })),
    });
    const backupFile = (sel) => sel.map((s, i) => `===== ${i + 1} =====\n${s.original}`).join('\n\n');

    panel.querySelector('[data-x]').onclick = closePanel;
    panel.querySelector('[data-bak]').onclick = async () => {
      const sel = selected();
      await saveBackup(backupEntry(sel));
      downloadText(`대댓글백업_${Date.now()}.txt`, backupFile(sel));
      log(`백업 ${sel.length}개 저장했어요.`);
    };
    panel.querySelector('[data-run]').onclick = async (ev) => {
      const sel = selected();
      if (!sel.length) return log('체크한 대댓글이 없어요.');
      if (sel.some((s) => !s.text.trim())) return log('빈 내용이 있어요.');
      if (!confirm(`"${title}" 아래 대댓글 ${sel.length}개를 삭제하고 다시 등록할까요?\n(삭제는 되돌릴 수 없어요. 백업 파일이 먼저 저장돼요.)`)) return;
      ev.target.disabled = true;
      await saveBackup(backupEntry(sel));
      downloadText(`대댓글백업_${Date.now()}.txt`, backupFile(sel));
      log('백업 저장 완료');
      try {
        for (const [i, s] of sel.entries()) {
          log(`${i + 1}/${sel.length} 삭제 중…`);
          await deleteReply(block, s.original);
          await jitter(800, 1500);
        }
        for (const [i, s] of sel.entries()) {
          log(`${i + 1}/${sel.length} 등록 중…`);
          await postReply(block, s.text);
          await jitter(1200, 2200);
        }
        log('✅ 완료했어요.');
      } catch (e) {
        log('⚠️ 멈춤: ' + e.message + '\n백업 파일에 원문이 있어요.');
      } finally {
        ev.target.disabled = false;
      }
    };
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ───────── 버튼 붙이기 ─────────
  function decorate() {
    document.querySelectorAll('button[aria-label^="답글"]').forEach((btn) => {
      const block = commentBlockOf(btn);
      if (!block || block.dataset.rrDone) return;
      if (replyBtnOf(block) !== btn || !isHeaderComment(block)) return;
      block.dataset.rrDone = '1';
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = '↻ 대댓글 재작성';
      b.title = '툴박스: 대댓글을 지우고 다시 등록';
      b.style.cssText = 'height:24px;padding:0 8px;font-size:12px;border:1px solid #555;border-radius:4px;background:transparent;color:inherit;cursor:pointer;margin-left:4px';
      b.onclick = (e) => { e.stopPropagation(); openPanel(block); };
      btn.insertAdjacentElement('afterend', b);
    });
  }
  decorate();
  new MutationObserver(() => { clearTimeout(decorate.t); decorate.t = setTimeout(decorate, 300); })
    .observe(document.body, { childList: true, subtree: true });
})();
