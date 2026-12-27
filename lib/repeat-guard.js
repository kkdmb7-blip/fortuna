// 같은 조언 되풀이 막기 (2026-12-27)
//
// 실제 대화를 읽어 보니 답마다 "붉은 계열 소품을 두세요", "큰 지출은 하룻밤 두고",
// "완벽하게 하려는 마음을 내려놓고" 같은 조언이 말만 바뀌어 계속 나왔다. 프롬프트의
// "직전 답변과 같은 문장 반복 금지"는 바로 앞 답만 막아서, 두세 번째 앞 답은 다시 나왔다.
//
// 그래서 이 요청에 담긴 앞선 포르투나 답들에서 조언 문장·생활 팁·굵게 쓴 표현을 뽑아
// "이미 한 말"로 AI 에게 같이 넘긴다. 계산만 하고 AI 를 따로 부르지 않는다(돈 안 듦).

const ADVICE_RE = /(보세요|두세요|하세요|마세요|드세요|챙기세요|적어|정해 ?보|미뤄|미루|줄이|권합니다|권해요|권장|추천|좋습니다|좋아요|도움이 됩니다|도움이 돼요|편해집니다|충분해요|충분합니다|해 보시|시작해)/;
// "이렇게 해 보시면 좋아요" 같은 머리말은 조언이 아니다
const HEADER_RE = /^(지금 |그래서 |행동으로는 |행동은 |실행은 )?(이렇게|다음처럼|아래처럼|세 가지|두 가지|한 가지|한 줄)[^.]{0,20}(좋아요|좋습니다|보세요|해요|이에요|입니다)[.!]?$/;
const TIP_RE = /(소품|계열 옷|색 옷|붉은|흰색|검은색|초록색|노란색|파란색|은색|금색|따뜻한 차|따뜻한 물|따뜻한 음식|따뜻한 음료|방위|쪽 방향|색상)/;

function plain(t) {
  return String(t || '')
    .replace(/\[CTX\][\s\S]*?(\[\/CTX\]|$)/g, '')
    .replace(/\[PICK\][\s\S]*$/g, '')
    .replace(/\[CARD\][^\n]*/g, '')
    .trim();
}

function sentences(t) {
  return plain(t)
    .replace(/\*\*/g, '')
    .split(/\n+|(?<=[.!?])\s+|(?<=(?:요|다|죠))\s+(?=[가-힣A-Za-z0-9"'“(])/)
    .map(s => s.replace(/^[\s\-•·✓✗0-9.)]+/, '').trim())
    .filter(s => s.length >= 8 && !/[?？]\s*$/.test(s));
}

function key(s) { return s.replace(/[^가-힣A-Za-z0-9]/g, '').slice(0, 14); }

/**
 * @param {Array<{role:string, content:any}>} messages 이번 요청에 온 대화(마지막은 손님 질문)
 * @returns {string} 시스템 프롬프트 뒤에 붙일 글. 앞선 답이 없으면 ''
 */
export function buildRepeatGuard(messages) {
  const answers = (Array.isArray(messages) ? messages : [])
    .filter(m => m && m.role === 'assistant' && typeof m.content === 'string')
    .map(m => m.content)
    .filter(t => plain(t).length > 40 && !/^앞에서 나눈 이야기를 기억하고/.test(t))
    .slice(-6);
  if (!answers.length) return '';

  const advice = [], seen = new Set();
  let tipUsed = false;
  for (const a of answers) {
    const ss = sentences(a);
    if (ss.some(s => TIP_RE.test(s))) tipUsed = true;
    // 조언은 답 끝쪽에 몰려 있다 — 뒤에서부터 조언 문장 2개
    const picked = ss.filter(s => ADVICE_RE.test(s) && !HEADER_RE.test(s)).slice(-2);
    for (const s of picked) {
      const k = key(s);
      if (seen.has(k)) continue;
      seen.add(k);
      advice.push(s.length > 90 ? s.slice(0, 88) + '…' : s);
    }
  }

  const phrases = [], pseen = new Set();
  for (const a of answers) {
    for (const m of plain(a).matchAll(/\*\*([^*\n]{4,30})\*\*/g)) {
      const p = m[1].trim();
      // 날짜·시각·한자·끊긴 문장·한 단어는 "표현"이 아니다(되풀이 금지 대상이 아님)
      if (/[0-9()（）.]/.test(p) || /[\u4e00-\u9fff]/.test(p) || !/\s/.test(p)) continue;
      const k = key(p);
      if (!k || pseen.has(k)) continue;
      pseen.add(k);
      phrases.push(p);
    }
  }

  // 첫마디(공감·인사)도 답마다 같았다: "여러 프로젝트를 동시에 밀고 나가다 보니…" (12-27 실제 대화)
  const openers = [], oseen = new Set();
  for (const a of answers.slice(-4)) {
    const first = sentences(a).find(s => !/^(결론부터|오늘 운세|운세 상담)/.test(s) && s.length >= 12);
    if (!first) continue;
    const k = key(first);
    if (oseen.has(k)) continue;
    oseen.add(k);
    openers.push(first.length > 60 ? first.slice(0, 58) + '…' : first);
  }

  const lines = advice.slice(-8);
  if (!lines.length && !tipUsed && !phrases.length && !openers.length) return '';

  let out = '\n\n[이 대화에서 이미 한 말 — 되풀이 금지]\n';
  if (lines.length) out += '앞선 답에서 이미 한 조언:\n' + lines.map(l => '- ' + l).join('\n') + '\n';
  if (tipUsed) out += '- 색·소품·음식·방위 같은 생활 팁은 이미 말했다. 이번 답에는 넣지 말 것.\n';
  if (phrases.length) out += '이미 쓴 표현: ' + phrases.slice(-8).join(' / ') + '\n';
  if (openers.length) out += '앞 답들의 첫마디(같은 공감·인사로 시작하지 말 것):\n' + openers.map(o => '- ' + o).join('\n') + '\n';
  out += '규칙: 위와 같은 뜻의 조언·행동 제안·비유·성격 묘사를 말만 바꿔 다시 하지 말 것. '
    + '이번 질문에 맞는 새로운 행동 하나를 줄 것. 꼭 이어가야 하면 "앞서 말씀드린 대로" 한마디로만 짚을 것.';
  return out;
}
