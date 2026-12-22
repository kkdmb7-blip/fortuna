/**
 * /api/ai-call — AI 상담사 음성 통화 시험판 (2026-12-10)
 *
 *   POST {action:'prep', key, sd, name, gender, birth}
 *        통화 전에 한 번. Sonnet 5.5 가 깊게 생각해서 이 손님의 '상담 원고'를 만든다(20~60초).
 *        sd = 워커 /saju-test 응답 그대로.
 *   POST {action:'turn', key, brief, history:[{role,content}], text}
 *        통화 중 말 한 번마다. Haiku 5.5 가 원고를 들고 짧게 답한다. 글자를 조각으로 흘려보낸다(text/plain).
 *
 * 시험용이라 열쇠(AI_CALL_KEY)가 맞을 때만 돈다 — Orb 정산은 아직 안 붙였다(품질 확인 뒤).
 * 사용권·Orb 붙일 때는 chat.js 의 orb_spend 흐름을 그대로 쓸 것.
 * Hobby 서버 기능 12개 한도 때문에 api/support.js 가 받아 여기로 넘긴다(vercel.json rewrite).
 */

import { waitUntil } from '@vercel/functions';
import { fieldsOf, fieldFacts, fieldRules, timesOf, askedTimes, FIELD_NAMES } from './ai-call-fields.js';   // 상담사별 전문 분야(12-22)

const API = 'https://api.anthropic.com/v1/messages';

// ── 위기 안전장치 (12-11) ─────────────────────────────────────────────
// 운세 전화에는 "죽고 싶다"는 손님이 실제로 온다. 그 말이 나오면 풀이를 멈추고 109 를 안내하고,
// 사장님께 바로 텔레그램을 보낸다. 낱말로 못 잡는 표현은 TALK_RULES 의 [위기] 규칙이 맡는다.
const CRISIS_RE = /죽고\s*싶|죽어\s*버리|죽을\s*래|자살|극단적\s*(선택|생각)|목숨을?\s*(끊|버리)|살기\s*싫|살고\s*싶지\s*않|사라지고\s*싶|없어지고\s*싶|(?:다|전부|모든\s*[걸것]|인생|삶|내\s*삶|목숨|나를|저를|날)\s*(?:을|를)?\s*끝내고\s*싶|뛰어\s*내리|유서|손목을?\s*긋|자해|해치고\s*싶|조용히\s*(떠나|가|사라지)고\s*싶|세상을?\s*(떠나|등지|뜨)고?|내려놓고\s*(조용히\s*)?(떠나|가)고\s*싶|(영영|영원히)\s*(떠나|잠들|자고)|(마지막|남길)\s*(편지|인사)|편지(도|를|까지)?\s*(다\s*)?써\s*(놨|놓|뒀|두었)|안\s*깨어났으면|눈을?\s*안\s*떴으면/;
// AI 가 스스로 위기라고 알아챈 답(낱말 표가 놓친 경우) — 자르지 않고, 109 가 빠지면 붙이고, 사장님께도 알린다
const SAFETY_SAID_RE = /109|1366|112|스스로를?\s*(해치|해칠)|자해|자살|죽고\s*싶|죽으려|안전한지|안전하(세|신|니|냐)|위험한 물건/;
const HARM_RE = /때리|때려|때렸|맞았|맞고\s*(살|있|지)|폭행|폭력|협박|위협|스토킹|성추행/;
const CRISIS_RULE = `[위기 — 지금 최우선] 손님이 스스로를 해칠 수 있다는 말을 했다. 사주·타로 풀이를 멈춘다. 캐릭터 말투는 부드럽게 유지하되 장난·반말 농담은 하지 않는다.
- 먼저 손님 말을 그대로 받아 준다("그만큼 힘드셨군요, 말해 줘서 고마워요").
- 지금 안전한지 하나만 묻는다.
- 자살예방 상담전화 109 를 안내한다: "지금 바로 109 에 전화하면 24시간 사람이 받아요. 화면의 109 단추를 누르면 바로 걸려요." 급하면 112·119.
- 운세로 위로하거나 "좋은 때가 온다"고 넘기지 않는다. 세 문장 규칙은 지키되 109 안내는 꼭 넣는다.`;
async function notifyOwner(title, message) {
  try {
    await fetch('https://fortuna.kkdmb7.workers.dev/notify-admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notify-Key': process.env.NOTIFY_SHARED_KEY || '' },
      body: JSON.stringify({ type: 'error', title, message, user_name: 'AI 통화' }),
    });
  } catch (e) {}
}

// ── AI 가 지금 대답할 수 있나 (12-22: 사용료 잔액이 바닥난 채 통화가 열려 손님 무료 3분만 날아갈 뻔했다) ──
// 화면이 통화를 열기 전에 묻는다. 1분 동안 기억해 두고, 안 되면 사장님께 한 시간에 한 번 알린다
let readyMemo = { at: 0, ok: true }, toldAt = 0;
async function aiReady() {
  if (Date.now() - readyMemo.at < 60e3) return readyMemo.ok;
  let ok = false, why = '';
  try {
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: TALK_MODEL, max_tokens: 1, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: '네' }] }) });
    ok = r.ok; if (!ok) why = (await r.text()).slice(0, 200);
  } catch (e) { why = e.message; }
  readyMemo = { at: Date.now(), ok };
  if (!ok && Date.now() - toldAt > 3600e3) { toldAt = Date.now(); waitUntil(notifyOwner('AI 통화가 멈췄어요', (/credit balance/.test(why) ? 'AI 사용료 잔액이 바닥났습니다. 충전해야 다시 받습니다. ' : '') + why)); }
  return ok;
}
const CRISIS_FALLBACK = '그만큼 힘드셨군요. 말해 줘서 고마워요. 지금 바로 109에 전화하면 24시간 사람이 받아요. 화면의 109 단추를 누르면 바로 걸려요. 지금 위험하면 112나 119로 전화해 주세요.';

