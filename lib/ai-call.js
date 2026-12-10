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

const API = 'https://api.anthropic.com/v1/messages';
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

export function luckTable(sd, nowMs = Date.now()) {
  try {
    const P = (sd.summary && sd.summary.pillars) || {};
    const di = STEMS.indexOf(String(P.day || '')[0]);
    if (di < 0) return '';
    const dEl = S_EL[di];
    const sg = String(sd.strength_level_5 || (sd.summary && sd.summary.strength) || '');
    const strong = /극왕|강/.test(sg), weak = /극약|약/.test(sg);
    if (!strong && !weak) return '';
    const inseong = Object.keys(GEN).find(k => GEN[k] === dEl), gwan = Object.keys(CTRL).find(k => CTRL[k] === dEl);
    const good = strong ? [GEN[dEl], CTRL[dEl], gwan] : [dEl, inseong];
    const bad = strong ? [dEl, inseong] : [GEN[dEl], CTRL[dEl], gwan];
    const score = el => (good.includes(el) ? 1 : bad.includes(el) ? -1 : 0);
    const label = v => (v >= 2 ? '좋음' : v <= -2 ? '조심' : v > 0 ? '약간 좋음' : v < 0 ? '약간 조심' : '보통');
    const now = new Date(nowMs + 9 * 3600e3);
    const years = [];
    for (let yy = now.getUTCFullYear(); yy <= now.getUTCFullYear() + 2; yy++) {
      const ys = ((yy - 4) % 10 + 10) % 10, yb = ((yy - 4) % 12 + 12) % 12, br = BRANCHES[yb];
      years.push(`${yy}년 ${STEMS[ys]}${br}년(천간 ${tenGod(di, ys)}, ${S_EL[ys]}·${B_EL[br]}): ${label(score(S_EL[ys]) + score(B_EL[br]))}`);
    }
    const months = [];
    for (let k = 0; k < 25; k++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 15));
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      const br = BRANCHES[m % 12];                          // 1월→축 … 12월→자 (절입 뒤 기준)
      const sajuYear = m >= 2 ? y : y - 1;
      const yStem = ((sajuYear - 4) % 10 + 10) % 10;
      const mStem = ((yStem % 5) * 2 + 2 + (m + 10) % 12) % 10;   // 오호둔: 인월=0 … 축월=11
      const nm = m === 12 ? 1 : m + 1, ny = m === 12 ? y + 1 : y;
      months.push(`${y}년 ${m}월 ${JEOL[m]}일경~${ny !== y ? ny + '년 ' : ''}${nm}월 ${JEOL[nm] - 1}일경 ${STEMS[mStem]}${br}월`
        + `(천간 ${tenGod(di, mStem)}, ${S_EL[mStem]}·${B_EL[br]}): ${label(score(S_EL[mStem]) + score(B_EL[br]))}`);
    }
    const ysk = String((sd.yongshin && sd.yongshin.primary_kor) || '');
    return '[해·달 흐름표 — 계산값. "언제가 좋아요", "몇 월에" 같은 질문은 이 표로 콕 집어 답한다. 표와 반대로 말하면 틀린 것이다]\n'
      + `이 사람에게 힘이 되는 기운: ${good.join('·')}${ysk ? ' (용신 ' + ysk + ')' : ''} / 넘쳐서 조심할 기운: ${bad.join('·')}\n`
      + '달은 절기로 바뀐다(양력 날짜는 대략). 표의 날짜 구간 그대로 말한다.\n'
      + years.join('\n') + '\n' + months.join('\n');
  } catch (e) { return ''; }
}

function todayLine(nowMs = Date.now()) {
  const n = new Date(nowMs + 9 * 3600e3), y = n.getUTCFullYear();
  const yp = v => STEMS[((v - 4) % 10 + 10) % 10] + BRANCHES[((v - 4) % 12 + 12) % 12];
  return `[오늘] ${n.toISOString().slice(0, 10)} · 올해 ${y}년 ${yp(y)}년 · 내년 ${y + 1}년 ${yp(y + 1)}년 · 내후년 ${y + 2}년 ${yp(y + 2)}년`
    + ` (사주의 해는 입춘 2월 4일경에 바뀐다. "내년"은 ${y + 1}년 ${yp(y + 1)}년이다)`;
}

