// 크랙 툴박스 — 백그라운드
// ① TXT 자동 입력: 신뢰 클릭·키 입력(디버거)  ② QA 러너: 탭 깨어 있게·창 떼어내기
// ③ 팝업에서 도구 열기  ④ 새 버전 확인  ⑤ Dearest 폴더 자동 인식·파일 읽기
importScripts("lib/update-check.js", "lib/dearest.js");

// ------------------------------------------------------------ ① TXT 자동 입력
const attachedTabs = new Set();

async function ensureAttached(tabId) {
  if (attachedTabs.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    attachedTabs.add(tabId);
  } catch (error) {
    const message = String(error?.message || error);
    if (/already attached|Another debugger/i.test(message)) {
      throw new Error("다른 디버거가 이 탭을 사용 중입니다. Chrome 개발자도구를 닫고 다시 실행하세요.");
    }
    throw error;
  }
}

async function detach(tabId) {
  if (!attachedTabs.has(tabId)) return;
  try { await chrome.debugger.detach({ tabId }); } catch (_) {}
  attachedTabs.delete(tabId);
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) attachedTabs.delete(source.tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedTabs.delete(tabId);
});

const DEBUGGER_TYPES = ["CRACK_TXT_DEBUGGER_START_V26", "CRACK_TXT_DEBUGGER_CLICK_V26", "CRACK_TXT_DEBUGGER_STOP_V26", "CRACK_TXT_DEBUGGER_KEY_V30", "CRACK_TXT_DEBUGGER_REPLACE_TEXT_V40"];

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  if (!tabId) return;
  if (!DEBUGGER_TYPES.includes(message?.type)) return;

  (async () => {
    if (message.type === "CRACK_TXT_DEBUGGER_START_V26") {
      await ensureAttached(tabId);
      return { ok: true };
    }
    if (message.type === "CRACK_TXT_DEBUGGER_STOP_V26") {
      await detach(tabId);
      return { ok: true };
    }

    if (message.type === "CRACK_TXT_DEBUGGER_KEY_V30") {
      await ensureAttached(tabId);
      const key = String(message.key || "Enter");
      if (key !== "Enter") throw new Error("현재는 Enter 키만 지원합니다.");
      const base = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "char", text: "\r", unmodifiedText: "\r", ...base });
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
      return { ok: true };
    }

    if (message.type === "CRACK_TXT_DEBUGGER_REPLACE_TEXT_V40") {
      await ensureAttached(tabId);
      const text = String(message.text ?? "");
      const ctrl = { key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 };
      const selectAll = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65, modifiers: 2 };
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "rawKeyDown", ...ctrl, modifiers: 2 });
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "rawKeyDown", ...selectAll });
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "keyUp", ...selectAll });
      await chrome.debugger.sendCommand({ tabId }, "Input.dispatchKeyEvent", { type: "keyUp", ...ctrl, modifiers: 0 });
      await chrome.debugger.sendCommand({ tabId }, "Input.insertText", { text });
      return { ok: true };
    }

    await ensureAttached(tabId);
    const x = Number(message.x);
    const y = Number(message.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("클릭 좌표가 올바르지 않습니다.");
    await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
      type: "mouseMoved", x, y, button: "none", buttons: 0, pointerType: "mouse",
    });
    await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
      type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, pointerType: "mouse",
    });
    await chrome.debugger.sendCommand({ tabId }, "Input.dispatchMouseEvent", {
      type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, pointerType: "mouse",
    });
    return { ok: true };
  })().then(sendResponse).catch((error) => sendResponse({ ok: false, reason: String(error?.message || error) }));
  return true;
});

// ------------------------------------------------------------ ② QA 러너
// 진행 중에는 크롬이 이 탭을 재우거나(메모리 절약) 버리지 못하게 한다. 끝나면 원래대로.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "CRACK_QA_KEEPALIVE" || !sender.tab?.id) return;
  chrome.tabs.update(sender.tab.id, { autoDiscardable: !msg.on }).catch(() => {});
});

// 크랙 탭을 작은 창으로 떼어낸다 (가려지지 않게 화면 구석에 두라고)
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "CRACK_QA_DETACH" || !sender.tab?.id) return;
  chrome.windows.create({ tabId: sender.tab.id, type: "normal", width: 560, height: 860, focused: true }).catch(() => {});
});

// ------------------------------------------------------------ ③ 팝업에서 도구 열기
const CRACK = "https://crack.wrtn.ai/";
const MY = "https://crack.wrtn.ai/my";

async function openQa(tab) {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "CRACK_QA_TOGGLE" });
  } catch (_) {
    // 설치 직후라 콘텐츠 스크립트가 아직 없는 탭 → 한 번 주입하고 다시 시도
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["qa/pool.js", "qa/content.js"] });
      await chrome.tabs.sendMessage(tab.id, { type: "CRACK_QA_TOGGLE" });
    } catch (_) {}
  }
}

