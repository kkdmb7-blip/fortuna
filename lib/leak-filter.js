// 안쪽 자료 이름이 손님 답에 새는 것 막기 (2026-12-27)
//
// 실제 답 끝에 "참고: 일주 기질, 용신(금), 현재 대운(신미), 월건(경자), 격국(식신격) 데이터"
// 처럼 AI 에게만 주는 자료 칸 이름이 그대로 나갔다. 프롬프트에서도 막지만, AI 가 어겨도
// 손님에게는 안 보이게 서버에서 보내기 직전에 그 줄을 지운다.
//
// 지우는 것:
//  1) "참고:" "근거:" "출처:" 로 시작하고 안쪽 자료 이름(데이터·용신·격국·대운 등)이 든 줄
//  2) 본문에 박힌 자료 칸 이름 [일주 기질] [오행 보충] [현재 대운] 같은 대괄호 표시
// [CTX] [PICK] [CARD] 는 앱이 읽는 표시라 건드리지 않는다.

const SOURCE_HEAD_RE = /^\s*[-*>•]*\s*(\*\*)?\s*(참고|근거|출처|분석 근거|근거 출처|데이터 출처|참고 데이터|참고 자료)\s*(\*\*)?\s*[:：]/;
const INTERNAL_WORD_RE = /(데이터|시스템|용신|희신|기신|격국|십신|대운|세운|월건|일진|일주|오행|공망|특수격|사주 구조|납음|지장간|상극|상생|충돌|정재|편재|정관|편관|식신|상관|정인|편인|비견|겁재|다샤|낙샤트라|라그나|하우스|자평진전|연해자평|적천수|궁통보감)/;
// 명리 공부 모드(손님이 용어로 묻는 경우)에서는 고전·용어 근거는 살리고, 안쪽 자료라는 티가 나는 줄만 지운다
const SYSTEM_WORD_RE = /(데이터|시스템|서버|계산값|프롬프트)/;
const SECTION_LABEL_RE = /\[(일주 기질|오행 보충|현재 대운|격국|특수격|사주 구조|공망 주의|⚠️ ?없는 오행|없는 오행|정확 간지 데이터|오늘\/이달\/올해|재물운\/직업운 등|참고지식 ?\d*|데이터 섹션별 활용 방법|대화 규칙|대화 맥락 규칙)\]\s*/g;

export function stripInternalLeak(reply, opts = {}) {
  const wordRe = opts.student ? SYSTEM_WORD_RE : INTERNAL_WORD_RE;
  if (typeof reply !== 'string' || !reply) return reply;
  const lines = reply.split('\n');
  const out = [];
  let inCtx = false;
  let removed = 0;
  for (const line of lines) {
    if (/\[CTX\]/.test(line)) inCtx = true;
    if (inCtx || /\[(PICK|CARD)\]/.test(line)) {
      out.push(line);
      if (/\[\/CTX\]/.test(line)) inCtx = false;
      continue;
    }
    if (SOURCE_HEAD_RE.test(line) && wordRe.test(line)) { removed++; continue; }
    const cleaned = line.replace(SECTION_LABEL_RE, '');
    if (cleaned !== line) removed++;
    out.push(cleaned);
  }
  if (!removed) return reply;
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + (/\n$/.test(reply) ? '\n' : '');
}