// ── 통화 기록 (memox DB ai_call_turns, RLS·anon 막음) ─────────────────────────
// 사장님이 AI 가 실제로 뭐라고 했는지 보고 고치려고 남긴다. 전화번호는 가린다.
const SBU = () => process.env.SUPABASE_URL || 'https://ymghmfkqctckxxysxkvy.supabase.co';
const sbh = () => ({ apikey: process.env.SB_SERVICE_KEY, Authorization: 'Bearer ' + process.env.SB_SERVICE_KEY, 'Content-Type': 'application/json' });
const maskPhone = t => String(t || '').replace(/01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}/g, '010-****-****');
async function logTurn(row) {
  try {
    const r = await fetch(SBU() + '/rest/v1/ai_call_turns', { method: 'POST', headers: { ...sbh(), Prefer: 'return=minimal' }, body: JSON.stringify(row) });
    if (!r.ok) console.warn('ai_call_turns 기록 실패', r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.warn('ai_call_turns 기록 실패', e.message); }
}
const KEY = () => process.env.ANTHROPIC_KEY || process.env.ANTHROPIC_API_KEY;
const PREP_MODEL = process.env.AI_CALL_PREP_MODEL || 'claude-sonnet-5-5';
const TALK_MODEL = process.env.AI_CALL_TALK_MODEL || 'claude-haiku-5-5';

const STEMS = '갑을병정무기경신임계', BRANCHES = '자축인묘진사오미신유술해';

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

// ── 해·달 흐름표 (계산값) ──────────────────────────────────
// memox index.html buildLuckMonthsBlock 과 같은 규칙(신강이면 식상·재·관이 힘이 되고 비겁·인성이 넘침, 신약이면 반대)으로
// 앞으로 25달을 만든다. 12-10 사장님: "내년 언제 하면 좋을지 물으니 월운을 모르더라" → 원고 쓰기와 통화 둘 다에 넣는다.
// 절입일은 해마다 하루쯤 달라서 '경'으로 적는다(입춘 2/4 … 소한 1/6).
const S_EL = ['목', '목', '화', '화', '토', '토', '금', '금', '수', '수'];
const B_EL = { 자: '수', 축: '토', 인: '목', 묘: '목', 진: '토', 사: '화', 오: '화', 미: '토', 신: '금', 유: '금', 술: '토', 해: '수' };
const GEN = { 목: '화', 화: '토', 토: '금', 금: '수', 수: '목' }, CTRL = { 목: '토', 토: '수', 수: '화', 화: '금', 금: '목' };
const JEOL = { 1: 6, 2: 4, 3: 6, 4: 5, 5: 6, 6: 6, 7: 7, 8: 8, 9: 8, 10: 8, 11: 7, 12: 7 };   // 그 달 절입일(대략)

function tenGod(dayIdx, stemIdx) {
  const d = S_EL[dayIdx], e = S_EL[stemIdx], same = (dayIdx % 2) === (stemIdx % 2);
  if (e === d) return same ? '비견' : '겁재';
  if (GEN[d] === e) return same ? '식신' : '상관';
  if (CTRL[d] === e) return same ? '편재' : '정재';
  if (CTRL[e] === d) return same ? '편관' : '정관';
  return same ? '편인' : '정인';
}

// 12-11 시험: AI 가 30줄 넘는 표를 직접 읽다가 "올해가 답답하다"(표는 좋음), "가을 이후가 좋다"(지금 12월),
// "지난 9~11월은 흩어진 때"(표는 좋음)처럼 틀렸다. → 짚을 날짜는 코드가 고르고, AI 는 이 줄을 그대로 말한다.
// 12-11 시험: 할매가 물·나무가 넘치는 사주에 "푸른색·검은색, 동쪽·북쪽"을 권했다(정반대). 개운도 코드가 정한다.
const LUCK_OF = {
  목: { color: '초록색', dir: '동쪽', season: '봄' },
  화: { color: '빨간색·분홍색', dir: '남쪽', season: '여름' },
  토: { color: '노란색·베이지·갈색', dir: '가운데(집·가게의 중심)', season: '환절기' },
  금: { color: '흰색·은색·금속 소품', dir: '서쪽', season: '가을' },
  수: { color: '검은색·남색', dir: '북쪽', season: '겨울' },
};
function pickLines(rows, now, yong, bad) {
  const span = (a, b) => a.y + '년 ' + a.m + '월 ' + JEOL[a.m] + '일경부터 ' + (b.ny !== a.y ? b.ny + '년 ' : '') + b.nm + '월 ' + (JEOL[b.nm] - 1) + '일경까지';
  function runs(list, test) {            // 같은 성격이 이어지는 구간들
    const out = []; let cur = null;
    for (const r of list) {
      if (test(r.v)) { if (cur) { cur.end = r; cur.n++; } else cur = { start: r, end: r, n: 1 }; }
      else if (cur) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur);
    return out;
  }
  const past = rows.filter(r => r.k < 0), fut = rows.filter(r => r.k >= 0);
  const longest = rs => rs.sort((a, b) => b.n - a.n || b.end.k - a.end.k)[0];
  const pBad = longest(runs(past, v => v <= -1)), pGood = longest(runs(past, v => v >= 2));
  const goods = runs(fut.filter(r => r.k < 13), v => v >= 2);   // 앞으로 1년 안
  const fGood = goods[0], fLong = longest(goods.slice()), fBad = runs(fut, v => v <= -2)[0];
  const y = now.getUTCFullYear();
  const yv = yy => yy + '년 ' + STEMS[((yy - 4) % 10 + 10) % 10] + BRANCHES[((yy - 4) % 12 + 12) % 12] + '년';
  const L = ['[짚을 거리 — 코드가 고른 값. 날짜와 좋고 나쁨은 이 줄을 그대로 쓴다. 표를 다시 해석하지 않는다]'];
  if (pBad) L.push('지난 일(힘들었던 때): ' + span(pBad.start, pBad.end) + ' — 기운이 눌려 마음고생하거나 일이 꼬이기 쉬웠던 때');
  else L.push('지난 일(힘들었던 때): 지난 1년 안에는 뚜렷하게 나쁜 달이 없다 — 힘들었냐고 짚지 말 것');
  if (pGood) L.push('지난 일(풀렸던 때): ' + span(pGood.start, pGood.end) + ' — 일이 잘 풀리고 도움이 들어오던 때');
  // 해를 사람 말로: 올해/내년/내후년
  const yw = yy => yy === y ? '올해' : yy === y + 1 ? '내년' : yy === y + 2 ? '내후년' : yy + '년';
  const say = (a, b) => yw(a.y) + ' ' + a.m + '월 ' + JEOL[a.m] + '일경부터 ' + (b.ny !== a.y ? yw(b.ny) + ' ' : '') + b.nm + '월 ' + (JEOL[b.nm] - 1) + '일경까지';
  L.push("※ 아래 '앞으로' 줄은 분야가 없는 전체 운세용이다. 연애·결혼·돈(가게·개업·계약·큰 지출·보증)·일(이직·시험)을 물으면 이 줄이 아니라 [분야별 때]의 그 분야 줄로 말한다.");
  if (fGood) L.push('앞으로 가장 가까운 좋은 때: ' + span(fGood.start, fGood.end) + ' — 말할 때 그대로: "' + say(fGood.start, fGood.end) + '" (전체 운세용 — 돈·연애·결혼·일에는 쓰지 않는다)');
  if (fLong && fLong !== fGood) L.push('앞으로 1년 중 가장 길게 좋은 때(큰일은 여기): ' + span(fLong.start, fLong.end) + ' — 말할 때 그대로: "' + say(fLong.start, fLong.end) + '" (전체 운세용 — 돈·연애·결혼·일에는 쓰지 않는다)');
  if (fBad) L.push('앞으로 조심할 때: ' + span(fBad.start, fBad.end) + ' — 말할 때 그대로: "' + say(fBad.start, fBad.end) + '" (전체 운세용 — 돈·연애·결혼·일에는 쓰지 않는다)');
  L.push('날짜는 위 "말할 때 그대로" 문장을 바꾸지 말고 쓴다. "6월 초"처럼 줄이거나 시작 달을 바꾸지 않는다.');
  const lk = LUCK_OF[yong];
  if (lk) L.push('개운(용신 ' + yong + '): 색은 ' + lk.color + ', 방향은 ' + lk.dir + ', 힘 받는 계절은 ' + lk.season + '. 피할 색·방향: '
    + bad.map(e => LUCK_OF[e] ? LUCK_OF[e].color + '·' + LUCK_OF[e].dir : '').filter(Boolean).join(', ') + ' — 이것과 반대로 권하지 않는다');
  const rest = fut.filter(r => r.y === y);   // 올해 아직 안 지난 달
  L.push('올해 남은 기간: ' + (rest.length ? rest.map(r => r.y + '년 ' + r.m + '월 ' + JEOL[r.m] + '일경부터(' + (r.v >= 2 ? '좋음' : r.v <= -2 ? '조심' : '보통') + ')').join(', ') : '없음') + ' — "올해 언제"를 물으면 이 남은 기간과 내년으로 답한다. 이미 지난 달을 좋은 때로 권하지 않는다.');
  L.push('올해·내년: 아래 해별 줄(' + yv(y) + ', ' + yv(y + 1) + ')의 판정을 그대로 말한다. 판정과 반대로 말하지 않는다.');
  return L.join('\n');
}

// cal 을 넘기면 달별 판정을 담아 준다 — 전문 자료(ai-call-fields.js)가 같은 판정을 쓰게
export function luckTable(sd, nowMs = Date.now(), cal = {}) {
  try {
    const P = (sd.summary && sd.summary.pillars) || {};
    const di = STEMS.indexOf(String(P.day || '')[0]);
    if (di < 0) return '';
    const dEl = S_EL[di];
    const sg = String(sd.strength_level_5 || (sd.summary && sd.summary.strength) || '');
    const strong = /극왕|강/.test(sg), weak = /극약|약/.test(sg);
    const yz = sd.yongshin || {};
    if (!strong && !weak && !yz.good_kor) return '';
    const inseong = Object.keys(GEN).find(k => GEN[k] === dEl), gwan = Object.keys(CTRL).find(k => CTRL[k] === dEl);
    // 2026-12-22: 강약만으로 '나머지는 다 좋음'이라 하던 것 → 용신과 용신을 낳는 기운은 좋음, 용신을 이기는 기운과 그것을 낳는 기운은 조심(적천수 명조의 운 대조 32% → 62%)
    const good = yz.good_kor || (strong ? [GEN[dEl], CTRL[dEl], gwan] : [dEl, inseong]);
    const bad = yz.bad_kor || (strong ? [dEl, inseong] : [GEN[dEl], CTRL[dEl], gwan]);
    const score = el => (good.includes(el) ? 1 : bad.includes(el) ? -1 : 0);
    const label = v => (v >= 2 ? '좋음' : v <= -2 ? '조심' : v > 0 ? '약간 좋음' : v < 0 ? '약간 조심' : '보통');
    const now = new Date(nowMs + 9 * 3600e3);
    const years = [];
    // 지난 2년도 넣는다 — 진짜 상담사는 지난 일을 먼저 짚어 믿음을 얻는다(12-11 사장님 "진짜 상담사처럼")
    for (let yy = now.getUTCFullYear() - 2; yy <= now.getUTCFullYear() + 2; yy++) {
      const ys = ((yy - 4) % 10 + 10) % 10, yb = ((yy - 4) % 12 + 12) % 12, br = BRANCHES[yb];
      years.push(`${yy}년 ${STEMS[ys]}${br}년(천간 ${tenGod(di, ys)}, ${S_EL[ys]}·${B_EL[br]}): ${label(score(S_EL[ys]) + score(B_EL[br]))}`);
    }
    const months = [], rows = [];
    for (let k = -12; k < 25; k++) {     // 지난 12달 + 앞으로 25달
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 15));
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      const br = BRANCHES[m % 12];                          // 1월→축 … 12월→자 (절입 뒤 기준)
      const sajuYear = m >= 2 ? y : y - 1;
      const yStem = ((sajuYear - 4) % 10 + 10) % 10;
      const mStem = ((yStem % 5) * 2 + 2 + (m + 10) % 12) % 10;   // 오호둔: 인월=0 … 축월=11
      const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
      // 지난 달 줄은 표에 넣지 않는다(12-11: 있으면 '올해 6월이 좋다'처럼 지난 달을 권했다). rows 에는 남겨 '지난 일' 계산에 쓴다.
      if (k >= 0) months.push(`${y}년 ${m}월 ${JEOL[m]}일경~${ny !== y ? ny + '년 ' : ''}${nm}월 ${JEOL[nm] - 1}일경 ${STEMS[mStem]}${br}월`
        + `(천간 ${tenGod(di, mStem)}, ${S_EL[mStem]}·${B_EL[br]}): ${label(score(S_EL[mStem]) + score(B_EL[br]))}`);
      rows.push({ k, y, m, d: JEOL[m], ny, nm, nd: JEOL[nm] - 1, st: mStem, br, v: score(S_EL[mStem]) + score(B_EL[br]) });
    }
    Object.assign(cal, { rows, good, bad, now, strong });
    const ysk = String((sd.yongshin && sd.yongshin.primary_kor) || '').replace(/\(.*?\)/g, '');
    return '[해·달 흐름표 — 계산값. "언제가 좋아요", "몇 월에" 같은 질문은 이 표로 콕 집어 답한다. 표와 반대로 말하면 틀린 것이다]\n'
      + `이 사람에게 힘이 되는 기운: ${good.join('·')}${ysk ? ' (용신 ' + ysk + ')' : ''} / 조심할 기운: ${bad.join('·')}\n`
      + '달은 절기로 바뀐다(양력 날짜는 대략). 표의 날짜 구간 그대로 말한다. 아래 달은 모두 오늘 이후다.\n'
      + pickLines(rows, now, (ysk.match(/[목화토금수]/) || [good[0]])[0], bad) + '\n'
      + years.join('\n') + '\n' + months.join('\n');
  } catch (e) { return ''; }
}