async function openBump(tab) {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "cvb-open" });
  } catch (_) {
    // 설치하기 전부터 열려 있던 탭이라 스크립트가 없으면 새로 불러온다.
    chrome.tabs.reload(tab.id);
  }
}

async function refreshBadge(force) {
  try {
    const info = await self.ToolboxUpdate.check({ force });
    await chrome.action.setBadgeText({ text: info.available ? "N" : "" });
    if (info.available) await chrome.action.setBadgeBackgroundColor({ color: "#007aff" });
    return info;
  } catch (_) { return null; }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!["TOOLBOX_OPEN", "TOOLBOX_UPDATE_STATUS", "TOOLBOX_OPEN_UPDATE"].includes(msg?.type)) return;
  (async () => {
    if (msg.type === "TOOLBOX_UPDATE_STATUS") return refreshBadge(!!msg.force);
    if (msg.type === "TOOLBOX_OPEN_UPDATE") {
      await chrome.tabs.create({ url: chrome.runtime.getURL("update.html") });
      return { ok: true };
    }
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    // 크랙 탭이 아니면(주소를 볼 수 없는 탭 포함) 내 작품을 새 탭으로 연다.
    if (!tab?.id || !(tab.url || "").startsWith(CRACK)) {
      await chrome.tabs.create({ url: MY });
      return { ok: true, opened: "my" };
    }
    if (msg.tool === "qa") await openQa(tab);
    else if (msg.tool === "my") {
      try { await chrome.tabs.sendMessage(tab.id, { type: "DEAREST_OPEN_PANEL" }); }
      catch (_) { chrome.tabs.reload(tab.id); }
    }
    else await openBump(tab);
    return { ok: true };
  })().then(sendResponse).catch((error) => sendResponse({ ok: false, reason: String(error?.message || error) }));
  return true;
});

// ------------------------------------------------------------ ⑤ Dearest 폴더 자동 인식 · 내 작품 목록
const D = self.ToolboxDearest;
const RESCAN_TTL = 15000;
const CRACK_API = "https://crack-api.wrtn.ai/crack-api";

async function getCrackAccessToken() {
  if (!chrome.cookies) return null;
  try {
    const c = await chrome.cookies.get({ url: CRACK, name: "access_token" });
    if (c && c.value) return c.value;
    const all = await chrome.cookies.getAll({ name: "access_token" });
    const hit = all.find((x) => /(^|\.)wrtn\.ai$/.test(x.domain.replace(/^\./, "")));
    return hit ? hit.value : null;
  } catch (_) { return null; }
}

async function fetchMyStoriesFromApi() {
  const token = await getCrackAccessToken();
  if (!token) return { ok: false, login: true, error: "크랙 로그인 쿠키를 찾지 못했어요." };
  const out = [];
  let cursor = null;
  for (let page = 0; page < 40; page++) {
    const url = `${CRACK_API}/content/me?limit=20&sort=createdAt` + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
    });
    if (res.status === 401) return { ok: false, login: true, error: "크랙 로그인이 필요해요." };
    if (!res.ok) return { ok: false, error: `내 작품 목록 응답 오류 (${res.status})` };
    const json = await res.json().catch(() => null);
    const d = (json && (json.data || json)) || {};
    const list = d.contents || d.items || d.list || d.stories || [];
    if (!Array.isArray(list) || !list.length) break;
    for (const x of list) {
      const type = String(x.type || "story").toLowerCase();
      if (type === "character") continue;
      const storyId = String(x.sourceId || x._id || "");
      if (!storyId) continue;
      out.push({
        storyId,
        sourceId: String(x.sourceId || ""),
        id: String(x._id || ""),
        name: String(x.name || "").trim(),
        isAdult: !!x.isAdult,
        type,
        visibility: String(x.visibility || ""),
      });
    }
    cursor = d.nextCursor || d.cursor || null;
    if (!cursor) break;
    await new Promise((r) => setTimeout(r, 120));
  }
  return { ok: true, stories: out };
}

async function ensureDearestIndex({ force = false } = {}) {
  const handle = await D.getRootHandle();
  const cached = (await chrome.storage.local.get(D.CACHE_KEY))[D.CACHE_KEY] || null;
  if (!handle) return { ok: false, needFolder: true, cached };
  const perm = await D.queryReadPermission(handle);
  if (perm !== "granted") {
    return { ok: false, needPermission: true, rootName: handle.name || "Dearest", cached };
  }
  const stale = !cached || !cached.scannedAt || Date.now() - cached.scannedAt > RESCAN_TTL;
  if (force || stale) {
    try {
      const index = await D.scanDearest(handle);
      await chrome.storage.local.set({ [D.CACHE_KEY]: index });
      return { ok: true, handle, index };
    } catch (e) {
      return { ok: false, needPermission: true, error: String(e?.message || e), rootName: handle.name || "Dearest", cached };
    }
  }
  return { ok: true, handle, index: cached };
}

