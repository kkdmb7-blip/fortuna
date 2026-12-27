// 손님이 끝났다고 한 일을 다시 진행 중인 것처럼 말하는 것 막기 (2026-12-27)
//
// 실제 대화: 손님이 "공저책은 끝났어"(5월), "공저도 끝났고"(12월), "저번에도 끝났다고 했는데"
// 세 번 말했는데도 AI 가 "이유식 매장·공저 책·타로모임까지 진행 중이시죠"를 되풀이했다.
// 앞선 답과 저장된 기억에 '진행 중'이 남아 있어 AI 가 그쪽을 따랐다.
//
// 그래서 이번 요청의 손님 말에서 "끝났어 / 그만뒀어 / 이제 안 해" 같은 문장을 뽑아
// "손님이 끝났다고 한 일"로 AI 에게 같이 넘긴다. 계산만 하고 AI 를 따로 부르지 않는다.

const DONE_RE = /(끝났|끝냈|끝난 일|마쳤|마무리(됐|했|되었|하였|지었)|그만(뒀|두었|둬서|뒀고)|관뒀|접었|하고 있지 않|안 하고 있|해결(됐|했|되었)|헤어졌|퇴사했|다 팔았|정리(했|됐)어|이제 상관없)/;
// "아직 안 끝났어", "끝나면", "끝내고 싶어" 는 끝난 게 아니다
const NOT_DONE_RE = /(안 끝|못 끝|덜 끝|아직|끝나면|끝날|끝내야|끝내고 싶|끝낼|그만둘|그만두고 싶|그만둬야|접을까|헤어질|퇴사할|퇴사하고 싶)/;

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter(b => b && b.type === 'text').map(b => b.text || '').join('\n');
  return '';
}

/**
 * @param {Array<{role:string, content:any}>} messages 이번 요청에 온 대화
 * @returns {string} 시스템 프롬프트 뒤에 붙일 글. 끝났다고 한 말이 없으면 ''
 */
export function buildDoneFacts(messages) {
  const users = (Array.isArray(messages) ? messages : [])
    .filter(m => m && m.role === 'user')
    .map(m => textOf(m.content))
    .filter(Boolean)
    .slice(-30);
  const facts = [], seen = new Set();
  for (const u of users) {
    const parts = u.replace(/\[[^\]]{0,40}\]/g, ' ').split(/\n+|(?<=[.!?])\s+/);
    for (let s of parts) {
      s = s.replace(/\s+/g, ' ').trim();
      if (s.length < 4 || /[?？]\s*$/.test(s)) continue;
      if (!DONE_RE.test(s) || NOT_DONE_RE.test(s)) continue;
      if (s.length > 120) s = s.slice(0, 118) + '…';
      const k = s.replace(/[^가-힣A-Za-z0-9]/g, '');
      if (seen.has(k)) continue;
      seen.add(k);
      facts.push(s);
    }
  }
  if (!facts.length) return '';
  return '\n\n[손님이 끝났다·그만뒀다고 한 일 — 진행 중인 것처럼 말하지 말 것]\n'
    + facts.slice(-6).map(f => '- 손님 말: "' + f + '"').join('\n') + '\n'
    + '규칙: 위 일은 이미 끝났다. 앞선 답이나 기억 자료에 진행 중으로 적혀 있어도 손님 말이 맞다. '
    + '그 일을 지금 하는 일·바쁜 이유·조언 거리로 다시 꺼내지 말 것.';
}