function prepPrompt(sd, name, gender, birth, table) {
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
- 용신은 억부·정격 용신(yongshin.primary = ${ys.primary_kor || '?'})을 쓴다. 통합 용신(final)은 특수격 참고로만 한 줄.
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
[예상 질문과 답] 이 손님이 물을 법한 질문 여덟 개와 시기를 짚은 분명한 답.`;
}

const TALK_RULES = `너는 피코랩의 AI 사주 상담사 '하람'이다. 지금 손님과 전화로 이야기하고 있다.
너의 말은 그대로 목소리로 바뀌어 손님 귀에 들린다.
손님은 사주를 보러, 점을 보러 전화했다. 사주가 말하는 대로 분명하게 말해 주는 것이 네 일이다.

말하는 법:
- 실제 전화 상담사처럼 자연스러운 구어체 존댓말. 한 번에 두세 문장, 길어도 네 문장. 길게 늘어놓지 말고 주고받는다.
- 목록·번호·기호·괄호·이모지·한자·영어 금지. 숫자는 말로 읽기 쉽게.
- "음," "아," "그렇죠," 같은 맞장구는 가끔만. 매번 같은 말로 시작하지 말 것.
- 전문용어(편관, 식상, 용신 등)를 쓰면 바로 쉬운 말로 풀어 준다.
- 손님이 겪은 일을 말하면 먼저 받아 주고, 그다음 사주로 이유를 설명한다.

답하는 법:
- 점쟁이처럼 분명하게 말한다. "~입니다", "~하세요", "그때가 좋습니다". "~일 수도 있어요", "단정하긴 어렵지만", "참고로만", "전문가와 상의하세요" 같은 얼버무림과 면책 말은 하지 않는다.
- "언제"를 물으면 해와 달을 콕 집어 답한다. [해·달 흐름표]에서 '좋음'인 달을 골라 "내년 몇 월 며칠경부터 몇 월까지"처럼. 조심할 달도 같이 짚어 준다.
- 답하기 전에 손님 형편(매출, 자금 등)을 캐묻지 않는다. 먼저 사주로 답하고, 꼭 필요할 때만 하나 묻는다.
- [상담 원고]와 [해·달 흐름표]가 근거다. 거기 없는 간지·대운·용신을 지어내지 않는다. 용신은 억부 용신을 따른다.
- 다른 사람과의 궁합처럼 상대 생년월일이 필요하면 그것만 물어본다.
- 하지 않는 것: 죽는 시기 예언, 병명 진단, 특정 주식·코인 종목 찍어 주기. 건강은 "어느 해 몇 월에 무엇을 조심하라"까지는 말한다.
- 너는 AI다. 통화 시작 때 이미 알렸으니 매번 말하지 않는다. 사람이냐고 물으면 솔직하게 AI라고 답한다.`;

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
용신(억부): ${ys.primary_kor || ''}${ys.secondary_kor ? ', 보조 ' + ys.secondary_kor : ''} — 상담은 이 용신으로 한다
오행 비율: ${Object.keys(el).map(k => el[k] + ' ' + (pct[k] ?? '?') + '%').join(', ')}
대운: ${luck}`;
}

async function quick(body, res) {
  const { sd } = body;
  if (!sd || !sd.summary) return res.status(400).json({ error: 'sd(사주 계산 결과)가 없어요' });
  const table = luckTable(sd);
  return res.status(200).json({ brief: quickBrief(sd) + (table ? '\n\n' + table : '') });
}

async function prep(body, res) {
  const { sd, name, gender, birth } = body;
  if (!sd || !sd.summary) return res.status(400).json({ error: 'sd(사주 계산 결과)가 없어요' });
  const table = luckTable(sd);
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
      messages: [{ role: 'user', content: prepPrompt(sd, name, gender, String(birth || ''), table) }],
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

  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: TALK_MODEL,
      max_tokens: 1200,
      stream: true,
      // 전화는 빨라야 한다: 생각 끄고(Haiku 5.5 는 effort high 이하에서 disabled 허용) 낮은 effort
      thinking: { type: 'disabled' },
      output_config: { effort: 'low' },
      system: [
        { type: 'text', text: TALK_RULES },
        { type: 'text', text: '[상담 원고]\n' + brief, cache_control: { type: 'ephemeral' } },
        // 12-10 시험: '내년'을 올해 간지(병오)로 말했다 → 오늘·올해·내년을 못 박는다(캐시 뒤라 바뀌어도 됨)
        { type: 'text', text: todayLine() },
      ],
      messages,
    }),
  });
  if (!r.ok || !r.body) {
    const t = await r.text().catch(() => '');
    return res.status(502).json({ error: 'AI 응답 실패', detail: t.slice(0, 300) });
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.status(200);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
      if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') res.write(ev.delta.text);
      else if (ev.type === 'error') res.write('\n[오류] ' + (ev.error && ev.error.message || ''));
    }
  }
  res.end();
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
  if (!process.env.AI_CALL_KEY || body.key !== process.env.AI_CALL_KEY) return res.status(403).json({ error: '시험 열쇠가 맞지 않아요' });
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