async function openFolderPicker(autoClose = false) {
  const base = chrome.runtime.getURL("folder.html");
  const targetUrl = autoClose ? `${base}?auto=1` : base;
  const tabs = await chrome.tabs.query({ url: `${base}*` });
  if (tabs.length && tabs[0].id != null) {
    await chrome.tabs.update(tabs[0].id, { active: true, url: targetUrl });
    if (tabs[0].windowId != null) await chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
    return { ok: true };
  }
  await chrome.tabs.create({ url: targetUrl });
  return { ok: true };
}

const DEAREST_TYPES = ["DEAREST_OPEN_PICKER", "DEAREST_STATUS", "DEAREST_SCAN", "DEAREST_MATCH", "DEAREST_READ_FILES", "DEAREST_READ_COMMENT", "DEAREST_FETCH_MY_WORKS"];
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!DEAREST_TYPES.includes(msg?.type)) return;
  (async () => {
    if (msg.type === "DEAREST_OPEN_PICKER") {
      return openFolderPicker(!!msg.autoClose);
    }
    if (msg.type === "DEAREST_FETCH_MY_WORKS") {
      return fetchMyStoriesFromApi();
    }
    if (msg.type === "DEAREST_STATUS" || msg.type === "DEAREST_SCAN") {
      const res = await ensureDearestIndex({ force: msg.type === "DEAREST_SCAN" || !!msg.force });
      if (!res.ok) {
        return {
          ok: false,
          connected: !res.needFolder,
          granted: false,
          needFolder: !!res.needFolder,
          needPermission: !!res.needPermission,
          rootName: res.rootName || res.cached?.rootName || "",
          count: res.cached?.entries?.length || 0,
          entries: res.cached?.entries || [],
          error: res.error || "",
        };
      }
      return {
        ok: true,
        connected: true,
        granted: true,
        rootName: res.index.rootName,
        count: res.index.entries.length,
        scannedAt: res.index.scannedAt,
        entries: res.index.entries,
      };
    }
    if (msg.type === "DEAREST_MATCH") {
      const res = await ensureDearestIndex({ force: !!msg.force });
      if (!res.ok) return { ok: false, needFolder: !!res.needFolder, needPermission: !!res.needPermission, rootName: res.rootName || "" };
      const entry = D.matchStory(res.index, { name: msg.name, isAdult: msg.isAdult });
      return { ok: true, entry, rootName: res.index.rootName, total: res.index.entries.length };
    }
    if (msg.type === "DEAREST_READ_FILES") {
      const res = await ensureDearestIndex({ force: !!msg.force });
      if (!res.ok) return { ok: false, needFolder: !!res.needFolder, needPermission: !!res.needPermission, rootName: res.rootName || "" };
      let entry = msg.entry || null;
      if (msg.name) {
        entry = D.matchStory(res.index, { name: msg.name, isAdult: msg.isAdult }) || entry;
      }
      if (!entry) return { ok: false, error: "이 작품과 일치하는 폴더를 찾지 못했어요." };
      const { files, fileSources } = await D.readEntryFiles(res.handle, entry, msg.kinds || D.ALL_KINDS);
      return { ok: true, entry, files, fileSources };
    }
    if (msg.type === "DEAREST_READ_COMMENT") {
      const res = await ensureDearestIndex({ force: !!msg.force });
      if (!res.ok) return { ok: false, needFolder: !!res.needFolder, needPermission: !!res.needPermission, rootName: res.rootName || "" };
      let entry = msg.entry || null;
      if (msg.name) {
        entry = D.matchStory(res.index, { name: msg.name, isAdult: msg.isAdult }) || entry;
      }
      if (!entry) return { ok: false, error: "이 작품과 일치하는 폴더를 찾지 못했어요." };
      const comment = await D.readCommentFile(res.handle, entry);
      if (!comment) return { ok: false, error: `최신 폴더(${entry.latestDir})에 댓글세트 파일이 없어요.` };
      return { ok: true, entry, text: comment.text, name: comment.name };
    }
  })().then(sendResponse).catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

// ------------------------------------------------------------ ④ 새 버전 확인
chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === "update" && (await chrome.storage.local.get("toolbox.updateApplied"))["toolbox.updateApplied"]) {
    chrome.tabs.create({ url: chrome.runtime.getURL("update.html#done") });
  }
  refreshBadge(true);
});
chrome.runtime.onStartup.addListener(() => { refreshBadge(false); });