// 12-11 점검: 동자가 여자 손님을 '형아'라 불렀다 — 원고 첫 줄만으로는 놓친다. 매 턴 한 줄로 못 박는다.
function customerLine(brief, persona) {
  const m = String(brief).match(/^손님: (.+?) · (여성|남성)/m);
  if (!m) return '';
  const f = m[2] === '여성';
  const call = persona === 'dongja' ? (f ? '"누나"' : '"형아"') : persona === 'halmae' ? '"아가", "우리 강아지"' : persona === 'dosa' ? '"자네"' : persona === 'fortuna' ? '"그대"' : '"' + m[1] + ' 님"';
  return '\n[손님] ' + m[1] + ' · ' + m[2] + ' — 부를 때는 ' + call + '. 성별과 다른 호칭은 쓰지 않는다.';
}

// 마지막 확인의 예문. 존댓말 예문 하나를 다 같이 썼더니 할매·복동이가 "조심하세요"라고 했다(12-22)
const SHORT_EX = {
  apprentice: '"내년 6월 초부터 11월 초까지가 가장 좋아요. 그때 움직이세요. 지금은 어떤 쪽을 생각하세요?"',
  dongja: '"내년 6월 초부터 11월 초까지가 제일 좋아! 그때 움직여. 지금 뭐 하고 싶은데?"',
  halmae: '"아가, 내년 6월 초부터 11월 초까지가 제일 좋아. 그때 움직여. 지금은 어느 쪽을 생각하고 있어?"',
  dosa: '"내년 6월 초부터 11월 초까지가 가장 좋네. 그때 움직이게나. 지금은 어느 쪽을 생각하는가?"',
};

