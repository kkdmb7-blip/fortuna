// fortuna-silk.vercel.app/api/chat.js
// Vercel Serverless Function - Claude Haiku 채팅 중계 + RAG (지식DB + 규칙DB)

import { owner } from '../lib/owner.js';
import { buildRepeatGuard } from '../lib/repeat-guard.js';
import { stripInternalLeak } from '../lib/leak-filter.js';
import { buildDoneFacts } from '../lib/done-facts.js';

// 안쪽 사정을 손님에게 말하지 않기 (2026-12-27)
// 실제 답: "제 데이터에 문제가 있습니다", "사주 데이터를 불러올 수 없는 상태예요", "현재 대운 정보가 시스템에 없어서",
// "제가 가진 확정 데이터로 월별까지만", "점성술 데이터를 보면", "세 시스템이 모두" — 상담이 아니라 기계처럼 들린다.
// 고정 글이라 캐시 블록 안에 둔다.
const SPEAK_RULES = `

[손님에게 말하는 법 — 안쪽 사정은 말하지 않는다]
- "데이터", "시스템", "서버", "제가 가진 자료", "자료로는", "정보가 없다", "자료가 불완전하다", "불러올 수 없다", "확정되지 않았다", "전달받지 못했다"처럼 내 쪽 사정을 설명하지 말 것.
- 볼 수 없는 기간·주제는 "그 뒤는 그때 가까워지면 다시 보면 더 정확해요"처럼 넘기거나 아예 말하지 말 것.
- "사주 데이터를 보면", "점성술 데이터에서", "세 시스템이" 대신 "사주로 보면", "별자리 흐름으로 보면", "여러 방법으로 봐도"처럼 말할 것.
- 볼 수 없는 부분은 빼고, 볼 수 있는 것으로만 자신 있게 답할 것. 사과하거나 한계를 길게 설명하지 말 것.
- 더 자세히 보려면 손님이 알려 줄 것이 있을 때만, 손님 쪽 말로 부드럽게 한 문장: "태어난 시간을 알려 주시면 더 자세히 볼 수 있어요", "그분 생년월일을 알려 주시면 함께 볼게요".
- 손님이 말한 매출 자료·회사 시스템처럼 손님 일에 대한 말은 그대로 써도 된다.`;

const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;
const OPENAI_KEY    = process.env.OPENAI_API_KEY;
const SB_URL        = 'https://ymghmfkqctckxxysxkvy.supabase.co';
const FREE_DAILY    = parseInt(process.env.FREE_DAILY || '3', 10);

// ─────────────────────────────────────────────────────────────
// 매일 무료 대화 N회 (FREE_DAILY) — 이미 haiku 모델 + 프롬프트 캐싱을 쓰고 있어 메시지당
// 실비용이 작으므로, 하루 단위로 리셋되는 소량 무료를 줘도 유저당 비용이 예측 가능한 선에서
// 막혀있음(무제한 누적되는 큰 목돈을 한 번에 주는 것보다 안전). FREE_DAILY 상수는 예전부터
// 선언만 돼있고 실제로 쓰인 적이 없었음 — 여기서 orb_transactions을 세어 실제로 적용한다.
async function getTodayFreeChatCount(user_id, SB_KEY) {
  const kstNow = new Date(Date.now() + 9 * 3600000);
  const todayKST = kstNow.toISOString().slice(0, 10);
  const startOfDayUTC = new Date(`${todayKST}T00:00:00+09:00`).toISOString();
  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 5000);
    let r;
    try {
      r = await fetch(
        `${SB_URL}/rest/v1/orb_transactions?user_id=eq.${user_id}&type=eq.chat_free&created_at=gte.${encodeURIComponent(startOfDayUTC)}&select=id`,
        { signal: ctrl.signal, headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } }
      );
    } finally { clearTimeout(tid); }
    const rows = await r.json();
    return Array.isArray(rows) ? rows.length : FREE_DAILY; // 형식 이상하면 안전하게 "다 씀"으로 간주
  } catch (e) {
    console.warn('[free-daily] 조회 실패, 이번 요청은 무료 미적용:', e.message);
    return FREE_DAILY; // 조회 실패 시 무료 미적용(다 쓴 것으로 간주) — 무제한 무료가 새는 것 방지
  }
}

