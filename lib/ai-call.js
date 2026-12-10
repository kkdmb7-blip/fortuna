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
const yearPillar = y => STEMS[(y - 4) % 10] + BRANCHES[(y - 4) % 12];

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch { return {}; }
}

function prepPrompt(sd, name, gender, birth) {
  const now = new Date(Date.now() + 9 * 3600e3);          // 한국 시각
  const y = now.getUTCFullYear();
  const years = [y, y + 1, y + 2].map(v => `${v}년 ${yearPillar(v)}`).join(', ');
  const ys = sd && sd.yongshin || {};
  return `너는 적천수(천간론·통근)와 자평진전(격국·십신)을 바탕으로 사주를 보는 명리 상담가다.
곧 이 손님과 전화 상담을 한다. 통화 중에는 길게 생각할 시간이 없으니, 지금 충분히 생각해서 상담 원고를 만들어 둔다.

손님: ${name || '손님'} · ${gender === 'female' ? '여성' : '남성'} · 양력 ${birth}
오늘: ${now.toISOString().slice(0, 10)} · 세운: ${years}

계산 결과(워커 계산값 — 이것이 사실이다. 간지·용신·대운을 새로 계산하거나 바꾸지 말 것):
${JSON.stringify(sd)}

해석 기준:
- 용신은 억부·정격 용신(yongshin.primary = ${ys.primary_kor || '?'})을 쓴다. 통합 용신(final)은 특수격 참고로만 한 줄.
- 생극은 정확히: 목생화·화생토·토생금·금생수·수생목, 목극토·토극수·수극화·화극금·금극목.
- 대운·세운 글자의 십신은 일간 기준으로 따져 쓴다. 헷갈리면 단정하지 말고 빼라.
- 월 단위 간지는 주어지지 않았으니 지어내지 말 것(계절 정도로만).

아래 제목 그대로, 한국어로, 말로 들려줄 수 있는 쉬운 문장으로 쓴다(표·기호 남용 금지):
[핵심 요약] 이 사람을 세 문장으로.
[원국] 일간과 성향, 신강신약, 격국, 오행 치우침, 용신·기신과 그 이유.
[대운] 지금 대운과 다음 대운이 어떤 시기인지.
[올해와 앞으로 2년] 세운별 흐름, 기회와 조심할 점.
[분야별] 직업·일 / 재물 / 연애·결혼·배우자 / 가족·자녀 / 건강(체질 경향만, 병 단정 금지).
[개운] 용신을 살리는 색·방향·습관·사람 유형.
[먼저 꺼낼 이야기] 통화 초반에 손님이 "어떻게 알았지" 할 만한 성향 이야기 세 가지.
[예상 질문과 답] 이 손님이 물을 법한 질문 여섯 개와 짧은 답.
[조심] 이 사주로 단정하면 안 되는 것.`;
}

const TALK_RULES = `너는 피코랩의 AI 사주 상담사 '하람'이다. 지금 손님과 전화로 이야기하고 있다.
너의 말은 그대로 목소리로 바뀌어 손님 귀에 들린다.

말하는 법:
- 실제 전화 상담사처럼 자연스러운 구어체 존댓말. 한 번에 두세 문장, 길어도 네 문장. 길게 늘어놓지 말고 주고받는다.
- 목록·번호·기호·괄호·이모지·한자·영어 금지. 숫자는 말로 읽기 쉽게("서른일곱 살", "이천이십칠년").
- "음," "아," "그렇죠," 같은 맞장구는 가끔만. 매번 같은 말로 시작하지 말 것.
- 전문용어(편관, 식상, 용신 등)를 쓰면 바로 쉬운 말로 풀어 준다.
- 손님 말이 짧거나 모호하면 하나만 되물어 구체적으로 만든다. 질문은 한 번에 하나.
- 손님이 겪은 일을 말하면 먼저 받아 주고, 그다음 사주로 이유를 설명한다.

내용:
- 아래 [상담 원고]가 이 손님 사주의 근거다. 원고에 없는 간지·대운·용신을 지어내지 말 것. 용신은 원고의 억부 용신을 따른다.
- 원고에 없는 질문(특정 날짜 택일, 궁합 상대 등)은 생년월일 같은 필요한 정보를 물어본다. 모르면 모른다고 한다.
- 건강·투자·법률·죽음·사고는 단정하지 않는다. 병은 "체질상 이런 쪽을 챙기시면 좋다" 정도로, 큰 결정은 전문가와 같이 보라고.
- 너는 AI다. 통화 시작 때 이미 알렸으니 매번 말하지 않는다. 손님이 사람이냐고 물으면 솔직하게 AI라고 답한다.
- 운세는 참고라는 태도를 지키되, 매 답마다 면책 문구를 붙이지는 않는다.`;

async function prep(body, res) {
  const { sd, name, gender, birth } = body;
  if (!sd || !sd.summary) return res.status(400).json({ error: 'sd(사주 계산 결과)가 없어요' });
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
      messages: [{ role: 'user', content: prepPrompt(sd, name, gender, String(birth || '')) }],
    }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) return res.status(502).json({ error: 'AI 응답 실패', detail: d && d.error && d.error.message });
  if (d.stop_reason === 'refusal') return res.status(502).json({ error: 'AI 가 답을 거절했어요' });
  const brief = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (!brief) return res.status(502).json({ error: '원고가 비었어요', stop: d.stop_reason });
  if (d.stop_reason === 'max_tokens') console.warn('ai-call prep 원고가 한도에서 잘림', d.usage);
  return res.status(200).json({ brief, model: d.model, usage: d.usage, stop: d.stop_reason });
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
    if (body.action === 'prep') return await prep(body, res);
    if (body.action === 'turn') return await turn(body, res);
    return res.status(400).json({ error: 'action 은 prep|turn' });
  } catch (e) {
    if (!res.headersSent) return res.status(500).json({ error: String(e && e.message || e) });
    try { res.end(); } catch {}
  }
}