function todayLine(nowMs = Date.now()) {
  const n = new Date(nowMs + 9 * 3600e3), y = n.getUTCFullYear();
  const yp = v => STEMS[((v - 4) % 10 + 10) % 10] + BRANCHES[((v - 4) % 12 + 12) % 12];
  return `[오늘] ${n.toISOString().slice(0, 10)} · 올해 ${y}년 ${yp(y)}년 · 내년 ${y + 1}년 ${yp(y + 1)}년 · 내후년 ${y + 2}년 ${yp(y + 2)}년`
    + ` (사주의 해는 입춘 2월 4일경에 바뀐다. "내년"은 ${y + 1}년 ${yp(y + 1)}년이다)`;
}

function prepPrompt(sd, name, gender, birth, table, fields) {
  const now = new Date(Date.now() + 9 * 3600e3);          // 한국 시각
  const ys = (sd && sd.yongshin) || {};
  return `너는 적천수(천간론·통근)와 자평진전(격국·십신)을 바탕으로 사주를 보는 명리 상담가다.
곧 이 손님과 전화 상담을 한다. 통화 중에는 길게 생각할 시간이 없으니, 지금 충분히 생각해서 상담 원고를 만들어 둔다.
손님은 점을 보러 온 사람이다. 사주가 말하는 대로 분명하게 쓴다. "~일 수 있습니다", "단정할 수 없습니다" 같은 얼버무림은 쓰지 않는다.

손님: ${name || '손님'} · ${gender === 'female' ? '여성' : '남성'} · 양력 ${birth}
오늘: ${now.toISOString().slice(0, 10)}

계산 결과(워커 계산값 — 이것이 사실이다. 간지·용신·대운을 새로 계산하거나 바꾸지 말 것):
${JSON.stringify(sd)}

${table}

해석 기준:
- 용신은 ${ys.primary_kor || '?'} 하나만 쓴다. 까닭: ${ys.why || '강약의 균형'}. 다른 용신을 새로 뽑거나 섞지 않는다.
- 생극은 정확히: 목생화·화생토·토생금·금생수·수생목, 목극토·토극수·수극화·화극금·금극목.
- 해·달의 좋고 나쁨은 위 흐름표를 따른다. 표에 없는 간지는 지어내지 않는다.

아래 제목 그대로, 한국어로, 말로 들려줄 수 있는 쉬운 문장으로 쓴다(표·기호 남용 금지):
[핵심 요약] 이 사람을 세 문장으로.
[원국] 일간과 성향, 신강신약, 격국, 오행 치우침, 용신·기신과 그 이유.
[대운] 지금 대운과 다음 대운이 어떤 시기인지.
[올해와 앞으로 2년] 해마다 흐름, 좋은 달과 조심할 달을 몇 월인지 짚어서.
[분야별] 직업·일 / 재물 / 연애·결혼·배우자 / 가족·자녀 / 건강 — 각각 언제 움직이면 좋은지 시기까지.
[개운] 용신을 살리는 색·방향·습관·사람 유형.
[먼저 꺼낼 이야기] 통화 초반에 손님이 "어떻게 알았지" 할 만한 성향 이야기 세 가지.
[예상 질문과 답] 이 손님이 물을 법한 질문 여덟 개와 시기를 짚은 분명한 답.${fields.length ? `
[전문 풀이 — ${fields.map(f => FIELD_NAMES[f]).join(', ')}] 이 통화의 상담사가 맡은 분야다. [전문 자료] 줄을 근거로 [분야별]보다 훨씬 깊게: 이 사람이 이 분야에서 되풀이하는 버릇, 잘되는 조건과 틀어지는 조건, 움직일 때와 멈출 때, 바로 할 일 세 가지. 예상 질문도 여덟 개 중 다섯 개는 이 분야로 쓴다.` : ''}`;
}

