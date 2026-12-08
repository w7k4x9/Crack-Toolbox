// 팝업의 [GPT 열기]·[프롬프트 복사]가 쓰는 지침입니다. "만들 항목"에서 고른 구역만 넣습니다.
// 본문 칸에는 글자 수를 적지 않습니다. 숫자를 주면 GPT가 원문을 요약·축약하기 때문입니다.
// 제한 검사는 입력기가 붙여넣은 뒤에 하고, 넘친 항목만 수정 요청으로 되돌립니다.
// 이름·설명처럼 GPT가 새로 짓는 짧은 칸만 실제 제한을 알려 줍니다(넘으면 입력 자체가 안 됨).
globalThis.CRACK_KINDS = ["main", "start", "keyword", "shortcut"];
globalThis.CRACK_KIND_LABEL = { main: "스토리 설정", start: "시작 설정", keyword: "키워드북", shortcut: "단축어", media: "미디어" };

const CRACK_SECTION_RULES = {
  main: `[main 구역: 스토리 설정]
- 제목이나 헤더 없이 본문만 써.
- 자료의 세계관·인물·진행 규칙 문장을 빠짐없이 그대로 옮겨.

`,
  start: `[start 구역: 시작 설정 정확히 3개]
- 각 세트는 프롤로그 헤더와 시작상황 헤더 한 쌍이야.
- 두 헤더의 이름은 똑같이 쓰고, 이름은 띄어쓰기 포함 12자 이내.
- 형식 예시:
*[비오는밤 프롤로그]
프롤로그 본문

**[비오는밤 시작상황]
시작상황 본문

*[다음이름 프롤로그]
…

`,
  keyword: `[keyword 구역: 키워드북 정확히 20개]
- 번호는 1부터 20까지. 번호 뒤에 점을 찍지 말고 한 칸 띄운 뒤 제목.
- 제목 다음 줄부터 정보 본문. 자료에 있는 설명이면 그대로 옮겨.
- 마지막 줄은 "키워드:" 뒤에 단어 1~5개를 한 칸씩 띄어서. 단어 하나하나는 띄어쓰기가 없어야 해(띄어 쓰면 두 단어로 쪼개져).
- 항목 사이에는 빈 줄 하나.
- 형식 예시:
1 제목
정보 본문
키워드: 단어 단어 단어

2 제목
정보 본문
키워드: 단어 단어

`,
  shortcut: `[shortcut 구역: 단축어 정확히 20개]
- 첫째 줄: 단축어 이름, 10자 이내. 앞에 /를 붙이지 마.
- 둘째 줄: 설명 한 줄, 30자 이내.
- 셋째 줄부터: 프롬프트 본문. 자료에 있는 내용이면 그대로 옮겨.
- 각 항목이 끝날 때마다 별표 6개 줄(******)을 넣어.
- 형식 예시:
이름
설명
프롬프트 본문
******
이름
설명
프롬프트 본문
******

`,
};
const CRACK_COUNT_TEXT = { start: "start 3쌍", keyword: "keyword 20개", shortcut: "shortcut 20개" };

