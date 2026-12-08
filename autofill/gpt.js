// 크랙 TXT 입력기 · ChatGPT 연결
// 1) 입력기 팝업의 [GPT 열기]로 열린 창에만 지침을 입력창에 넣습니다. (사용자가 쓰던 창은 건드리지 않음)
// 2) 그 창에 사용자가 올리거나 붙여넣은 TXT가 이미 양식에 맞으면, GPT를 거치지 않고 원문 그대로 입력기에 넣습니다.
// 3) GPT 답변 중 "===== keyword =====" 같은 구분 줄이 있는 답을 입력기로 자동으로 모읍니다.
// 4) 답을 받을 때마다 스토리 설정→시작 설정→키워드북→단축어 순서로 가장 앞의 문제를 콕 집어 자동 요청합니다(안내 카드에서 끌 수 있음).
(() => {
  "use strict";
  if (window.__CGC_CRACK_TXT_GPT__) return;
  window.__CGC_CRACK_TXT_GPT__ = true;

  const STORE_KEY = "crackTxtAutofill.v48.state";
  const FILL_KEY = "crackTxtAutofill.fill";
  const SESSION_FLAG = "cgc-crack-txt-session";
  const CAPTURED_KEY = "cgc-crack-txt-captured";
  const ALL_KINDS = ["main", "start", "keyword", "shortcut"];
  const TARGETS_KEY = "cgc-crack-txt-targets";
  // 이번 창에서 만들기로 고른 항목(팝업의 "만들 항목"). 고르지 않은 항목은 요청·수집·표시하지 않습니다.
  const flow = () => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(TARGETS_KEY) || "null");
      const picked = ALL_KINDS.filter((k) => Array.isArray(saved) && saved.includes(k));
      return picked.length ? picked : ALL_KINDS;
    } catch (_) { return ALL_KINDS; }
  };
  const LABEL = { main: "스토리 설정", start: "시작 설정", keyword: "키워드북", shortcut: "단축어", media: "미디어" };
  const P = globalThis.CrackTxtParser;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // document_start에서 1회용 표식을 먼저 읽고 주소에서 지웁니다. (ChatGPT 화면 전환 전에 잡기 위해)
  let fillToken = "";
  try {
    const match = location.hash.match(/cgc-fill=([A-Za-z0-9_-]{8,80})/);
    if (match) {
      fillToken = match[1];
      history.replaceState(history.state, "", location.pathname + location.search);
    }
  } catch (_) {}

  // ------------------------------------------------------------ ChatGPT 화면 요소
  const visible = (el) => Boolean(el && el.isConnected && el.getClientRects().length);

  function findComposer() {
    const selectors = [
      "#prompt-textarea",
      'textarea[name="prompt-textarea"]',
      'textarea[data-testid="prompt-textarea"]',
      'div[contenteditable="true"][data-lexical-editor="true"]',
      "div.ProseMirror[contenteditable=\"true\"]",
      'main form [contenteditable="true"]',
      "main form textarea",
    ];
    for (const selector of selectors) {
      const found = [...document.querySelectorAll(selector)].find(visible);
      if (found) return found;
    }
    return null;
  }
  const composerText = (el) => (!el ? "" : ("value" in el && el.tagName !== "DIV" ? el.value : el.innerText || el.textContent || ""));
  const squash = (text) => String(text || "").replace(/[\s\u200b-\u200f\ufeff]+/g, "");
  const hasDraft = (el) => Boolean(squash(composerText(el)));

  // 정지 버튼만 봅니다. "Stop" 글자가 들어간 다른 버튼(음성 받아쓰기 등)은 보지 않습니다.
  function isGenerating() {
    const selectors = [
      'button[data-testid="stop-button"]', 'button[aria-label="Stop streaming"]',
      'button[aria-label="Stop generating"]', 'button[aria-label="스트리밍 중지"]', 'button[aria-label="응답 생성 중지"]',
    ];
    return selectors.some((selector) => [...document.querySelectorAll(selector)].some(visible));
  }

  // 화면에서 읽기(예비). ChatGPT 화면 구조가 바뀌어도 되도록 여러 표시를 차례로 시도합니다.
  function assistantRoots() {
    const tries = [
      '[data-message-author-role="assistant"]',
      '[data-turn="assistant"]',
      'article[data-testid^="conversation-turn-"]',
    ];
    for (const selector of tries) {
      let roots = [...document.querySelectorAll(selector)]
        .filter((el) => !el.querySelector('[data-message-author-role="user"]') && el.getAttribute("data-turn") !== "user");
      roots = roots.filter((el) => !roots.some((other) => other !== el && other.contains(el)));
      if (roots.length) return roots;
    }
    return [];
  }

  function findSendButton() {
    const selectors = [
      "#composer-submit-button", 'button[data-testid="send-button"]', 'button[data-testid*="send-button"]',
      'button[aria-label="Send prompt"]', 'button[aria-label="Send message"]', "main form button[type=\"submit\"]",
    ];
    for (const selector of selectors) {
      for (const button of document.querySelectorAll(selector)) {
        if (!visible(button) || button.disabled || button.getAttribute("aria-disabled") === "true") continue;
        if (/stop|중지/i.test(`${button.getAttribute("aria-label") || ""} ${button.dataset.testid || ""}`)) continue;
        return button;
      }
    }
    return null;
  }

  async function waitFor(check, timeout, step = 250) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const value = check();
      if (value) return value;
      await sleep(step);
    }
    return null;
  }

  // 입력창 맨 끝에 글을 넣습니다. 붙여넣기 이벤트는 쓰지 않습니다(긴 글이 첨부파일로 바뀌는 것을 피하려고).
  async function insertText(el, text) {
    el.focus();
    const done = () => {
      const now = squash(composerText(findComposer() || el));
      const want = squash(text);
      return now.includes(want.slice(0, 40)) && now.includes(want.slice(-40));
    };
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      await sleep(200);
      return done();
    }
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_) {}
    try { document.execCommand("insertText", false, text); } catch (_) {}
    await sleep(300);
    if (done()) return true;
    // 마지막 수단: 편집기 내용을 직접 바꾸고 입력 이벤트를 알립니다.
    try {
      el.textContent = text;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    } catch (_) {}
    await sleep(300);
    return done();
  }

  async function sendText(text) {
    if (isGenerating()) return toast("GPT가 아직 답을 쓰는 중이에요. 끝난 뒤 눌러 주세요.");
    const el = findComposer();
    if (!el) return toast("GPT 입력창을 찾지 못했어요.");
    if (hasDraft(el)) return toast("입력창에 쓰던 내용이 있어서 보내지 않았어요. 입력창을 비운 뒤 다시 눌러 주세요.");
    if (!(await insertText(el, text))) return toast("입력창에 글을 넣지 못했어요.");
    const send = await waitFor(findSendButton, 6000);
    if (!send) return toast("보내기 버튼을 찾지 못했어요. 엔터를 눌러 보내 주세요.");
    send.click();
    api.nextAt = 0;
  }

  // ------------------------------------------------------------ 저장소
  async function readState() {
    try { return (await chrome.storage.local.get(STORE_KEY))[STORE_KEY] || {}; } catch (_) { return {}; }
  }
  // 사용자가 준 파일(locked)은 GPT가 다시 쓴 답으로 덮어쓰지 않습니다. GPT가 원문을 바꿔 적을 수 있어서요.
  const skippedKinds = new Set();
  async function mergeSections(sections, order, source = "GPT 자동", locked = false) {
    const state = await readState();
    const applied = [];
    for (const kind of order) {
      if (!flow().includes(kind)) { skippedKinds.add(kind); continue; }   // 고르지 않은 항목은 받지 않음
      if (!locked && state[kind]?.locked) continue;
      // GPT가 나중에 대충 다시 쓴 답이 멀쩡하던 구역을 망가뜨리지 않게, 더 나빠지는 교체는 막습니다.
      if (!locked && state[kind]?.text && badness(kind, sections[kind]) > badness(kind, state[kind].text)) continue;
      state[kind] = { source, text: sections[kind], ...(locked ? { locked: true } : {}) };
      applied.push(kind);
    }
    if (applied.length) await chrome.storage.local.set({ [STORE_KEY]: state });
    return applied;
  }

  // 구역 하나의 "문제 점수". 0이면 입력 가능. 스토리 설정은 형식이 자유라 너무 짧은 것만 문제로 봅니다.
  const MAIN_MIN = 100;
  function badness(kind, text) {
    if (!text || !text.trim()) return 100;
    if (kind === "main") return text.trim().length < MAIN_MIN ? 50 : 0;
    const v = P.validate({ [kind]: text });
    return v.issues.filter((i) => i.blocking).length * 10 + v.issues.filter((i) => !i.blocking).length;
  }

  // GPT가 자료의 "· 제목 — 본문 (검색어: …)" 줄을 통째로 본문에 넣으면, 제목과 검색어가 두 번 들어가 글자 수가 넘칩니다.
  // 제목 줄과 똑같은 앞머리, 키워드 줄이 있는 항목의 끝 "(검색어: …)"처럼 완전히 겹치는 부분만 떼어 냅니다.
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function tidyKeyword(text) {
    const lines = text.split("\n");
    const out = [];
    let next = 1, title = "";
    for (let line of lines) {
      const header = line.match(/^[ \t]*(\d{1,3})[.)]?[ \t]+(\S.*)$/);
      if (header && Number(header[1]) === next) { next += 1; title = header[2].trim(); out.push(line); continue; }
      if (title && !/^[ \t]*키워드[ \t]*[:：]/.test(line)) {
        line = line.replace(new RegExp(`^[ \\t]*[·•*\\-]?[ \\t]*${escapeRe(title)}[ \\t]*[—–:\\-][ \\t]*`), "");
        line = line.replace(/[ \t]*[（(][ \t]*(?:검색어|키워드)[ \t]*[:：][^()（）\n]*[)）][ \t]*$/, "");
      }
      out.push(line);
    }
    return out.join("\n");
  }

  // 단축어도 같은 방식: 본문 첫머리에 "/이름 (설명) :"이 다시 붙어 있으면 떼어 냅니다.
  function tidyShortcut(text) {
    return text.split(/(^[ \t]*\*{4,}[ \t]*$)/m).map((block) => {
      if (/^[ \t]*\*{4,}[ \t]*$/.test(block)) return block;
      const lines = block.split("\n");
      const at = lines.findIndex((line) => line.trim());
      if (at < 0 || lines.length < at + 3) return block;
      const name = lines[at].trim().replace(/^[\/／]+/, ""), desc = lines[at + 1].trim();
      const head = new RegExp(`^[ \\t]*[\\/／]?${escapeRe(name)}[ \\t]*(?:[（(][ \\t]*${escapeRe(desc)}[ \\t]*[)）])?[ \\t]*[:：—–\\-][ \\t]*`);
      lines[at + 2] = lines[at + 2].replace(head, "");
      return lines.join("\n");
    }).join("");
  }

  // 스토리 설정 → 시작 설정 → 키워드북 → 단축어 순서로, 지금 남은 문제를 앞에서부터 나열합니다.
  function problemsOf(state) {
    const kinds = flow().filter((k) => state[k]?.text);
    const validation = kinds.length ? P.validate(Object.fromEntries(kinds.map((k) => [k, state[k].text]))) : null;
    const list = [];
    for (const kind of flow()) {
      const text = state[kind]?.text;
      if (!text) { list.push({ kind, type: "missing" }); continue; }
      if (kind === "main" && text.trim().length < MAIN_MIN && !state[kind].locked) { list.push({ kind, type: "short" }); continue; }
      const issues = (validation?.issues || []).filter((i) => i.kind === kind);
      if (issues.some((i) => i.blocking)) list.push({ kind, type: "invalid", issues });
      else if (issues.length) list.push({ kind, type: "warn", issues });
    }
    return { list, validation, next: list.find((p) => p.type !== "warn") || null };
  }

  function requestTextFor(problem) {
    if (problem.type === "invalid" || problem.type === "warn") return globalThis.CRACK_BUILD_FIX({ issues: problem.issues });
    const extra = problem.kind === "main"
      ? " 내 자료의 세계관·인물·진행 규칙 문장을 제목 줄과 기호까지 한 줄도 빼지 말고 그대로 옮겨. 길어도 요약하거나 생략하지 마."
      : "";
    const why = problem.type === "short" ? "방금 답은 내용이 거의 비어 있었어. " : "";
    return `${why}${problem.kind} 구역을 써 줘. 처음 규칙 그대로, 첫 줄이 "===== ${problem.kind} ====="인 코드블록 하나만.${extra}`;
  }

  // ------------------------------------------------------------ 사용자가 준 파일·붙여넣기 바로 받기
  function kindFromName(name) {
    const n = String(name || "").normalize("NFKC").toLowerCase();
    return ["main", "start", "keyword", "shortcut", "media"].find((kind) =>
      n.includes(`_${kind}`) || n.includes(`-${kind}`) || n.includes(` ${kind}`) || n.startsWith(`${kind}.`) || n.startsWith(`${kind}(`)) || null;
  }

  // 파일 이름을 몰라도, 이미 양식대로 된 글은 모양으로 알아봅니다.
  // 첫 줄부터 양식이 시작되고 항목 전부가 규칙을 지킬 때만 인정합니다(섞인 자료를 잘못 고정하지 않게).
  function detectFormatted(text) {
    const source = P.trimFences(P.clean(text));
    const first = source.split("\n").find((line) => line.trim()) || "";
    const kind = P.guessKind(source);
    if (!kind) return null;
    const report = P.inspect(kind, source);
    if (kind === "start") return /^[ \t]*\*{0,3}[ \t]*\[[^\]]+프롤로그\]/.test(first) && report.count >= 1 ? kind : null;
    if (kind === "keyword") return /^[ \t]*1[ \t.)]/.test(first) && report.count >= 3 && report.items.every((i) => i.keywords.length) ? kind : null;
    if (kind === "shortcut") return report.count >= 3 && report.notes.length === 0 ? kind : null;
    return null;
  }

  // 사용자가 이 창에 준 글(파일·붙여넣기)을 기억해 둡니다. GPT가 옮겨 적다 줄을 빠뜨리면 이걸로 되돌립니다.
  const userSources = [];
  const normLine = (line) => line.replace(/^[\s#>*\-–—•]+/, "").replace(/\s+/g, " ").trim();
  // GPT 답의 줄들이 사용자가 준 글 안에 거의 다 그대로 있으면, GPT는 그 글을 옮겨 적은 것입니다.
  // 그 경우 원문에서 해당 부분(제목 줄·글머리표 포함)을 잘라 GPT가 빠뜨린 줄을 되살립니다.
  // 한 파일에 전부 들어 있어도 해당 구역만 찾아냅니다. GPT가 새로 정리한 답(원문과 다른 줄)은 건드리지 않습니다.
  function restoreOriginal(kind, gptText) {
    const got = gptText.split("\n").map(normLine).filter(Boolean);
    if (got.length < 5) return null;
    const gotSet = new Set(got);
    for (const src of userSources) {
      const raw = src.text.split("\n");
      const norm = raw.map(normLine);
      const have = new Set(norm.filter(Boolean));
      if (got.filter((line) => have.has(line)).length / got.length < 0.9) continue;
      // 원문에 한 번만 나오는 줄을 기준점으로 삼습니다. ("─", "p. 1"처럼 여러 번 나오는 줄 때문에 옆 구역까지 끌려가지 않게)
      const seen = new Map();
      norm.forEach((line) => { if (line) seen.set(line, (seen.get(line) || 0) + 1); });
      const uniqueAt = new Map();
      norm.forEach((line, i) => { if (line && seen.get(line) === 1) uniqueAt.set(line, i); });
      const firstKey = got.find((line) => uniqueAt.has(line));
      const lastKey = [...got].reverse().find((line) => uniqueAt.has(line));
      if (firstKey === undefined || lastKey === undefined) continue;
      let first = uniqueAt.get(firstKey), last = uniqueAt.get(lastKey);
      if (last < first) continue;
      while (first > 0 && ((norm[first - 1] && gotSet.has(norm[first - 1])) || /^\s*#/.test(raw[first - 1]))) first -= 1; // 앞쪽 제목 줄 포함
      while (last < raw.length - 1 && norm[last + 1] && gotSet.has(norm[last + 1])) last += 1;
      const region = raw.slice(first, last + 1).join("\n").trim();
      const regionLines = norm.slice(first, last + 1).filter(Boolean).length;
      if (got.length < regionLines * 0.8) continue;                         // GPT가 요약·발췌한 경우는 제외
      if (region === gptText.trim()) return null;                          // 이미 똑같음
      if (kind !== "main" && P.inspect(kind, region).count < P.inspect(kind, gptText).count) continue;
      return { name: src.name, text: region };
    }
    return null;
  }

  async function intakeText(text, name, source) {
    const clean = P.trimFences(P.clean(text));
    if (clean.length > 200) { userSources.push({ name: name || source, text: clean }); if (userSources.length > 12) userSources.shift(); }
    const { sections, order, marked } = P.splitCombined(text);
    if (marked && order.length) return mergeSections(sections, order, source, true);
    const kind = kindFromName(name) || detectFormatted(clean);
    if (!kind) return [];
    return mergeSections({ [kind]: clean }, [kind], source, true);
  }

  async function intakeFiles(files) {
    const got = [];
    for (const file of files) {
      if (!file || file.size > 3 * 1024 * 1024) continue;
      if (!/\.txt$/i.test(file.name) && !/^text\//.test(file.type || "")) continue;
      try { got.push(...await intakeText(await file.text(), file.name, `파일 · ${file.name}`)); } catch (_) {}
    }
    announceIntake(got);
  }

  function announceIntake(kinds) {
    const skipped = [...skippedKinds].map((k) => LABEL[k]);
    skippedKinds.clear();
    if (!kinds.length) { if (skipped.length) toast(`${skipped.join(", ")}: 이번에 만들 항목으로 고르지 않아서 넣지 않았어요.`); return; }
    const names = [...new Set(kinds)].map((k) => LABEL[k]).join(", ");
    toast(`${names}: 이미 양식에 맞는 글이라 입력기에 원문 그대로 넣었어요.\nGPT에게는 보내지 않아도 돼요.`
      + (skipped.length ? `\n(${skipped.join(", ")}: 이번에 만들 항목으로 고르지 않아서 넣지 않았어요.)` : ""));
    render();
  }

  function installIntake() {
    document.addEventListener("change", (event) => {
      const input = event.target;
      if (input instanceof HTMLInputElement && input.type === "file" && input.files?.length) void intakeFiles([...input.files]);
    }, true);
    document.addEventListener("drop", (event) => {
      const files = event.dataTransfer?.files;
      if (files?.length) void intakeFiles([...files]);
    }, true);
    document.addEventListener("paste", (event) => {
      const data = event.clipboardData;
      if (data?.files?.length) { void intakeFiles([...data.files]); return; }
      const text = data?.getData("text/plain") || "";
      // 이미 양식대로 된 글은 바로 받고, 아니면 GPT가 정리하도록 두되 원문은 기억해 둡니다.
      if (text.length > 200) void intakeText(text, "", "붙여넣은 글").then(announceIntake);
    }, true);
  }

  // ------------------------------------------------------------ 답변 읽기
  // 코드블록은 머리글(언어 이름·복사 버튼)을 빼고 원문만 가져옵니다.
  function messageText(root) {
    const out = [];
    const walk = (node) => {
      if (node.nodeType === 3) { out.push(node.textContent); return; }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase();
      if (["button", "svg", "script", "style"].includes(tag)) return;
      if (node.classList?.contains("cm-content")) {
        out.push(`\n\`\`\`\n${[...node.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n")}\n\`\`\`\n`);
        return;
      }
      if (tag === "pre") {
        const code = node.querySelector("code");
        out.push(`\n\`\`\`\n${code ? code.textContent : node.innerText}\n\`\`\`\n`);
        return;
      }
      if (tag === "br") { out.push("\n"); return; }
      const block = /^(p|div|li|h[1-6]|ul|ol|blockquote|section|table|tr)$/.test(tag);
      if (block) out.push("\n");
      node.childNodes.forEach(walk);
      if (block) out.push("\n");
    };
    walk(root);
    return out.join("").replace(/\n{3,}/g, "\n\n").trim();
  }

  const hashText = (text) => {
    let h = 5381;
    for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return `${text.length}:${h >>> 0}`;
  };

  // 화면이 계속 바뀌어도 멈추지 않도록, 조용해지기를 기다리지 않고 2초마다 읽습니다.
  // 쓰는 중인 답을 읽어도 괜찮습니다. 다 쓴 뒤 다시 읽으면 최종본으로 바뀝니다.
  let scanning = false, scanQueued = false;
  const diag = { answers: 0, marked: 0, lastUnmarked: null, via: "" };
  const assignedKeys = new Set();
  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => { scanQueued = false; void scan(); }, 700);
  }

  // ---------------------------------------------------------- 서버에서 읽기(기본)
  // 화면은 긴 코드블록을 보이는 줄만 그리기도 하고 구조도 자주 바뀝니다.
  // 그래서 지금 열린 대화의 원문을 ChatGPT 서버에서 직접 읽습니다(읽기만 함, 로그인 정보는 저장하지 않음).
  const api = { token: "", tokenAt: 0, nextAt: 0, wait: 0, cache: null };
  const conversationId = () => (location.pathname.match(/\/c\/([A-Za-z0-9-]+)/) || [])[1] || "";

  async function getJson(path, token) {
    const response = await fetch(path, {
      credentials: "include", cache: "no-store",
      headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.json();
  }

  async function readFromServer(force = false) {
    const id = conversationId();
    if (!id) return null;
    if (!force && Date.now() < api.nextAt) return api.cache?.id === id ? api.cache : null;
    api.nextAt = Date.now() + 6000;                         // 최소 6초 간격
    try {
      if (!api.token || Date.now() - api.tokenAt > 240000) {
        const session = await getJson("/api/auth/session");
        api.token = session?.accessToken || ""; api.tokenAt = Date.now();
        if (!api.token) throw Object.assign(new Error("로그인 정보 없음"), { status: 401 });
      }
      const data = await getJson(`/backend-api/conversation/${encodeURIComponent(id)}`, api.token);
      const chain = [], seen = new Set();
      for (let node = data?.current_node; node && data.mapping?.[node] && !seen.has(node); node = data.mapping[node].parent) {
        seen.add(node); chain.push(data.mapping[node]);
      }
      chain.reverse();
      const answers = [];
      for (const item of chain) {
        const m = item.message;
        if (m?.author?.role !== "assistant" || m.content?.content_type !== "text") continue;
        if (m.recipient && m.recipient !== "all") continue;
        if (m.channel && m.channel !== "final") continue;
        const text = (m.content.parts || []).filter((part) => typeof part === "string").join("\n").trim();
        if (text) answers.push({ text, done: m.status === "finished_successfully" && m.end_turn !== false });
      }
      api.wait = 0;
      api.cache = { id, answers, via: "서버", at: Date.now() };
      return api.cache;
    } catch (error) {
      if (error.status === 401 || error.status === 403) api.token = "";
      api.wait = Math.min(120000, Math.max(12000, api.wait * 2));  // 실패·429 때는 점점 천천히
      api.nextAt = Date.now() + api.wait;
      api.lastError = error.status ? `서버 ${error.status}` : "서버 연결 실패";
      return null;
    }
  }

  async function collectAnswers(force = false) {
    const server = await readFromServer(force);
    if (server) return server;
    const texts = assistantRoots().map(messageText).filter((text) => text && !text.includes("[출력 규칙]"));
    return { answers: texts.map((text) => ({ text, done: !isGenerating() })), via: "화면", at: Date.now() };
  }

  async function scan(force = false) {
    if (scanning) return scheduleScan();
    scanning = true;
    try {
      let captured;
      try { captured = new Set(JSON.parse(sessionStorage.getItem(CAPTURED_KEY) || "[]")); } catch (_) { captured = new Set(); }
      const result = await collectAnswers(force);
      const answers = result.answers;
      diag.answers = answers.length; diag.marked = 0; diag.lastUnmarked = null; diag.via = result.via;
      let changed = false;
      // 대화 순서대로 읽어서, 같은 구역을 다시 받으면 가장 나중 답이 이깁니다(수정본 반영).
      for (const [index, answer] of answers.entries()) {
        const text = answer.text;
        const { sections, order, marked } = P.splitCombined(text);
        if (!marked || !order.length) {
          // 구분 줄만 있고 빈 답, 또는 짧은 사양 문구는 고를 대상이 아닙니다(자동 재요청 대상).
          if (index === answers.length - 1 && answer.done && !marked && text.length > 300 && !assignedKeys.has(hashText(text))) diag.lastUnmarked = text;
          continue;
        }
        diag.marked += 1;
        const key = hashText(text);
        if (captured.has(key)) continue;
        if (sections.keyword) sections.keyword = tidyKeyword(sections.keyword);
        if (sections.shortcut) sections.shortcut = tidyShortcut(sections.shortcut);
        const restored = [];
        for (const kind of order) {
          const src = restoreOriginal(kind, sections[kind]);
          if (src) { sections[kind] = src.text; restored.push(src.name); }
        }
        await mergeSections(sections, order, restored.length ? `원문 복원 · ${restored[0]}` : "GPT 자동");
        skippedKinds.clear();   // GPT가 고르지 않은 구역을 써 와도 조용히 버립니다
        if (restored.length) toast("GPT가 옮겨 적다 빠뜨린 줄이 있어서, 올려 주신 원문으로 되돌렸어요.");
        captured.add(key);
        changed = true;
      }
      if (changed) sessionStorage.setItem(CAPTURED_KEY, JSON.stringify([...captured].slice(-80)));
      await render();
      await maybeAutoContinue(result);
    } finally { scanning = false; }
  }

  // GPT가 답을 다 쓰면, 스토리 설정부터 순서대로 가장 앞의 문제를 콕 집어 요청합니다.
  // 빠진 구역은 "그 구역을 써 줘", 규칙을 어긴 구역은 수정 요청. 같은 구역은 자동으로 2번까지만.
  const AUTO_KEY = "cgc-crack-txt-auto";
  const TRIES_KEY = "cgc-crack-txt-tries";
  let lastAutoText = null, stableSince = 0, autoStopped = "";
  const tries = () => { try { return JSON.parse(sessionStorage.getItem(TRIES_KEY) || "{}"); } catch (_) { return {}; } };

  async function requestProblem(problem, manual) {
    const count = tries();
    if (!manual) count[problem.kind] = (count[problem.kind] || 0) + 1;
    sessionStorage.setItem(TRIES_KEY, JSON.stringify(count));
    if (problem.type === "invalid" || problem.type === "warn") {
      // 고칠 구역은 GPT 수정본을 받을 수 있게 파일 고정을 풉니다.
      const state = await readState();
      if (state[problem.kind]?.locked) { delete state[problem.kind].locked; await chrome.storage.local.set({ [STORE_KEY]: state }); }
    }
    await sendText(requestTextFor(problem));
    api.nextAt = 0;
  }

  async function maybeAutoContinue(result) {
    if (sessionStorage.getItem(AUTO_KEY) === "off" || isGenerating()) { stableSince = 0; return; }
    const last = result.answers[result.answers.length - 1];
    if (!last || !last.done || diag.lastUnmarked) return;   // 내용 있는데 구분 줄 없는 답이면 사람이 고르게 멈춤
    if (last.text !== lastAutoText) { lastAutoText = last.text; stableSince = Date.now(); return; }
    if (Date.now() - stableSince < 2500) return;           // 다 쓴 뒤 2.5초 동안 그대로일 때만
    const key = `${result.answers.length}:${hashText(last.text)}`;
    if (sessionStorage.getItem("cgc-crack-txt-auto-for") === key) return;
    const { next } = problemsOf(await readState());
    if (!next) { autoStopped = ""; return; }
    const count = tries();
    if ((count[next.kind] || 0) >= 2) {
      autoStopped = `GPT가 ${eul(LABEL[next.kind])} 두 번 요청해도 제대로 쓰지 않아서 자동 요청을 멈췄어요.\n버튼으로 한 번 더 요청하거나, [직접 넣기]로 원문을 붙여넣어 주세요.`;
      return render();
    }
    const el = findComposer();
    if (!el || hasDraft(el)) return;
    sessionStorage.setItem("cgc-crack-txt-auto-for", key);
    autoStopped = "";
    await requestProblem(next, false);
  }

  // ------------------------------------------------------------ 안내 카드
  let host = null, shadow = null, collapsed = false;
  function ensureCard() {
    if (host?.isConnected) return shadow;
    host = document.createElement("div");
    host.id = "cgc-crack-txt-card";
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>
      :host{all:initial}
      .card{position:fixed;top:64px;right:16px;z-index:2147483000;width:268px;box-sizing:border-box;padding:12px 13px;border-radius:14px;
        background:#fff;color:#171717;border:1px solid #ddd;box-shadow:0 10px 28px rgba(0,0,0,.16);font:13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
      @media (prefers-color-scheme:dark){.card{background:#232323;color:#eee;border-color:#3a3a3a}}
      .head{display:flex;align-items:center;gap:6px;font-weight:800;font-size:13px}
      .head span{flex:1}
      .x{border:0;background:none;color:inherit;opacity:.55;font-size:16px;cursor:pointer;padding:0 2px}
      .rows{margin:8px 0 6px}
      .row{display:flex;justify-content:space-between;font-size:12px;padding:2px 0}
      .ok{color:#168451;font-weight:700}.warn{color:#b8730a;font-weight:700}.bad{color:#c43c32;font-weight:700}.none{opacity:.45}
      .msg{font-size:12px;margin:6px 0 8px;white-space:pre-wrap}
      .btn{display:block;width:100%;margin-top:6px;border:0;border-radius:9px;padding:10px;font:800 13px system-ui;cursor:pointer;background:#171717;color:#fff}
      .btn.fix{background:#fff5f4;color:#b23b32;border:1px solid #b23b32}
      .sub{font-size:11px;opacity:.6;margin-top:6px}
      .links{display:flex;gap:10px;margin-top:8px;font-size:11px}
      .links a{color:inherit;opacity:.7;cursor:pointer;text-decoration:underline}
      .assign{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
      .assign button{border:1px solid #bbb;background:none;color:inherit;border-radius:7px;padding:5px 7px;font:700 11px system-ui;cursor:pointer}
      .lock{font-size:10px;opacity:.7}
      .manual{margin-top:8px}.manual select,.manual textarea{width:100%;box-sizing:border-box;margin-top:4px;font:12px system-ui;border:1px solid #bbb;border-radius:7px;padding:5px;background:transparent;color:inherit}
      .manual textarea{height:90px;resize:vertical}
      .mini{position:fixed;top:64px;right:16px;z-index:2147483000;border:0;border-radius:999px;padding:8px 12px;background:#171717;color:#fff;font:800 12px system-ui;cursor:pointer}
    </style><div id="root"></div>`;
    (document.body || document.documentElement).appendChild(host);
    shadow.addEventListener("click", (event) => {
      const action = event.target.closest("[data-act]")?.dataset.act;
      if (action === "close") { collapsed = true; render(); }
      if (action === "open") { collapsed = false; render(); }
      if (action === "request") void readState().then((st) => { const { next } = problemsOf(st); if (next) return requestProblem(next, true); });
      if (action === "fixwarn") void readState().then((st) => { const w = problemsOf(st).list.find((p) => p.type === "warn"); if (w) return requestProblem(w, true); });
      if (action === "manual") { manualOpen = !manualOpen; lastCardHtml = ""; void render(); }
      if (action === "manual-save") {
        const kind = shadow.getElementById("manual-kind").value;
        const text = shadow.getElementById("manual-text").value;
        if (text.trim()) void mergeSections({ [kind]: P.trimFences(P.clean(text)) }, [kind], "직접 넣음", true).then(() => { manualOpen = false; lastCardHtml = ""; return render(); });
      }
      if (action === "rescan") { sessionStorage.removeItem(CAPTURED_KEY); void scan(true); }
      if (action === "auto") { sessionStorage.setItem(AUTO_KEY, sessionStorage.getItem(AUTO_KEY) === "off" ? "on" : "off"); void render(); }
      const assign = event.target.closest("[data-assign]")?.dataset.assign;
      if (assign && diag.lastUnmarked) {
        assignedKeys.add(hashText(diag.lastUnmarked));
        void mergeSections({ [assign]: P.trimFences(diag.lastUnmarked) }, [assign], "GPT 답 · 직접 지정").then(() => { diag.lastUnmarked = null; lastCardHtml = ""; return render(); });
      }
    });
    return shadow;
  }

  let lastCardHtml = "", manualOpen = false;
  const ACTION_LABEL = { missing: "받기", short: "다시 요청", invalid: "수정 요청" };
  const hasBatchim = (word) => { const c = word.charCodeAt(word.length - 1) - 0xac00; return c >= 0 && c <= 11171 && c % 28 !== 0; };
  const ig = (word) => word + (hasBatchim(word) ? "이" : "가");
  const eul = (word) => word + (hasBatchim(word) ? "을" : "를");

  async function render() {
    const root = ensureCard().getElementById("root");
    if (collapsed) { const mini = '<button class="mini" data-act="open">크랙 입력기 ▾</button>'; if (lastCardHtml !== mini) { lastCardHtml = mini; root.innerHTML = mini; } return; }
    const state = await readState();
    const { list, validation, next } = problemsOf(state);
    const byKind = Object.fromEntries(list.map((p) => [p.kind, p]));
    const kinds = flow();
    const rows = kinds.map((kind) => {
      const item = state[kind];
      if (!item?.text) return `<div class="row"><span>${LABEL[kind]}</span><span class="none">아직</span></div>`;
      const problem = byKind[kind];
      const report = validation?.reports?.[kind];
      const count = kind === "main" ? `${item.text.trim().length.toLocaleString()}자` : `${report?.count ?? 0}/${report?.expected ?? "?"}`;
      const cls = !problem ? "ok" : problem.type === "warn" ? "warn" : "bad";
      const lock = item.locked ? ' <span class="lock">원문</span>' : "";
      return `<div class="row"><span>${LABEL[kind]}${lock}</span><span class="${cls}">${count}${cls === "ok" ? " ✓" : ""}</span></div>`;
    }).join("");
    const auto = sessionStorage.getItem(AUTO_KEY) !== "off";
    const anyData = flow().some((k) => state[k]?.text);
    let msg = "", buttons = "";
    if (!anyData && !diag.answers) {
      msg = "맨 아래 [내 자료]에 자료를 붙여넣고 엔터를 누르세요.\n이미 양식대로 만든 TXT가 있으면 이 창에 올리기만 해도 바로 들어가요.";
    } else if (next) {
      const what = next.type === "missing" ? `${ig(LABEL[next.kind])} 아직 없어요.`
        : next.type === "short" ? `${ig(LABEL[next.kind])} 거의 비어 있어요.`
        : `${LABEL[next.kind]}에 고칠 부분이 있어요.`;
      msg = autoStopped || (auto && !isGenerating() ? `${what} 자동으로 요청할게요.` : isGenerating() ? "GPT가 쓰는 중이에요…" : what);
      const cls = next.type === "invalid" || next.type === "short" ? "btn fix" : "btn";
      const verb = next.type === "missing" && tries()[next.kind] ? "다시 요청" : ACTION_LABEL[next.type];
      buttons = `<button class="${cls}" data-act="request">${LABEL[next.kind]} ${verb}</button>`;
    } else {
      const warn = list.find((p) => p.type === "warn");
      msg = `${flow().length === ALL_KINDS.length ? "4개 모두" : flow().map((k) => LABEL[k]).join(", ")} 받았어요!\n크랙 빌더 탭에서 입력기 버튼 → [있는 항목만 자동 입력]을 누르세요.` + (warn ? `\n(${LABEL[warn.kind]}은 개수가 모자라지만 그대로 입력할 수 있어요.)` : "");
      if (warn) buttons = `<button class="btn" data-act="fixwarn">${LABEL[warn.kind]} 개수 맞춰 달라고 요청</button>`;
    }
    let assign = "";
    if (diag.lastUnmarked && !isGenerating()) {
      const guess = P.guessKind(diag.lastUnmarked);
      assign = `<div class="msg">마지막 답에 구분 줄이 없어요. 어느 항목인지 골라 주세요.</div><div class="assign">${flow().map((k) =>
        `<button data-assign="${k}"${k === guess ? ' style="border-color:#168451"' : ""}>${LABEL[k]}</button>`).join("")}</div>`;
    }
    const manual = manualOpen ? `<div class="manual"><select id="manual-kind">${flow().map((k) => `<option value="${k}"${k === (next?.kind || flow()[0]) ? " selected" : ""}>${LABEL[k]}</option>`).join("")}</select>
      <textarea id="manual-text" placeholder="이 항목에 들어갈 글을 붙여넣으세요"></textarea><button class="btn" data-act="manual-save">이 항목에 넣기</button></div>` : "";
    const html = `<div class="card"><div class="head"><span>크랙 입력기</span><button class="x" data-act="close" title="접기">–</button></div>
      <div class="rows">${rows}</div><div class="msg">${msg}</div>${buttons}${assign}${manual}
      <div class="sub">GPT 답 ${diag.answers}개 확인${diag.via ? `(${diag.via})` : ""} · 양식 맞는 답 ${diag.marked}개${diag.via === "화면" && api.lastError && conversationId() ? ` · ${api.lastError}` : ""}</div>
      <div class="links"><a data-act="rescan">다시 읽기</a><a data-act="manual">직접 넣기</a><a data-act="auto">자동 요청: ${auto ? "켜짐" : "꺼짐"}</a></div></div>`;
    if (lastCardHtml !== html) {
      // 직접 넣기 칸에 쓰던 글은 새로 그려도 남겨 둡니다.
      const typed = shadow.getElementById("manual-text")?.value, picked = shadow.getElementById("manual-kind")?.value;
      lastCardHtml = html; root.innerHTML = html;
      if (typed && shadow.getElementById("manual-text")) shadow.getElementById("manual-text").value = typed;
      if (picked && shadow.getElementById("manual-kind")) shadow.getElementById("manual-kind").value = picked;
    }
  }

  function toast(message) {
    const el = document.createElement("div");
    el.textContent = message;
    Object.assign(el.style, {
      position: "fixed", left: "50%", bottom: "96px", transform: "translateX(-50%)", zIndex: 2147483001,
      background: "#171717", color: "#fff", padding: "11px 15px", borderRadius: "12px", maxWidth: "86vw",
      font: "700 13px/1.45 system-ui", whiteSpace: "pre-wrap", textAlign: "center", boxShadow: "0 8px 28px rgba(0,0,0,.3)",
    });
    (document.body || document.documentElement).appendChild(el);
    setTimeout(() => el.remove(), 5500);
  }

  // ------------------------------------------------------------ 시작
  async function handleFill(token) {
    let fill = null;
    try { fill = (await chrome.storage.local.get(FILL_KEY))[FILL_KEY]; } catch (_) {}
    if (!fill || fill.token !== token || Date.now() - Number(fill.at || 0) > 5 * 60 * 1000) return false;
    await chrome.storage.local.remove(FILL_KEY);          // 1회용
    sessionStorage.setItem(SESSION_FLAG, token);         // 이 창에서만 답변을 모읍니다
    sessionStorage.setItem(TARGETS_KEY, JSON.stringify(Array.isArray(fill.targets) && fill.targets.length ? fill.targets : ALL_KINDS));
    const el = await waitFor(() => { const c = findComposer(); return c && !isGenerating() ? c : null; }, 60000, 400);
    if (!el) { toast("GPT 입력창을 찾지 못했어요. 로그인 상태를 확인하고 입력기에서 다시 [GPT 열기]를 눌러 주세요."); return true; }
    if (hasDraft(el)) { toast("입력창에 쓰던 내용이 있어서 지침을 넣지 않았어요."); return true; }
    const ok = await insertText(el, globalThis.CRACK_BUILD_PROMPT(flow()));
    toast(ok
      ? "지침을 넣었어요.\n맨 아래에 캐릭터·세계관 자료를 붙여넣고 엔터를 누르세요."
      : "지침을 자동으로 넣지 못했어요. 입력기의 [프롬프트 복사]를 눌러 붙여넣어 주세요.");
    return true;
  }

  function startCollecting() {
    installIntake();
    render();
    new MutationObserver(() => scheduleScan()).observe(document.body, { childList: true, subtree: true, characterData: true });
    setInterval(() => { if (document.visibilityState !== "hidden") void scan(); }, 2000);
    chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes[STORE_KEY]) render(); });
    scheduleScan();
  }

  const onReady = () => (document.readyState === "loading"
    ? new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }))
    : Promise.resolve());

  onReady().then(async () => {
    if (fillToken) await handleFill(fillToken);
    if (sessionStorage.getItem(SESSION_FLAG)) startCollecting();
  });
})();