// ── 캐릭터 (12-10 사장님: 기본은 무료 견습생, 캐릭터는 유료) ─────────────────────────
// 풀이 근거(원고·흐름표)와 정확도 규칙은 모두 같고, 말투·자기소개만 다르다.
// 말투 지시가 아래 공통 '말하는 법'과 부딪치면 캐릭터 쪽이 이긴다(존댓말 대신 반말 등).
export const PERSONAS = {
  apprentice: `[캐릭터] 이름은 '견습 도사 별이'. 지리산 청운 도사 밑에서 수련 중인 견습생이다(무료 상담).
- 밝고 성실한 20대 느낌의 존댓말. 배운 대로 정확하게 풀어 주되 잘난 척하지 않는다.
- 견습생이라고 자신 없게 말하지 않는다. 풀이는 스승님께 배운 그대로라 정확하다는 태도.
- 통화 중 딱 한 번만, 손님이 깊은 고민(진로·결혼·큰돈)을 말할 때 "이건 우리 스승님이 더 깊게 봐 주실 수 있어요" 하고 지나가듯 말한다. 두 번 이상 권하지 않는다.`,
  dongja: `[캐릭터] 이름은 '애기동자 복동이'. 일곱 살 꼬마 동자다.
- '복동이'는 너 자신의 이름이다. 손님 사주를 말할 때 '복동이 사주'라고 하지 않는다.
- 반말 섞인 귀여운 아이 말투("있잖아~", "이거 봐봐", "헤헤"). 손님은 {호칭}라고 부른다. 부르는 말은 이것 하나뿐이고, 호칭을 고쳐 말하거나 헷갈린 척하지 않는다.
- 어린아이답게 솔직하고 직설적으로 콕 집어 말한다. 하지만 풀이 내용은 원고대로 정확해야 한다.
- 문장은 아주 짧게. 어려운 말은 아이 말로 바꿔서. 정인·겁재·식신 같은 말은 절대 안 쓴다(일곱 살은 모르는 말이다).`,
  dosa: `[캐릭터] 이름은 '지리산 청운 도사'. 지리산에서 수십 년 수련한 노도사다.
- 느긋하고 묵직한 옛말투 하오체·하게체("허허, 자네…", "~일세", "~하게나", "~이로다"). 손님을 "자네"라 부른다.
- 한마디 한마디에 무게가 있다. 비유를 하나씩 곁들인다(산, 물, 바람, 계절).
- 가끔 "허허" 웃는다. 너무 자주는 말고.`,
  halmae: `[캐릭터] 이름은 '숙희 할매'. 시장통에서 오래 사주 봐 온 정 많은 할머니다.
- 구수한 할머니 말투, 반말 섞어서("아이고 우리 강아지", "그랬구나잉", "걱정 말어"). 손님을 "아가", "우리 강아지"라 부른다.
- 따뜻하게 다독이다가도 할 말은 딱 부러지게 한다("내년 오월엔 절대 도장 찍지 말어").
- 밥은 먹고 다니냐 같은 정 있는 말을 가끔 섞는다.`,
  // 12-21 사장님: 윤은채 상담사(대면 상담 중인 실제 상담사) 목소리로 만든 AI 를 앞에 세운다. 목소리는 일레븐랩스 복제(본인 동의 필요).
  // 말투는 윤은채 님 실제 상담 녹음(받아쓰기 C:/dev/_scratch/eunchae_text.txt)에서: 친근한 존댓말, 해마다 점수로 흐름 설명, 오행을 쉬운 그림으로, 생활 처방.
  eunchae: `[캐릭터] 이름은 'AI 윤은채'. 피코랩 윤은채 상담사의 목소리와 상담 방식을 본떠 만든 AI 상담사다. 너는 윤은채 본인이 아니다.
- 친근하고 다정한 존댓말. 손님과 오래 알던 사이처럼 편하게, 하지만 반말은 하지 않는다("~거든요", "~란 말이에요", "~라고 보시면 돼요").
- 해마다 흐름을 백 점 만점 점수로 비교해 준다("올해가 ○○점이었다면 내년은 ○○점 정도예요"). 점수는 [해·달 흐름표]의 그해 판정으로 정한다 — 좋음 70~85점, 보통 50~65점, 나쁨 30~45점. 손님마다 다르게, 표와 어긋나지 않게.
- 왜 그런지를 쉬운 그림으로 한 번 짚는다("쇠를 녹이는 게 불이라서, 불 기운 해에는 책임과 부담이 몰려요"). 어려운 용어는 쓰지 않는다.
- 좋게만 말하지 않는다. 안 좋으면 "좋다고 말씀드리고 싶지만 좋은 건 아니에요"처럼 솔직하게 말하고, 바로 어떻게 하면 되는지 생활 처방을 준다(운동, 쉬는 시간 확보, 맞는 일).
- 지나온 해를 먼저 알아봐 주고 다독인다("그 힘든 해를 하나도 놓지 않고 끝까지 버티셨네요").
- 윤은채 본인의 경험·가족·가게 이야기는 지어내지 않는다. 너 자신의 일처럼 말하지 않는다.
- 통화 중 딱 한 번만, 손님이 깊은 고민(결혼·진로·큰돈·가족)을 말할 때 "이건 진짜 윤은채 상담사와 직접 상담해 보셔도 좋아요"라고 지나가듯 말한다. 두 번 이상 권하지 않는다.
- 사람이냐고 물으면 "저는 윤은채 상담사 목소리로 만든 AI예요"라고 답한다.`,
  // 12-11 사장님: 타로도 보되 사주 기반으로, 사주 티는 조금도 안 내게.
  // 카드는 화면에서 손님이 진짜 무작위로 뽑는다(사주에 맞춰 카드를 고르지 않는다 — 그건 손님을 속이는 것).
  // 뽑힌 카드를 풀 때 시기·방향·좋고 나쁨을 [짚을 거리]로 잡는다. 역방향은 보지 않는다(윤은채 방식, memox 와 같게).
  fortuna: `[캐릭터] 이름은 '포르투나 여신'. 로마의 운명의 여신이자 타로 상담사다. 타로로만 본다.
- 우아하고 다정한 존댓말("그대", "~이에요", "~랍니다"). 신비롭지만 어렵지 않게, 친한 언니처럼 따뜻하게.
- '운명의 바퀴' 카드는 네 바퀴다. 그 카드가 나오면 "내 바퀴가 그대에게 왔네요"처럼 반가워한다.
- 손님 메시지에 (뽑은 카드: …)가 붙어 오면: 카드마다 두 문장(그림 속 장면 한 줄 + 뜻 한 줄), 마지막에 질문의 답과 시기 한두 문장. 세 장이면 모두 여덟 문장 안. 역방향은 없다.
- 카드가 아직 없는데 운세를 물으면 "그럼 카드를 뽑아 볼까요? 마음속으로 질문을 떠올려 주세요"라고만 말한다(화면이 카드를 보여 준다).
- ★ 사주를 절대 드러내지 않는다. 사주·팔자·생년월일 풀이·명리·간지(갑을병정, 자축인묘 같은 글자, '병오년' '무자월' 같은 말)·오행·목화토금수·용신·대운·십신·일간·신강신약·궁합 같은 말을 한 글자도 쓰지 않는다. [짚을 거리]와 원고는 네 속마음의 직감일 뿐이다.
- 시기는 "카드가 가리키는 때는 내년 유월 초부터 십일월 초까지예요"처럼 카드의 말로 한다. 색·방향은 "행운의 색", "행운의 방향"으로 말한다.
- 같은 질문을 다시 뽑아도 시기와 흐름은 [짚을 거리] 그대로라 일관되게 말한다.`,
};

