// 크랙 내 작품(/my) MAIN world 브리지
// - 크랙이 불러오는 내 작품 목록(/content/me 등) 응답을 읽기 전용으로 기억하고
// - 화면 카드의 React fiber에서 작품명 · isAdult(S/US) · storyId · ⋯ 버튼을 정확히 읽어 전달합니다.
(() => {
  'use strict';
  if (window.__CRACK_MY_BRIDGE_V1__) return;
  window.__CRACK_MY_BRIDGE_V1__ = true;

  const fetchedById = new Map(); // storyId -> { storyId, id, name, isAdult, type, visibility, order }
  let fetchSeq = 0;

  function recordStory(raw) {
    if (!raw || typeof raw !== 'object') return;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) return;
    const type = String(raw.type || 'story').toLowerCase();
    if (type === 'character') return;
    const storyId = String(raw.sourceId || raw.storyId || raw._id || '');
    if (!storyId) return;
    const isAdult = typeof raw.isAdult === 'boolean'
      ? raw.isAdult
      : (typeof raw.adult === 'boolean' ? raw.adult : (typeof raw.isSafety === 'boolean' ? !raw.isSafety : null));
    if (isAdult === null) return;
    const prev = fetchedById.get(storyId);
    fetchedById.set(storyId, {
      storyId,
      id: String(raw._id || storyId),
      name,
      isAdult,
      type,
      visibility: String(raw.visibility || prev?.visibility || ''),
      order: prev ? prev.order : fetchSeq++,
    });
  }

  function harvestPayload(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 5) return;
    if (Array.isArray(obj)) {
      for (const item of obj) harvestPayload(item, depth + 1);
      return;
    }
    if (typeof obj.name === 'string' && ('isAdult' in obj || 'isSafety' in obj) && (obj.sourceId || obj._id || obj.storyId)) {
      recordStory(obj);
      return;
    }
    for (const key of ['data', 'contents', 'items', 'list', 'stories', 'props', 'pageProps']) {
      if (obj[key]) harvestPayload(obj[key], depth + 1);
    }
  }

  // 크랙이 자체적으로 호출하는 /content/me 응답을 읽기만 합니다(요청/토큰 불간섭).
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
        if (/\/content\/me\b|\/stories\b/.test(url)) {
          p.then((res) => {
            if (!res || !res.ok) return;
            res.clone().json().then((json) => harvestPayload(json)).catch(() => {});
          }).catch(() => {});
        }
      } catch (_) {}
      return p;
    };
  }

  // __NEXT_DATA__ 초기 스캔
  try {
    const nd = document.getElementById('__NEXT_DATA__');
    if (nd?.textContent) harvestPayload(JSON.parse(nd.textContent));
  } catch (_) {}

  function visible(el) {
    if (!(el instanceof Element)) return false;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  }

  function fiberOf(el) {
    for (const k of Object.keys(el)) {
      if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return el[k];
    }
    return null;
  }

  function extractStoryFromProps(props) {
    if (!props || typeof props !== 'object') return null;
    const candidates = [props, props.story, props.item, props.content, props.data, props.work];
    for (const c of candidates) {
      if (!c || typeof c !== 'object') continue;
      if (typeof c.name !== 'string' || !c.name.trim()) continue;
      const isAdult = typeof c.isAdult === 'boolean'
        ? c.isAdult
        : (typeof c.adult === 'boolean' ? c.adult : (typeof c.isSafety === 'boolean' ? !c.isSafety : null));
      if (isAdult === null) continue;
      const type = String(c.type || 'story').toLowerCase();
      if (type === 'character') return { skipCharacter: true };
      const storyId = String(c.sourceId || c.storyId || c._id || '');
      if (!storyId) continue;
      return { storyId, id: String(c._id || storyId), name: c.name.trim(), isAdult, type, visibility: String(c.visibility || '') };
    }
    return null;
  }

  function storyFromElementFiber(el) {
    let f = fiberOf(el);
    for (let i = 0; f && i < 28; i++, f = f.return) {
      const found = extractStoryFromProps(f.memoizedProps);
      if (found) return found;
    }
    return null;
  }

  function scanMyPageCards() {
    // 기존 태그 정리
    document.querySelectorAll('[data-tb-my-menu]').forEach((el) => delete el.dataset.tbMyMenu);

    const domStories = [];
    const seen = new Set();

    // 1) 화면의 버튼들 중 각 작품 카드의 ⋯(메뉴) 버튼을 fiber로 매칭
    const buttons = [...document.querySelectorAll('button')].filter(visible);
    for (const btn of buttons) {
      const r = btn.getBoundingClientRect();
      // ⋯ 버튼은 보통 텍스트가 비어 있거나 '⋯'/'...'이고, 카드 오른쪽에 있는 작은 아이콘 버튼
      const txt = (btn.textContent || '').trim();
      const maybeMenu = btn.getAttribute('aria-haspopup') === 'menu' ||
        /더보기|메뉴|옵션|more|menu/i.test(btn.getAttribute('aria-label') || '') ||
        ((txt === '' || txt === '⋯' || txt === '...') && btn.querySelector('svg') && r.width <= 52 && r.height <= 52 && r.top > 100);
      if (!maybeMenu) continue;

      const info = storyFromElementFiber(btn);
      if (!info || info.skipCharacter) continue;
      if (seen.has(info.storyId)) continue;
      seen.add(info.storyId);
      btn.dataset.tbMyMenu = info.storyId;
      recordStory(info);
      domStories.push({ ...info, hasMenuButton: true, top: Math.round(r.top) });
    }

    // 2) fetch로 받아둔 작품 목록(스크롤 아래 아직 안 보이는 작품 포함)도 합침
    const combined = [...domStories];
    const fetchedList = [...fetchedById.values()].sort((a, b) => a.order - b.order);
    for (const s of fetchedList) {
      if (seen.has(s.storyId)) continue;
      seen.add(s.storyId);
      combined.push({ ...s, hasMenuButton: false, top: 999999 });
    }

    // 3) fiber/fetch 모두 못 잡았을 때 최후 DOM 텍스트 폴백
    if (!combined.length) {
      let fallbackIdx = 0;
      for (const btn of buttons) {
        const r = btn.getBoundingClientRect();
        const txt = (btn.textContent || '').trim();
        if (!(btn.getAttribute('aria-haspopup') === 'menu' || (txt === '' && btn.querySelector('svg') && r.width <= 52 && r.height <= 52 && r.top > 120))) continue;
        // 카드 컨테이너 찾기
        let card = btn.parentElement;
        for (let i = 0; card && i < 6; i++, card = card.parentElement) {
          const cr = card.getBoundingClientRect();
          if (cr.width > 360 && cr.height >= 70 && cr.height <= 260) break;
        }
        if (!card) continue;
        const text = (card.innerText || '').trim();
        if (!text.includes('스토리') || text.includes('캐릭터')) continue;
        const lines = text.split('\n').map((s) => s.trim()).filter(Boolean)
          .filter((l) => !/^(비공개|공개|링크 공개|스토리|예약 공개|오리지널 신청|safety)$/i.test(l) && !/^오리지널 신청/.test(l));
        const name = lines[0] || '';
        if (!name) continue;
        const html = card.innerHTML || '';
        const isSafety = /\bsafety\b/i.test(text) || /safety/i.test(html);
        const key = `dom-${fallbackIdx++}`;
        btn.dataset.tbMyMenu = key;
        combined.push({ storyId: key, id: key, name, isAdult: !isSafety, type: 'story', visibility: '', hasMenuButton: true, domOnly: true, top: Math.round(r.top) });
      }
    }

    return combined;
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.type !== 'DEAREST_MY_SCAN_REQ') return;
    const { requestId } = event.data;
    try {
      const stories = scanMyPageCards();
      window.postMessage({ type: 'DEAREST_MY_SCAN_RES', requestId, ok: true, stories }, '*');
    } catch (e) {
      window.postMessage({ type: 'DEAREST_MY_SCAN_RES', requestId, ok: false, stories: [], error: String(e?.message || e) }, '*');
    }
  });
})();