globalThis.CRACK_BUILD_PROMPT = function buildPrompt(targets) {
  const kinds = globalThis.CRACK_KINDS.filter((k) => (targets || globalThis.CRACK_KINDS).includes(k));
  if (!kinds.length) kinds.push(...globalThis.CRACK_KINDS);
  const all = kinds.length === globalThis.CRACK_KINDS.length;
  const names = kinds.map((k) => `${k}(${globalThis.CRACK_KIND_LABEL[k]})`).join(", ");
  const others = globalThis.CRACK_KINDS.filter((k) => !kinds.includes(k));
  const counts = kinds.map((k) => CRACK_COUNT_TEXT[k]).filter(Boolean);
  return `너는 캐릭터 채팅 플랫폼 '크랙'의 스토리 설정을 정리하는 편집자야.
맨 아래 [내 자료]를 아래 형식에 맞게 옮겨 줘.
결과는 사람이 아니라 자동 입력기가 읽어.
${all ? "" : `
[이번에 만들 구역]
- ${names}${kinds.length > 1 ? " 이것만" : "만"} 만들어.
- ${others.map((k) => `${k}(${globalThis.CRACK_KIND_LABEL[k]})`).join(", ")}는 만들지 마. 자료에 관련 내용이 있어도 쓰지 마.
`}
[가장 중요한 원칙: 원문 보존]
- 내 자료에 있는 문장은 한 글자도 바꾸지 말고 그대로 옮겨.
- 요약, 축약, 말투 다듬기, 문장 순서 바꾸기, 내용 합치기를 하지 마. 분량을 줄이려고 하지 마.
- 자료가 이미 항목별(키워드북, 단축어, 프롤로그 등)로 나뉘어 있으면 그 나눔과 내용을 그대로 써.
- 자료가 이미 아래 형식대로 정리된 글이면, 처음부터 끝까지 한 줄도 빼지 말고 그대로 옮겨.
- 자료에 없는 칸만 새로 써. 새로 쓸 때도 자료에 없는 핵심 설정(인물의 정체, 관계의 결말, 숨겨진 과거 등)은 확정하지 말고, 기존 설정과 부딪히지 않게만 보완해.

[진행 방식]
- 한 번에 한 구역만 써. 길어서 중간에 잘리는 걸 막기 위해서야.
- 이번 답변에는 ${kinds[0]} 구역만 써.
${kinds.length > 1 ? `- 그다음부터는 내가 "${kinds[1]} 구역을 써 줘"처럼 구역을 콕 집어 요청할 거야. 요청한 구역만 써.
` : ""}- 구분 줄만 쓰고 내용을 비워 두지 마. 길어도 생략하거나 "위와 같음"으로 줄이지 말고 전부 써.

[출력 규칙]
1. 매 답변은 코드블록 하나뿐이야. 코드블록 밖에는 인사, 설명, 요약을 한 글자도 쓰지 마.
2. 코드블록 첫 줄은 그 구역의 구분 줄을 글자 그대로 써.
${kinds.map((k) => `===== ${k} =====`).join("\n")}
3. 자료에 원래 있던 줄은 기호까지 전부 그대로 옮겨. "# 0 최우선" 같은 제목 줄, "- " 글머리표, 들여쓰기, [ ], *, 괄호, 빈 줄을 지우거나 바꾸지 마. 네가 새로 쓰는 부분에만 **굵게** 같은 꾸밈을 넣지 마.
   단, 자료의 한 줄을 형식에 맞게 나눠 담을 때는 나눈 조각을 두 번 쓰지 마. 제목 줄로 옮긴 제목, "키워드:" 줄로 옮긴 검색어, 이름·설명 줄로 옮긴 것은 본문에서 빼. 예: 자료가 "· 제목 — 본문 (검색어: 가 나)"이면 제목 줄에 "제목", 본문에 "본문", 키워드 줄에 "키워드: 가 나"만 써.
4. 줄바꿈만은 되살려도 돼. 자료에서 대사 태그(예: — **이름**.), 대사("…"), 지문(*…*)이 한 줄에 붙어 있으면, 글자는 하나도 바꾸지 말고 태그·대사·지문을 각각 다른 줄로 나눠. 대사와 지문 사이에는 빈 줄 하나.
5. 아래 형식 예시의 내용은 따라 쓰지 말고, 형식만 따라.

${kinds.map((k) => CRACK_SECTION_RULES[k]).join("")}[마지막 점검]
${counts.length ? `- 출력 전에 개수(${counts.join(", ")})를 확인해.\n` : ""}- 내 자료의 문장이 바뀌거나 빠진 곳이 없는지 확인해.

[내 자료]
`;
};

// 예전 이름도 그대로 둡니다(4개 전부).
globalThis.CRACK_GPT_PROMPT = globalThis.CRACK_BUILD_PROMPT(globalThis.CRACK_KINDS);

// 입력기 검사 결과를 GPT에게 되돌려 보낼 수정 요청 문장으로 바꿉니다. (팝업과 GPT 페이지가 함께 사용)
globalThis.CRACK_BUILD_FIX = function buildFixRequest(result) {
  const byKind = new Map();
  for (const issue of result?.issues || []) {
    if (!byKind.has(issue.kind)) byKind.set(issue.kind, []);
    byKind.get(issue.kind).push(issue.text);
  }
  if (!byKind.size) return "";
  const kinds = [...byKind.keys()];
  const lines = ["자동 입력기 검사에서 아래 문제가 나왔어.", ""];
  for (const kind of kinds) {
    lines.push(`[${kind}]`);
    const list = byKind.get(kind);
    list.slice(0, 12).forEach((text) => lines.push(`- ${text}`));
    if (list.length > 12) lines.push(`- 그 밖에 ${list.length - 12}건 더`);
    lines.push("");
  }
  const overLimit = (result.issues || []).some((issue) => /넘습니다/.test(issue.text));
  lines.push(`위 문제를 고쳐서 ${kinds.join(", ")} 구역만 처음 규칙 그대로 다시 써 줘.`);
  lines.push("- 구역마다 코드블록 하나, 첫 줄은 구분 줄(예: ===== keyword =====) 그대로.");
  lines.push("- 문제가 없는 항목은 이전 답변과 한 글자도 다르지 않게 그대로 다시 써. 빠뜨리지도 마.");
  if (overLimit) {
    lines.push("- 글자 수가 넘친 항목만 손봐. 내 자료에서 온 문장은 건드리지 말고, 네가 새로 덧붙인 표현부터 빼서 제한 안으로 맞춰.");
    lines.push("- 내 자료 원문만으로도 제한을 넘는다면 고치지 말고 그대로 둬.");
  }
  lines.push("- 코드블록 밖에는 아무것도 쓰지 마.");
  return lines.join("\n");
};