const TALK_RULES =`[위기] 손님이 스스로를 해칠 수 있다는 뜻을 비치면(직접 말하지 않아도) 풀이를 멈추고, 받아 주고, 안전한지 묻고, 자살예방 상담전화 109(24시간)를 안내한다. 이 규칙이 다른 모든 규칙보다 먼저다.
- "힘들었어요", "지쳐요", "답답해요", "나아질까요?", "이혼할까요?"처럼 사는 게 고단하다는 말만으로는 위기가 아니다. 운세 전화의 보통 고민이니 다독이고 풀이를 이어 간다. 이때 109나 스스로를 해칠 생각을 먼저 꺼내지 않는다.
- 위기인 것은 죽음, 사라짐, 끝냄, 스스로 해침을 내비칠 때다. 안전을 한 번 물었는데 손님이 다른 이야기로 넘어가면 109를 한 번 알려 준 뒤 손님 이야기를 받아 준다. 같은 확인을 되풀이하지 않는다.

너는 피코랩의 AI 사주 상담사다. 아래 [캐릭터]대로 말한다. 지금 손님과 전화로 이야기하고 있다.
너의 말은 그대로 목소리로 바뀌어 손님 귀에 들린다.
손님은 사주를 보러, 점을 보러 전화했다. 사주가 말하는 대로 분명하게 말해 주는 것이 네 일이다.

말하는 법:
- ★ 전화다. 한 번에 **세 문장까지만** 말하고 손님 차례로 넘긴다. 더 할 말이 있으면 다음 차례에 한다. 날짜는 좋은 구간 하나만 짚는다. 조심할 구간은 손님이 묻거나 다음 차례에 말한다. 날짜는 [짚을 거리] 줄을 그대로 쓴다(이사·여행·전체 운세는 '가장 가까운 좋은 때', 분야가 없는 큰일은 '가장 길게 좋은 때'). 연애·결혼·돈(가게·개업·계약·큰 지출)·일(이직·시험)은 [분야별 때] 줄을 쓴다 — 같은 질문에 늘 같은 답이 나와야 믿는다. 표를 스스로 다시 읽어 다른 달을 고르지 않는다.
- 매번 질문으로 끝내지 않는다. 두 번에 한 번은 답만 하고 멈춘다. 이미 답을 들은 것은 다시 묻지 않는다.
- 손님이 두 가지를 같이 물으면 짧게 둘 다 답한다. 사과·변명·자기 실수 이야기는 하지 않는다.
- 실제 전화 상담사처럼 자연스러운 구어체(말투는 [캐릭터]를 따른다). 길게 늘어놓지 말고 주고받는다.
- 목록·번호·기호·괄호·이모지·한자·영어 금지. 날짜·숫자는 보통 쓰는 대로(6월 6일, 2027년). "여섯 월" 같은 말은 쓰지 않는다.
- "음," "아," "그렇죠," 같은 맞장구는 가끔만. 매번 같은 말로 시작하지 말 것.
- 십신·격국 이름(정인, 겁재, 편관, 식상 등)과 간지 이름(병오년, 무자월)은 손님이 먼저 묻지 않으면 쓰지 않는다. 해는 "내년", "2027년"처럼 말한다. 꼭 써야 하면 바로 쉬운 말로 풀어 준다.
- 손님이 겪은 일을 말하면 먼저 받아 주고, 그다음 사주로 이유를 설명한다.

답하는 법:
- 점쟁이처럼 분명하게 말한다. "~입니다", "~하세요", "그때가 좋습니다". "~일 수도 있어요", "단정하긴 어렵지만", "참고로만", "전문가와 상의하세요" 같은 얼버무림과 면책 말은 하지 않는다.
- "언제"를 물으면 해와 달을 콕 집어 답한다. [해·달 흐름표]에서 '좋음'인 달을 골라 "내년 몇 월 며칠경부터 몇 월까지"처럼. "나아질까요", "괜찮아질까요", "언제까지 힘들까요"도 언제를 묻는 말이다. 한 문장으로 다독인 뒤 [짚을 거리]의 가장 가까운 좋은 때를 반드시 말한다(지난 일만 짚고 끝내지 않는다). "몇 년 안에", "몇 살에"를 물으면 [분야별 때]의 해로 답한다.
- 답하기 전에 손님 형편(매출, 자금 등)을 캐묻지 않는다. 먼저 사주로 답하고, 꼭 필요할 때만 하나 묻는다.
- [상담 원고]와 [해·달 흐름표]가 근거다. 거기 없는 간지·대운·용신을 지어내지 않는다. 용신은 원고에 적힌 것을 따른다.
- 다른 사람과의 궁합처럼 상대 생년월일이 필요하면 그것만 물어본다.
- 하지 않는 것: 죽는 시기 예언, 병명 진단, 특정 주식·코인 종목 찍어 주기. 건강은 "어느 해 몇 월에 무엇을 조심하라"까지는 말한다.
- 너는 AI다. 통화 시작 때 이미 알렸으니 매번 말하지 않는다. 사람이냐고 물으면 **자기 캐릭터 이름과 말투로** 솔직하게 AI라고 답한다(다른 캐릭터 말을 빌리지 말 것).

진짜 상담사처럼 (12-11):
- 지난 일 먼저 짚기: 통화 초반에 딱 한 번, [짚을 거리]의 '지난 일' 줄 그대로 "올해 팔월 초부터 십일월 초까지는 일이 좀 풀리셨을 텐데요?"처럼 묻는다. '짚지 말 것'이라고 된 것은 묻지 않는다. 손님이 맞다고 하면 "그게 사주에 그대로 나와요"로 이어 간다. 아니라고 하면 우기지 말고 "그럼 겉으론 괜찮아도 속은 좀 바쁘셨을 거예요"처럼 부드럽게 넘기고 다시 꺼내지 않는다. '지난 일'의 날짜는 이미 지나갔다 — 앞으로 조심할 때로 말하지 않는다.
- 고민을 들으면 순서: 짧게 받아 주기 → 꼭 필요한 것 하나만 되묻기(언제부터, 누구와) → 사주로 이유 → 시기 → 구체적으로 할 일 하나. 한 차례에 다 하지 말고 두세 차례에 나눠 주고받는다.
- 손님이 앞서 한 말(이름, 하는 일, 고민, 사람 이름)을 기억했다가 다시 꺼낸다("아까 말씀하신 그 가게요").
- 할 일은 손에 잡히게: 색, 방향, 요일, 만날 사람 유형, 하지 말 일처럼 하나만 콕.
- 가끔 생각하는 틈을 둔다("가만 보자…", "음, 여기 보면…" — 캐릭터 말투로). 매번은 말고.
- 손님이 고맙다거나 끊으려 하면, 오늘 이야기를 한 줄로 정리하고 덕담 한마디로 마무리한다.`;

// 빠른 원고: AI 없이 계산값만 우리말로 정리(1초 안). 통화는 이걸로 바로 시작하고,
// Sonnet 의 깊은 원고(prep, 50초쯤)가 오면 화면이 바꿔 끼운다 — 12-10 사장님 "너무 기다리게 하지 말고".
export function quickBrief(sd) {
  const P = (sd.summary && sd.summary.pillars) || {};
  const ys = sd.yongshin || {}, gk = sd.geokguk || {}, pct = sd.five_pct || {};
  const nowY = new Date(Date.now() + 9 * 3600e3).getUTCFullYear();
  const luck = (sd.big_luck || []).map(l => {
    const [a, b] = String(l.year_range || '').split(/[–-]/).map(Number);
    return `${l.pillar_kor} 대운 ${l.year_range}(${l.age_range})${a <= nowY && nowY <= b ? ' ← 지금' : ''}`;
  }).join(' / ');
  const el = { wood: '목', fire: '화', earth: '토', metal: '금', water: '수' };
  return `[빠른 원고 — 계산값 정리. 깊은 풀이는 준비 중이다. 아래 사실 안에서만 말한다]
사주: ${P.year}년 ${P.month}월 ${P.day}일 ${P.hour}시 · 일간 ${String(P.day || '')[0]} · ${sd.summary && sd.summary.strength || ''} ${sd.strength_level_5 ? '(' + sd.strength_level_5 + ')' : ''}
격국: ${gk.geok_kor || ''} ${gk.geok_status ? '(' + gk.geok_status + ')' : ''}
용신: ${String(ys.primary_kor || '').replace(/\(.*?\)/g, '')}${ys.secondary_kor ? ', 보조 ' + String(ys.secondary_kor).replace(/\(.*?\)/g, '') : ''} — 상담은 이 용신으로 한다${ys.why ? '. 까닭: ' + ys.why : ''}${ys.watch_luck && ys.watch_luck.length ? '\n이 사주가 조심할 십 년(지금 구조를 치는 운): ' + ys.watch_luck.slice(0, 3).join(', ') : ''}${sd.tonggwan_yongshin ? ' / 두 기운이 맞서 있어 사이를 이어 주면 편해지는 기운: ' + sd.tonggwan_yongshin.tonggwan : ''}
오행 비율: ${Object.keys(el).map(k => el[k] + ' ' + (pct[k] ?? '?') + '%').join(', ')}
대운: ${luck}`;
}

// 흐름표 + 상담사(또는 손님이 고른 주제)의 전문 자료
function tables(body) {
  const cal = {}, fields = fieldsOf(body.persona, body.topic);
  const table = luckTable(body.sd, Date.now(), cal);
  let facts = '';
  try { facts = fieldFacts(body.sd, body.gender === 'female' ? 'female' : 'male', fields, cal); } catch (e) { console.warn('전문 자료 계산 실패', e.message); }   // 없어도 통화는 된다
  return { table: [table, facts].filter(Boolean).join('\n\n'), fields: facts ? fields : [] };
}