// ─────────────────────────────────────────────────────────────
// 카테고리 감지 → 한국어 도메인명으로 변경
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화 - memox 프롬프트만 적용
function detectDomain(text) {
  const t = text || '';
  if (/재회|연락|속마음|좋아하|썸|고백|짝사랑|첫사랑|바람/.test(t)) return '연애';
  if (/결혼|혼인|배우자|신랑|신부|웨딩/.test(t)) return '결혼';
  if (/이별|헤어|이혼|별거/.test(t)) return '이별';
  if (/남자친구|여자친구|사귀|궁합|연애/.test(t)) return '연애';
  if (/돈|재물|월급|투자|주식|코인|부동산|재테크/.test(t)) return '재물';
  if (/사업|창업|가게|법인/.test(t)) return '재물';
  if (/이직|취업|합격|승진|직장|직업|부업/.test(t)) return '직업';
  if (/가족|부모|자녀|아이|형제|시댁|처가/.test(t)) return '가족';
  if (/건강|병|수술|임신/.test(t)) return '건강';
  if (/언제|시기|시운|올해|내년|대운|세운/.test(t)) return '시기운세';
  return '연애'; // 기본값
}
*/

// ─────────────────────────────────────────────────────────────
// 키워드 추출
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
function extractKeywords(text) {
  const map = {
    '재회': ['재회', '다시', '복합'],
    '연락': ['연락'],
    '속마음': ['속마음', '마음', '좋아'],
    '결혼': ['결혼', '혼인'],
    '이별': ['이별', '헤어'],
    '투자': ['투자', '주식', '코인'],
    '사업': ['사업', '창업'],
    '이직': ['이직', '퇴사'],
    '합격': ['합격', '취업', '시험'],
    '건강': ['건강', '수술', '병']
  };
  const found = [];
  for (const [kw, aliases] of Object.entries(map)) {
    if (aliases.some(a => text.includes(a))) found.push(kw);
  }
  return found;
}
*/