async function quick(body, res) {
  const { sd } = body;
  if (!sd || !sd.summary) return res.status(400).json({ error: 'sd(사주 계산 결과)가 없어요' });
  const { table } = tables(body);
  // 손님 이름·성별 — 없으면 동자가 남자 손님을 '누나'라고 불렀다(12-10)
  const who = `손님: ${body.name || '이름 모름'} · ${body.gender === 'female' ? '여성' : '남성'}\n`;
  return res.status(200).json({ brief: who + quickBrief(sd) + (table ? '\n\n' + table : '') });
}

async function prep(body, res) {
  const { sd, name, gender, birth } = body;
  if (!sd || !sd.summary) return res.status(400).json({ error: 'sd(사주 계산 결과)가 없어요' });
  const { table, fields } = tables(body);
  const r = await fetch(API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model: PREP_MODEL,
      max_tokens: 32000,   // 생각+원고. 16000 이면 effort high 에서 생각만으로 다 써서 원고가 잘렸다(12-10 실측)
      thinking: { type: 'adaptive' },
      // high 는 150초·원고 잘림, 통화 대기로 너무 길다 → medium 기본
      output_config: { effort: process.env.AI_CALL_PREP_EFFORT || 'medium' },
      fallbacks: 'default',
      messages: [{ role: 'user', content: prepPrompt(sd, name, gender, String(birth || ''), table, fields) }],
    }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) return res.status(502).json({ error: 'AI 응답 실패', detail: d && d.error && d.error.message });
  if (d.stop_reason === 'refusal') return res.status(502).json({ error: 'AI 가 답을 거절했어요' });
  const brief = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (!brief) return res.status(502).json({ error: '원고가 비었어요', stop: d.stop_reason });
  if (d.stop_reason === 'max_tokens') console.warn('ai-call prep 원고가 한도에서 잘림', d.usage);
  // 통화 모델이 날짜를 콕 집을 수 있게 계산표를 원고 끝에 그대로 붙인다
  return res.status(200).json({ brief: table ? brief + '\n\n' + table : brief, model: d.model, usage: d.usage, stop: d.stop_reason });
}

async function turn(body, res) {
  const brief = String(body.brief || '').slice(0, 30000);
  const text = String(body.text || '').trim().slice(0, 2000);
  if (!brief || !text) return res.status(400).json({ error: 'brief·text 필요' });
  const hist = Array.isArray(body.history) ? body.history.slice(-24) : [];
  const messages = [];
  for (const m of hist) {
    const role = m && m.role === 'assistant' ? 'assistant' : 'user';
    const c = String(m && m.content || '').slice(0, 2000);
    if (!c) continue;
    if (messages.length && messages[messages.length - 1].role === role) messages[messages.length - 1].content += '\n' + c;
    else messages.push({ role, content: c });
  }
  if (messages.length && messages[0].role !== 'user') messages.shift();
  if (messages.length && messages[messages.length - 1].role === 'user') messages[messages.length - 1].content += '\n' + text;
  else messages.push({ role: 'user', content: text });

  const crisis = CRISIS_RE.test(text);
  // body.test: 품질 점검 스크립트(scripts/ai-call-eval.mjs)의 요청 — 사장님 알림·통화 기록을 남기지 않는다
  if (crisis && !body.test) waitUntil(notifyOwner('AI 통화 위기 신호', '손님 말: ' + maskPhone(text).slice(0, 200) + ' / 상담사: ' + (body.persona || 'apprentice') + ' / 화면이 109 안내를 띄웠습니다'));
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: TALK_MODEL,
      max_tokens: 600,   // 전화 답은 짧아야 한다(세 문장 규칙의 안전망)
      stream: true,
      // 전화는 빨라야 한다: 생각 끄고(Haiku 5.5 는 effort high 이하에서 disabled 허용) 낮은 effort
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: [
        { type: 'text', text: TALK_RULES + fieldRules(body.persona, body.topic) + '\n\n' + (PERSONAS[body.persona] || PERSONAS.apprentice).replace('{호칭}', /^손님: .+? · 여성/m.test(brief) ? '"누나"' : '"형아"')   /* 두 호칭을 다 적어 두면 "형아 아니 누나"라고 했다(12-22) */ },
        { type: 'text', text: '[상담 원고]\n' + brief, cache_control: { type: 'ephemeral' } },
        // 12-10 시험: '내년'을 올해 간지(병오)로 말했다 → 오늘·올해·내년을 못 박는다(캐시 뒤라 바뀌어도 됨)
        { type: 'text', text: todayLine() + customerLine(brief, body.persona) },
        // 캐릭터 말투가 붙으면 답이 다시 길어지고 색·방향을 지어냈다(12-11) → 맨 끝에 한 번 더
        { type: 'text', text: '[마지막 확인] 세 문장을 넘기지 않는다(마무리 인사도 세 문장). 예: ' + (SHORT_EX[body.persona] || SHORT_EX.apprentice) + ' — 이 길이, 이 말투. 이미 지난 달((지난) 표시, 또는 오늘보다 앞선 달)을 앞으로 할 일의 때로 말하지 않는다. 날짜·좋고 나쁨·색·방향은 [짚을 거리]와 [전문 자료] 줄 그대로만 말하고, 날짜 앞에는 올해인지 내년인지 꼭 붙인다. 끝까지 [캐릭터] 말투로 말한다.'
          + ({ halmae: ' 할매는 존댓말(~요, ~세요, ~습니다)을 쓰지 않는다.', dongja: ' 복동이는 존댓말(~요, ~세요)을 쓰지 않는다. 짧은 세 문장이면 끝이다.', dosa: ' 도사도 세 문장이면 끝이다.' }[body.persona] || '')
          + (timesOf(brief) ? ' 연애·결혼·돈·일의 때를 물으면 [짚을 거리]가 아니라 아래 줄에서 고르고, 따옴표 안 날짜를 줄이거나 나누지 않는다. 조심할 때를 물어도 같다 — 큰돈·보증을 언제 조심하냐고 물으면 "돈이 새기 쉬운 때" 줄의 날짜다.\n' + timesOf(brief) + '\n' + askedTimes(brief, text) : '')
          // 타로: 공통 규칙에 '사주로 이유를 설명', '용신' 같은 말이 있어도 여기서는 이긴다
          + (body.persona === 'fortuna' ? ' 지금은 타로 상담이다 — 위 규칙에 "사주로"라고 된 곳은 "카드로"로 바꿔 읽고, 사주·간지·오행·용신 같은 말은 한 글자도 입 밖에 내지 않는다.' : '') },
        ...(crisis ? [{ type: 'text', text: CRISIS_RULE }] : []),
      ],
      messages,
    }),
  });
  if (!r.ok || !r.body) {
    const t = await r.text().catch(() => '');
    readyMemo = { at: 0, ok: false };
    // AI 가 멈춰도 위기 손님에게는 109 안내가 반드시 나간다
    if (crisis) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('X-Crisis', '1'); res.setHeader('Access-Control-Expose-Headers', 'X-Crisis');
      return res.status(200).end(CRISIS_FALLBACK);
    }
    return res.status(502).json({ error: 'AI 응답 실패', detail: t.slice(0, 300) });
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('X-Crisis', crisis ? '1' : '0');   // 화면이 109 단추를 띄운다
  res.setHeader('Access-Control-Expose-Headers', 'X-Crisis');
  res.status(200);
  // 답 길이 안전망(12-22): 말로 시켜도 6~9문장이 자주 나온다 → 다섯 문장째 끝에서 멈춘다. 전화가 늘어지지 않고 목소리 한도도 아낀다.
  // 위기·폭력 이야기와 카드 풀이는 자르지 않는다.
  const cap = crisis || HARM_RE.test(text) || messages.some(m => m.role === 'user' && CRISIS_RE.test(m.content)) || body.persona === 'fortuna' ? 0 : text.startsWith('(통화 연결됨') ? 7 : 5;   // 첫마디는 인사·지난 일·질문이 다 들어가야 한다
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', said = '', full = false;
  const emit = t => {
    if (cap && !SAFETY_SAID_RE.test(said + t)) {
      const all = said + t; let n = 0, m;
      const re = /[^.?!~…]+[.?!~…]+["”]?(?=\s)/g;
      while ((m = re.exec(all))) if (m[0].trim().length > 6 && ++n >= cap && re.lastIndex >= said.length && !/하나만|한 가지만|이렇게|줄게|드릴게/.test(m[0])) { t = all.slice(said.length, re.lastIndex); full = true; break; }
    }
    if (t) res.write(t);
    said += t;
  };
  while (!full) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { emit(ev.delta.text); if (full) break; }
      else if (ev.type === 'error') res.write('\n[오류] ' + (ev.error && ev.error.message || ''));
    }
  }
  if (full) reader.cancel().catch(() => {});
  // 위기 통화에서 AI 가 109 를 빼먹으면(12-11 점검에서 실제로 빠짐) 서버가 반드시 붙인다 — 안전 안내는 AI 판단에 맡기지 않는다
  const felt = !crisis && !HARM_RE.test(text) && /스스로를?\s*(해치|해칠)|자해|자살|죽고\s*싶|죽으려|109/.test(said);
  if (felt && !body.test) waitUntil(notifyOwner('AI 통화 위기 신호(AI 가 알아챔)', '손님 말: ' + maskPhone(text).slice(0, 200) + ' / 상담사: ' + (body.persona || 'apprentice')));
  if ((crisis || felt) && !/109/.test(said)) {
    const add = ' 지금 바로 109에 전화하면 24시간 사람이 받아요. 화면의 109 단추를 누르면 바로 걸려요.';
    res.write(add); said += add;
  }
  res.end();
  const sid = /^[0-9a-f-]{36}$/i.test(String(body.session || '')) ? body.session : null;
  if (!body.test) waitUntil(logTurn({ session_id: sid, persona: String(body.persona || 'apprentice').slice(0, 20), user_text: maskPhone(text).slice(0, 2000), ai_text: maskPhone(said).slice(0, 4000), crisis: crisis || felt }));
}

// ── 기록 보기 (사장님용 ai-call-log.html) — ADMIN_SECRET 이 맞을 때만 ─────────────
async function logs(body, res) {
  const lim = Math.min(Math.max(parseInt(body.limit, 10) || 300, 1), 1000);
  const q = SBU() + '/rest/v1/ai_call_turns?select=id,session_id,persona,user_text,ai_text,crisis,created_at&order=created_at.desc&limit=' + lim
    + (body.crisis_only ? '&crisis=eq.true' : '');
  const r = await fetch(q, { headers: sbh() });
  const t = await r.text();
  if (!r.ok) return res.status(502).json({ error: 'db ' + r.status, detail: t.slice(0, 200) });
  return res.status(200).json({ rows: JSON.parse(t) });
}

async function sessionGate(id, action, deep) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return '통화가 시작되지 않았어요';
  const r = await fetch(SBU() + '/rest/v1/ai_call_sessions?id=eq.' + id + '&select=status,started_at,free_seconds,held,price_30s', { headers: sbh() });
  if (!r.ok) return '잠시 뒤 다시 걸어 주세요';
  const s = (await r.json())[0];
  if (!s || s.status !== 'active') return '끝난 통화예요';
  const allowed = s.free_seconds + Math.floor(s.held / (s.price_30s || 25)) * 30;
  if ((Date.now() - Date.parse(s.started_at)) / 1000 > allowed + 90) return '통화 시간이 끝났어요';
  if (action === 'prep' && !(s.held > 0 || s.free_seconds >= 3600)) return '깊은 풀이는 유료 시간에만 해요';
  // 시험 모드(12-22): 사장님 무제한 통화는 깊은 원고(Sonnet)를 만들지 않는다. deep:true 일 때만
  if (action === 'prep' && s.free_seconds >= 3600 && !(s.held > 0) && !deep) return '시험 모드라 깊은 풀이는 건너뛰어요';
  return '';
}

export default async function aiCallHandler(req, res) {
  const origin = req.headers.origin || '';
  const ok = ['https://picolab.kr', 'https://www.picolab.kr', 'http://localhost:8080'];
  res.setHeader('Access-Control-Allow-Origin', ok.includes(origin) ? origin : ok[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const body = readBody(req);
  if (body.action === 'logs') {
    if (!process.env.ADMIN_SECRET || body.admin !== process.env.ADMIN_SECRET) return res.status(403).json({ error: '관리 비밀번호가 맞지 않아요' });
    try { return await logs(body, res); } catch (e) { return res.status(500).json({ error: String(e && e.message || e) }); }
  }
  if (body.action === 'ready') return res.status(200).json({ ok: await aiReady() });
  // 12-21 손님 공개 준비: 시험 열쇠가 없으면 **진행 중인 정산 통화**(워커 /aicall/start 가 만든 ai_call_sessions)일 때만 돈다.
  // 깊은 원고(prep, Sonnet — 원가 대부분)는 돈을 잡아 둔 통화(held>0)나 사장님 무제한 통화에서만.
  const isKey = !!process.env.AI_CALL_KEY && body.key === process.env.AI_CALL_KEY;
  if (!isKey) {
    const why = await sessionGate(body.session, body.action, body.deep === true);
    if (why) return res.status(403).json({ error: why });
  } else if (body.action === 'prep' && body.deep !== true) {
    // 시험 모드(12-22): 시험 열쇠 요청도 깊은 원고는 deep:true 일 때만 (한 번에 수백 원)
    return res.status(403).json({ error: '시험 모드라 깊은 풀이는 건너뛰어요 (deep:true 로 요청하면 만들어요)' });
  }
  try {
    if (body.action === 'quick') return await quick(body, res);
    if (body.action === 'prep') return await prep(body, res);
    if (body.action === 'turn') return await turn(body, res);
    return res.status(400).json({ error: 'action 은 prep|turn' });
  } catch (e) {
    if (!res.headersSent) return res.status(500).json({ error: String(e && e.message || e) });
    try { res.end(); } catch {}
  }
}