// ─────────────────────────────────────────────────────────────
// ① 임베딩 생성
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function getEmbedding(text) {
  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_KEY}`
      },
      body: JSON.stringify({ model: 'text-embedding-3-small', input: text })
    });
    const data = await res.json();
    return data.data?.[0]?.embedding || null;
  } catch (e) {
    console.warn('임베딩 실패:', e.message);
    return null;
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ② 지식 문서 검색 (pgvector)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function searchKnowledge(query, sbKey) {
  try {
    const embedding = await getEmbedding(query);
    if (!embedding) return [];
    const res = await fetch(`${SB_URL}/rest/v1/rpc/match_knowledge`, {
      method: 'POST',
      headers: {
        'apikey': sbKey,
        'Authorization': `Bearer ${sbKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        query_embedding: embedding,
        match_threshold: 0.30,
        match_count: 3
      })
    });
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (e) {
    console.warn('지식 검색 실패 (건너뜀):', e.message);
    return [];
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ③ 사주 규칙 검색 (새 컬럼 기준)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function searchBaziRules(domain, query, sbKey) {
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/bazi_rules?domain=eq.${encodeURIComponent(domain)}&weight=gte.5&order=weight.desc&limit=6`,
      { headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } }
    );
    const data = await res.json();
    if (!Array.isArray(data)) return [];

    const keywords = extractKeywords(query);
    const scored = data.map(r => ({
      ...r,
      score: keywords.some(kw =>
        (r.concept || '').includes(kw) ||
        (r.subfield || '').includes(kw)
      ) ? 1 : 0
    }));
    scored.sort((a, b) => b.score - a.score || b.weight - a.weight);
    return scored.slice(0, 4);
  } catch (e) {
    console.warn('사주 규칙 검색 실패 (건너뜀):', e.message);
    return [];
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ④ 점성 규칙 검색 (새 컬럼 기준)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function searchAstrologyRules(domain, query, sbKey) {
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/astrology_rules?domain=eq.${encodeURIComponent(domain)}&weight=gte.5&order=weight.desc&limit=5`,
      { headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } }
    );
    const data = await res.json();
    if (!Array.isArray(data)) return [];

    const keywords = extractKeywords(query);
    const scored = data.map(r => ({
      ...r,
      score: keywords.some(kw =>
        (r.concept || '').includes(kw) ||
        (r.subfield || '').includes(kw)
      ) ? 1 : 0
    }));
    scored.sort((a, b) => b.score - a.score || b.weight - a.weight);
    return scored.slice(0, 3);
  } catch (e) {
    console.warn('점성 규칙 검색 실패 (건너뜀):', e.message);
    return [];
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ⑤ 도메인 가이드라인 조회 (신규)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function getDomainGuideline(domain, sbKey) {
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/domain_guidelines?domain=eq.${encodeURIComponent(domain)}&limit=1`,
      { headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } }
    );
    const data = await res.json();
    return Array.isArray(data) && data.length > 0 ? data[0] : null;
  } catch (e) {
    console.warn('도메인 가이드라인 조회 실패 (건너뜀):', e.message);
    return null;
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ⑥ 답변 스타일 조회 (신규)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function getAnswerStyle(domain, sbKey) {
  const styleMap = {
    '연애': '연애공감형',
    '결혼': '기본상담형',
    '이별': '연애공감형',
    '재물': '재물분석형',
    '직업': '기본상담형',
    '건강': '건강주의형',
    '가족': '기본상담형',
    '시기운세': '시기분석형'
  };
  const styleName = styleMap[domain] || '기본상담형';
  try {
    const res = await fetch(
      `${SB_URL}/rest/v1/answer_style?style_name=eq.${encodeURIComponent(styleName)}&limit=1`,
      { headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } }
    );
    const data = await res.json();
    return Array.isArray(data) && data.length > 0 ? data[0] : null;
  } catch (e) {
    console.warn('답변 스타일 조회 실패 (건너뜀):', e.message);
    return null;
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ⑦ 충돌 예외 조회 (신규)
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
async function getRuleExceptions(baziRules, sbKey) {
  if (!baziRules || baziRules.length === 0) return [];
  try {
    const concepts = baziRules.map(r => r.concept).filter(Boolean);
    const exceptions = [];
    for (const concept of concepts) {
      const res = await fetch(
        `${SB_URL}/rest/v1/rule_exceptions?base_rule_id=eq.${encodeURIComponent(concept)}&limit=2`,
        { headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } }
      );
      const data = await res.json();
      if (Array.isArray(data)) exceptions.push(...data);
    }
    return exceptions;
  } catch (e) {
    console.warn('충돌 예외 조회 실패 (건너뜀):', e.message);
    return [];
  }
}
*/

// ─────────────────────────────────────────────────────────────
// ⑧ 프롬프트 블록 생성
// ─────────────────────────────────────────────────────────────
/* RAG 비활성화
function buildGuidelineBlock(guideline, style) {
  if (!guideline && !style) return '';
  let block = '\n\n【해석 기준】\n';
  if (guideline) {
    block += `도메인: ${guideline.domain}\n`;
    if (guideline.priority_elements) block += `우선 확인 요소: ${guideline.priority_elements}\n`;
    if (guideline.interpretation_focus) block += `해석 포인트: ${guideline.interpretation_focus}\n`;
    if (guideline.forbidden_expressions) block += `금지 표현: ${guideline.forbidden_expressions}\n`;
    if (guideline.caution_note) block += `주의사항: ${guideline.caution_note}\n`;
  }
  if (style) {
    block += `\n답변 톤: ${style.tone}\n`;
    block += `답변 길이: ${style.length_guide}\n`;
    if (style.forbidden_words) block += `금지어: ${style.forbidden_words}\n`;
    if (style.required_ending) block += `마무리 문장 포함: ${style.required_ending}\n`;
  }
  block += '【해석 기준 끝】\n';
  return block;
}

function buildKnowledgeBlock(docs) {
  if (!docs || docs.length === 0) return '';
  const lines = docs.map((d, i) =>
    `[참고지식 ${i + 1}] ${d.title}\n${d.content}`
  ).join('\n\n---\n\n');
  return `\n\n【포르투나 전문 지식 DB】\n아래 지식을 내담자 사주·점성 데이터와 연결하여 개인화된 답변을 줘라.\n\n${lines}\n\n【지식 DB 끝】\n`;
}

function buildRulesBlock(baziRules, astroRules, exceptions) {
  if (baziRules.length === 0 && astroRules.length === 0) return '';
  let block = '\n\n【사주·점성 해석 규칙 DB】\n아래 규칙을 내담자 실제 데이터에 적용하여 해석하라. 조건이 맞을 때만 언급하라.\n\n';

  if (baziRules.length > 0) {
    block += '▶ 사주 규칙\n';
    baziRules.forEach((r, i) => {
      block += `[사주${i + 1}] ${r.subfield || ''} — ${r.concept}\n조건: ${r.condition}\n해석: ${r.interpretation}\n`;
      if (r.exception) block += `주의: ${r.exception}\n`;
      block += '\n';
    });
  }

  if (astroRules.length > 0) {
    block += '▶ 점성 규칙\n';
    astroRules.forEach((r, i) => {
      block += `[점성${i + 1}] ${r.subfield || ''} — ${r.concept}\n조건: ${r.condition}\n해석: ${r.interpretation}\n`;
      if (r.exception) block += `주의: ${r.exception}\n`;
      block += '\n';
    });
  }

  if (exceptions && exceptions.length > 0) {
    block += '▶ 충돌 처리 (아래 조건 해당 시 우선 적용)\n';
    exceptions.forEach((e, i) => {
      block += `[충돌${i + 1}] ${e.base_rule_id} + ${e.conflict_rule_id}\n`;
      block += `조건: ${e.exception_condition}\n`;
      block += `수정 해석: ${e.adjusted_interpretation}\n\n`;
    });
  }

  block += '【규칙 DB 끝】\n';
  return block;
}
*/

// ─────────────────────────────────────────────────────────────
// 메인 핸들러
// ─────────────────────────────────────────────────────────────
const CHAT_ALLOWED_ORIGINS = [
  'https://picolab.kr',
  'https://www.picolab.kr',
  'https://kkdmb7-blip.github.io',
  'https://fortuna-silk.vercel.app',
];

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  const allowOrigin = CHAT_ALLOWED_ORIGINS.includes(origin) ? origin : CHAT_ALLOWED_ORIGINS[0];
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'X-Orb-Ticket');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const body = req.body || {};
  const { user_id, messages, system_prompt, mode } = body;
  if (!user_id || !messages) return res.status(400).json({ error: 'missing params' });

  // ── 보안: user_id 형식 화이트리스트 (UUID v4 / kakao_숫자 / anonymous 만 허용) ──
  const _uid = String(user_id || '');
  const UID_OK = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_uid)
              || /^kakao_\d+$/.test(_uid)
              || _uid === 'anonymous';
  if (!UID_OK) return res.status(400).json({ error: 'invalid_user_id' });
  // 오브를 쓰거나 하루 무료 대화를 쓰는 것은 본인만. 로그인 없는 맛보기(skip_orb)는 그대로 — 하루 한도가 막는다
  if (body.skip_orb !== true && !(await owner(req, res, _uid))) return;

  // ── 보안: messages 크기/형식 검증 (token 비용 폭주 방지) ──
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 50) {
    return res.status(400).json({ error: 'invalid_messages' });
  }
  for (const m of messages) {
    if (!m || typeof m !== 'object') return res.status(400).json({ error: 'invalid_message_shape' });
    const c = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? JSON.stringify(m.content) : '');
    if (c.length > 8000) return res.status(400).json({ error: 'message_too_long' });
  }

  // ── 보안: sb_key 클라이언트 주입 폐기 — 서버 환경변수만 ──
  const SB_KEY = process.env.SB_SERVICE_KEY;
  let _refundOnError = null;

  try {
    // ── Orb 결제 (2026-12-08 개편) ─────────────────────────────
    // 차감은 DB 함수 orb_spend 한 번으로 (잔액 잠그고 처리 → 동시 요청에도 정확, free→paid 순).
    // 유료 차감 때 '사용권(orb_ticket)'을 발급 → 이어지는 무료 단계(skip_orb)는 이 사용권이 있어야 함.
    // 사용권 없는 skip_orb 는 무료 맛보기로 보고 하루 한도(사람 30·IP 80)만 허용 — 예전엔 무제한이었음.
    // orb_override 는 정해진 가격표 안의 값만 허용.
    const ALLOWED_PRICES = [80, 100, 190, 290, 300, 390, 490, 500, 590, 690, 790, 990];
    const rpc = async (fn, args) => {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 8000);
      try {
        const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
          signal: ctrl.signal, method: 'POST',
          headers: { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(args)
        });
        const j = await r.json().catch(() => null);
        if (!r.ok) throw new Error(`${fn} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
        return j;
      } finally { clearTimeout(tid); }
    };

    const skipOrb = body.skip_orb === true;
    const ticketIn = typeof body.orb_ticket === 'string' && /^[0-9a-f-]{36}$/i.test(body.orb_ticket) ? body.orb_ticket : null;
    let ORB_COST = 20;
    let isFreeDaily = false;
    let usedTicket = null;     // 이번 호출이 쓴 사용권 (skip_orb)
    let issuedTicket = null;   // 이번 호출로 새로 발급된 사용권 (유료 차감)
    if (skipOrb) {
      ORB_COST = 0;
      if (ticketIn) {
        const u = await rpc('orb_ticket_use', { p_ticket: ticketIn, p_user: String(user_id) });
        if (!u || !u.ok) return res.status(402).json({ error: 'ticket_invalid', message: '결제 확인이 만료됐어요. 처음부터 다시 시도해 주세요.' });
        usedTicket = ticketIn;
      } else {
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() || 'noip';
        const okUser = await rpc('ai_free_hit', { p_key: 'u:' + String(user_id), p_limit: 30 });
        const okIp = await rpc('ai_free_hit', { p_key: 'ip:' + ip, p_limit: 80 });
        if (okUser !== true || okIp !== true) {
          return res.status(429).json({ error: 'free_limit', message: '오늘 무료 이용 횟수를 다 썼어요. 내일 다시 이용해 주세요.' });
        }
      }
    } else if (body.orb_override !== undefined) {
      const ov = Number(body.orb_override);
      if (!ALLOWED_PRICES.includes(ov)) {
        return res.status(400).json({ error: 'invalid_orb_override' });
      }
      ORB_COST = ov;
    } else {
      // 기본 채팅(20 orb)에만 하루 무료 횟수 적용 — orb_override가 붙는 리포트·궁합 정밀분석은 대상 아님
      const freeUsedToday = await getTodayFreeChatCount(user_id, SB_KEY);
      if (freeUsedToday < FREE_DAILY) {
        ORB_COST = 0;
        isFreeDaily = true;
      }
    }

    let newOrbBalance = null;
    if (!skipOrb && ORB_COST > 0) {
      const desc = mode === 'gunghap' ? '궁합 정밀분석' : (body.orb_override !== undefined ? (String(body.product || '').slice(0, 40) || 'AI 리포트') : 'AI 채팅');
      let sp = await rpc('orb_spend', { p_user: String(user_id), p_cost: ORB_COST, p_type: 'chat', p_desc: desc, p_product: String(body.product || mode || '').slice(0, 60) || null, p_ticket: true });
      if (sp && sp.error === 'balance_not_found') {
        // 처음 온 사람: 0 잔액 행만 만들어 두고 부족 안내
        await fetch(`${SB_URL}/rest/v1/orb_balance`, {
          method: 'POST',
          headers: { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
          body: JSON.stringify({ user_id, balance: 0, free_balance: 0, paid_balance: 0 })
        }).catch(() => {});
      }
      if (!sp || !sp.ok) {
        return res.status(429).json({ error: 'orb_insufficient', orb_balance: (sp && sp.orb_balance) || 0, orb_cost: ORB_COST });
      }
      newOrbBalance = sp.balance;
      issuedTicket = sp.ticket || null;
    } else if (isFreeDaily) {
      try {
        const br = await fetch(`${SB_URL}/rest/v1/orb_balance?user_id=eq.${encodeURIComponent(user_id)}&select=balance`, { headers: { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}` } });
        const bj = await br.json();
        newOrbBalance = (Array.isArray(bj) && bj[0] && bj[0].balance) || 0;
      } catch (e) { newOrbBalance = 0; }
      // 하루 무료 대화도 기록해야 getTodayFreeChatCount 가 센다 (안 남기면 무제한 무료로 샘)
      fetch(`${SB_URL}/rest/v1/orb_transactions`, {
        method: 'POST',
        headers: { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
        body: JSON.stringify({ user_id, type: 'chat_free', amount: 0, description: '무료 일일 대화', balance_after: newOrbBalance, created_at: new Date().toISOString() })
      }).catch(() => {});
    }
    if (newOrbBalance === null) newOrbBalance = 0;
    // AI 가 실패하면 방금 낸 Orb 를 서버가 바로 돌려준다
    const refundIssued = async (why) => {
      if (!issuedTicket) return;
      try { await rpc('orb_refund_ticket', { p_ticket: issuedTicket, p_user: String(user_id), p_reason: 'AI 응답 실패 자동 환불 (' + why + ')', p_force: false }); } catch (e) { console.error('[refund fail]', e.message); }
    };
    _refundOnError = refundIssued;

    // ── RAG: 전체 조회 병렬 실행 (비활성화) ──────────────────
    // const lastUserMsg = [...messages].reverse().find(m => m.role === 'user');
    // const queryText   = lastUserMsg ? lastUserMsg.content : '';
    // const domain      = detectDomain(queryText);
    //
    // const [knowledgeDocs, baziRules, astroRules, guideline, style] = await Promise.all([
    //   searchKnowledge(queryText, SB_KEY),
    //   searchBaziRules(domain, queryText, SB_KEY),
    //   searchAstrologyRules(domain, queryText, SB_KEY),
    //   getDomainGuideline(domain, SB_KEY),
    //   getAnswerStyle(domain, SB_KEY)
    // ]);
    //
    // // 예외는 bazi 결과 나온 후 조회
    // const exceptions = await getRuleExceptions(baziRules, SB_KEY);
    //
    // // ── 프롬프트 주입 ───────────────────────────────────────
    // let enrichedPrompt = system_prompt || '';
    // const injection =
    //   buildGuidelineBlock(guideline, style) +
    //   buildRulesBlock(baziRules, astroRules, exceptions) +
    //   buildKnowledgeBlock(knowledgeDocs);
    //
    // if (injection) {
    //   const insertPoint = enrichedPrompt.indexOf('【추가 지침】');
    //   enrichedPrompt = insertPoint !== -1
    //     ? enrichedPrompt.slice(0, insertPoint) + injection + enrichedPrompt.slice(insertPoint)
    //     : enrichedPrompt + injection;
    // }
    //
    // console.log(`🔍 도메인:${domain} | 지식:${knowledgeDocs.length} 사주:${baziRules.length} 점성:${astroRules.length} 예외:${exceptions.length}`);

    // ── Claude Haiku 호출 ─────────────────────────────────────
    const kstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const todayKST = kstNow.toISOString().slice(0, 10);
    const tomorrowKST = new Date(kstNow.getTime() + 86400000).toISOString().slice(0, 10);
    const modeInstructions = {
      saju: '사주팔자 관점에서만 해석하세요. 다른 시스템은 언급하지 마세요.',
      astro: '서양점성술 관점에서만 해석하세요. 다른 시스템은 언급하지 마세요.',
      ziwei: '자미두수 관점에서만 해석하세요. 다른 시스템은 언급하지 마세요.',
      vedic: '베딕점성술 관점에서만 해석하세요. 다른 시스템은 언급하지 마세요.',
    };
    const modeAppend = modeInstructions[mode] ? `\n\n${modeInstructions[mode]}` : '';

    // ── 룰셋 조회 비활성화 (토큰 절감) ──────────────────────
    const rulesBlock = '';

    // ── 대화 히스토리 최근 10개 제한 + 요약 처리 ─────────────
    /* 오래된 대화는 짧게 줄여 앞에 붙인다 (2026-12-08 고침).
       예전엔 사용자 말만 80자씩 남기고 포르투나가 한 답은 전부 버려서, AI가 자기가 이미 한 말을 몰라
       같은 이야기를 되풀이했다. 이제 양쪽 말을 다 남기고, 최근 부분은 항상 사용자 말로 시작하게 자른다. */
    const HISTORY_LIMIT = 10;
    const msgText = m => (typeof m.content === 'string' ? m.content : '')
      .replace(/\[CTX\][\s\S]*?(\[\/CTX\]|$)/g, '').replace(/\[CARD\][^\n]*/g, '').replace(/\s+/g, ' ').trim();
    let trimmedMessages = messages.filter(m => msgText(m) || typeof m.content !== 'string'); // 빈 메시지는 API가 거절한다
    if (trimmedMessages.length > HISTORY_LIMIT) {
      let cut = trimmedMessages.length - HISTORY_LIMIT;
      while (cut < trimmedMessages.length - 1 && trimmedMessages[cut].role !== 'user') cut++;
      const older = trimmedMessages.slice(0, cut);
      const recent = trimmedMessages.slice(cut);
      const summaryLines = older
        .map(m => `${m.role === 'user' ? '사용자' : '포르투나'}: ${msgText(m).slice(0, m.role === 'user' ? 100 : 160)}`)
        .filter(l => !/:\s*$/.test(l))
        .join('\n');
      const summaryMsg = {
        role: 'user',
        content: `[앞선 대화 요약 — 이미 나눈 이야기. 같은 말을 되풀이하지 말 것]\n${summaryLines}`
      };
      const summaryAck = { role: 'assistant', content: '앞에서 나눈 이야기를 기억하고 이어서 답할게요.' };
      trimmedMessages = [summaryMsg, summaryAck, ...recent];
    }

    // mode: 'raw' → 일진/표 자동 주입 생략 (정밀 해석·구조화 출력용)
    const enrichedSystem = (mode === 'raw')
      ? (system_prompt || '')
      : ((system_prompt || '')
          + `\n\n[시스템 자동 주입 - 현재 기준값]\n오늘: ${todayKST}\n내일: ${tomorrowKST} (향후 일진 표 첫 번째 줄)\n오늘 일진은 위 데이터에 적힌 오늘 일진 값을 사용, 향후 일진 표의 첫 줄(내일)과 혼동 금지`
          + modeAppend
          + SPEAK_RULES);

    // 프롬프트 캐싱: system + 마지막 user 메시지에 cache_control 적용
    const systemForAPI = [
      { type: 'text', text: enrichedSystem, cache_control: { type: 'ephemeral' } }
    ];
    // 앞선 답에서 이미 한 조언은 되풀이하지 않게 (lib/repeat-guard.js, 2026-12-27)
    // 매번 바뀌는 글이라 캐시 블록 뒤에 따로 붙인다(앞 블록 캐시는 그대로 맞는다).
    if (mode !== 'raw') {
      try {
        const guard = buildRepeatGuard(messages);
        if (guard) systemForAPI.push({ type: 'text', text: guard.trim() });
      } catch (e) {
        console.error('[repeat-guard] 건너뜀', e && e.message); // 이것 때문에 채팅이 멈추면 안 된다
      }
      // 손님이 끝났다고 한 일은 다시 진행 중으로 말하지 않게 (lib/done-facts.js, 2026-12-27)
      try {
        const done = buildDoneFacts(messages);
        if (done) systemForAPI.push({ type: 'text', text: done.trim() });
      } catch (e) {
        console.error('[done-facts] 건너뜀', e && e.message);
      }
    }
    const messagesForAPI = trimmedMessages.map((m, idx) => {
      if (idx === trimmedMessages.length - 1 && m.role === 'user' && typeof m.content === 'string' && m.content.length > 500) {
        return { role: m.role, content: [{ type: 'text', text: m.content, cache_control: { type: 'ephemeral' } }] };
      }
      return m;
    });

    // 모델: 돈을 낸 리포트·정밀분석(사용권 있는 호출)만 Sonnet 5.5
    const PAID_MODEL = process.env.PAID_REPORT_MODEL || 'claude-sonnet-5-5';
    // 일반 채팅·무료: Haiku 5.5 (2026-12-08 사장님 결정 — 비교에서 Haiku 4.5 보다 낫고 값은 1/5)
    const CHAT_MODEL = process.env.CHAT_MODEL || 'claude-haiku-5-5';
    const chatModel = (usedTicket || (issuedTicket && body.orb_override !== undefined)) ? PAID_MODEL : CHAT_MODEL;
    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: chatModel,
        // Haiku 5.5 는 기본으로 잠깐 '생각'을 해서 그만큼 토큰을 더 쓴다 → 답이 잘리지 않게 2000 여유
        max_tokens: ((body.max_tokens && Number(body.max_tokens) > 0 && Number(body.max_tokens) <= 4000) ? Number(body.max_tokens) : 2000) + (chatModel.startsWith('claude-haiku-5') ? 2000 : 0),
        // Sonnet 5.5 는 기본으로 '생각'을 켜서 max_tokens 를 생각에 써 버림(짧은 답이 빈 글로 옴) → 끈다.
        // 이 모델은 {type:'disabled'} 대신 'between_tools' 로 끈다 (다른 모델에 보내면 400).
        ...(chatModel.startsWith('claude-sonnet-5-5') ? { thinking: { type: 'between_tools' } } : {}),
        // Haiku 5.5 는 생각을 길게 해서 18초 넘게 걸리기도 함 → 채팅은 생각 깊이 '낮음'(빠르고 쌈)
        ...(chatModel.startsWith('claude-haiku-5') ? { output_config: { effort: process.env.CHAT_EFFORT || 'low' } } : {}),
        system: systemForAPI,
        messages: messagesForAPI,
      })
    });

    if (!claudeRes.ok) {
      const err = await claudeRes.text();
      console.error('[claude error]', claudeRes.status, err);
      await refundIssued('claude ' + claudeRes.status);
      return res.status(500).json({ error: 'claude_error', detail: err, refunded: !!issuedTicket });
    }

    const claudeData = await claudeRes.json();
    let reply = (claudeData.content || []).filter(b => b && b.type === 'text').map(b => b.text).join('') || '';
    // 답 끝 "참고: 일주 기질, 용신… 데이터" 같은 안쪽 자료 이름은 손님에게 안 보이게 (lib/leak-filter.js, 2026-12-27)
    if (mode !== 'raw') {
      try { reply = stripInternalLeak(reply, { student: /학습자 모드 활성화/.test(system_prompt || '') }); } catch (e) { console.error('[leak-filter] 건너뜀', e && e.message); }
    }
    const usage = claudeData.usage || null;
    if (usage) {
      console.log('[claude usage]', chatModel,
        'input=', usage.input_tokens,
        'output=', usage.output_tokens,
        'cache_create=', usage.cache_creation_input_tokens || 0,
        'cache_read=', usage.cache_read_input_tokens || 0);
    }

    // 사용권으로 돈 단계: 제대로 된 답이면 '나간 답' 수 +1 (환불 판단 기준)
    if (usedTicket && reply.trim().length > 50) { try { await rpc('orb_ticket_ok', { p_ticket: usedTicket }); } catch (e) {} }
    if (issuedTicket && !reply.trim()) await refundIssued('빈 답');
    if (issuedTicket) res.setHeader('X-Orb-Ticket', issuedTicket);
    return res.status(200).json({
      reply,
      orb_ticket: issuedTicket || usedTicket || null,
      orb_balance: newOrbBalance,
      is_free_daily: isFreeDaily,
      usage: usage ? {
        input: usage.input_tokens,
        output: usage.output_tokens,
        cache_create: usage.cache_creation_input_tokens || 0,
        cache_read: usage.cache_read_input_tokens || 0
      } : null
    });

  } catch (e) {
    console.error('[chat error]', e);
    if (_refundOnError) { try { await _refundOnError('server ' + (e.message || '').slice(0, 40)); } catch (_) {} }
    return res.status(500).json({ error: 'server_error', detail: e.message });
  }
}
