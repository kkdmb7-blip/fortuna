// fortuna-silk.vercel.app/api/save-context
// 카카오 유저 user_context 누적 저장 (서비스 키 사용, RLS 우회)

const SB_URL = 'https://ymghmfkqctckxxysxkvy.supabase.co';

const ALLOWED_ORIGINS = [
  'https://kkdmb7-blip.github.io',
  'https://picolab.kr',
  'https://www.picolab.kr',
  'http://localhost:3000'
];

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  // fallback 을 와일드카드 → 첫 화이트리스트로. 비-허용 origin 은 브라우저가 자동 차단.
  const allowOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const SB_KEY = process.env.SB_SERVICE_KEY;
  if (!SB_KEY) return res.status(500).json({ error: 'Server config error' });

  // GET: 유저 맥락 조회
  if (req.method === 'GET') {
    const user_id = req.query.user_id;
    if (!user_id) return res.status(400).json({ error: 'user_id required' });
    try {
      const resp = await fetch(`${SB_URL}/rest/v1/user_context?user_id=eq.${encodeURIComponent(user_id)}&limit=1`, {
        headers: { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}` }
      });
      const data = await resp.json();
      return res.status(200).json({ data: data[0] || null });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // POST {action:'reflect', user_id}: 쌓인 기억으로 '이 분의 경향'(결론) 만들기. 함수 개수 한도라 여기 둔다.
  if (req.body && req.body.action === 'reflect') return reflect(req, res, SB_KEY);

  const { user_id, people, situations, concerns, last_topics, emotion_pattern, memory_meta } = req.body;
  if (!user_id) return res.status(400).json({ error: 'user_id required' });

  try {
    const resp = await fetch(`${SB_URL}/rest/v1/user_context`, {
      method: 'POST',
      headers: {
        'apikey': SB_KEY,
        'Authorization': `Bearer ${SB_KEY}`,
        'Content-Type': 'application/json',
        'Prefer': 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify({
        user_id,
        people: people || [],
        situations: situations || [],
        concerns: concerns || [],
        last_topics: last_topics || [],
        emotion_pattern: emotion_pattern || '',
        // 기억마다 마지막으로 말한 날 (2026-12-09). 옛 앱은 안 보내니 그땐 칸을 건드리지 않는다
        ...(memory_meta && typeof memory_meta === 'object' ? { memory_meta } : {}),
        updated_at: Date.now()
      })
    });
    if (!resp.ok) {
      const err = await resp.text();
      return res.status(500).json({ error: err });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}

// ── 결론(insights) 만들기 (2026-12-21) ─────────────────────────
// 사실(사람·걱정)과 겪은 일(상황·날짜·끝난 일)을 모아, 여러 대화에 걸쳐 보이는 경향을 1~5개 문장으로.
// 손님당 하루 한 번만 (누가 user_id 만 바꿔 불러도 AI 비용이 새지 않게). 데이터는 서버가 DB 에서 직접 읽는다.
const REFLECT_MODEL = process.env.REFLECT_MODEL || 'claude-haiku-5-5';
const kstDate = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

async function reflect(req, res, SB_KEY) {
  const user_id = req.body.user_id;
  if (!user_id || typeof user_id !== 'string') return res.status(400).json({ error: 'user_id required' });
  const ANTHROPIC_KEY = process.env.ANTHROPIC_KEY;
  if (!ANTHROPIC_KEY) return res.status(500).json({ error: 'Server config error' });
  const H = { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}` };
  try {
    const r = await fetch(`${SB_URL}/rest/v1/user_context?user_id=eq.${encodeURIComponent(user_id)}&limit=1`, { headers: H });
    if (!r.ok) return res.status(500).json({ error: 'read ' + r.status });
    const row = (await r.json())[0];
    if (!row) return res.status(200).json({ skipped: 'no_context' });
    const today = kstDate();
    const prev = row.insights && typeof row.insights === 'object' ? row.insights : null;
    if (prev && prev.at === today) return res.status(200).json({ skipped: 'today', insights: prev });

    const meta = row.memory_meta || {}, seen = meta.seen || {}, closed = meta.closed || {};
    const sit = (row.situations || []).map(s => `${s} (마지막 언급 ${seen[s] || '날짜 모름'}${closed[s] ? ', 끝남' : ''})`);
    const people = (row.people || []).map(p => p && p.name ? p.name + (p.relation ? '/' + p.relation : '') : '').filter(Boolean);
    const concerns = row.concerns || [];
    if (sit.length + concerns.length < 3) return res.status(200).json({ skipped: 'too_little' });
    const prevItems = prev && Array.isArray(prev.items) ? prev.items : [];

    const prompt = `운세 상담 앱 손님 한 명의 지난 대화 기록이다. 여러 대화에 걸쳐 반복해서 보이는 이 사람의 경향(고민하는 방식, 반복되는 걱정, 결정할 때의 모습)을 짧은 문장으로 정리하라.

[상황]
${sit.join('\n') || '없음'}
[걱정 키워드(오래된 것부터)]
${concerns.join(', ') || '없음'}
[언급한 사람]
${people.join(', ') || '없음'}
[지난번에 정리한 경향]
${prevItems.map(i => '- ' + i.text).join('\n') || '없음'}

규칙:
- 최대 5개. 두 가지 이상의 상황·걱정에서 보이는 것만. 한 번 나온 일은 경향이 아니다.
- 지난번 경향이 여전히 맞으면 그대로 두고, 맞지 않으면 고치거나 뺀다.
- 사주·운세 해석, 성격 유형 이름, 병명·진단(우울증 등)은 쓰지 않는다. 관찰한 모습만 쓴다.
- 문장마다 40자 안쪽, "~하는 편" 처럼 단정하지 않게.
- basis 에는 근거가 된 상황·걱정을 2~3개 짧게.
- 경향이 안 보이면 빈 배열.
JSON 배열만 출력: [{"text":"...","basis":["...","..."]}]`;

    const ar = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: REFLECT_MODEL,
        max_tokens: 2500,
        ...(REFLECT_MODEL.startsWith('claude-haiku-5') ? { output_config: { effort: 'low' } } : {}),
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!ar.ok) { const t = await ar.text(); console.error('[reflect claude]', ar.status, t); return res.status(500).json({ error: 'claude ' + ar.status }); }
    const ad = await ar.json();
    const text = (ad.content || []).filter(b => b && b.type === 'text').map(b => b.text).join('');
    const m = text.match(/\[[\s\S]*\]/);
    let items;
    try { items = JSON.parse(m ? m[0] : 'x'); } catch (e) { console.error('[reflect parse]', text.slice(0, 300)); return res.status(500).json({ error: 'parse' }); }
    if (!Array.isArray(items)) return res.status(500).json({ error: 'parse' });
    items = items.filter(i => i && typeof i.text === 'string' && i.text.trim()).slice(0, 5).map(i => ({
      text: i.text.trim().slice(0, 80),
      basis: Array.isArray(i.basis) ? i.basis.filter(b => typeof b === 'string').slice(0, 3).map(b => b.slice(0, 40)) : []
    }));
    const insights = { items, at: today };
    const w = await fetch(`${SB_URL}/rest/v1/user_context?user_id=eq.${encodeURIComponent(user_id)}`, {
      method: 'PATCH',
      headers: { ...H, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
      body: JSON.stringify({ insights })
    });
    if (!w.ok) { const t = await w.text(); console.error('[reflect save]', w.status, t); return res.status(500).json({ error: 'save ' + w.status }); }
    console.log('[reflect]', user_id, 'items=', items.length, 'usage=', JSON.stringify(ad.usage || {}));
    return res.status(200).json({ ok: true, insights });
  } catch (e) {
    console.error('[reflect]', e);
    return res.status(500).json({ error: e.message });
  }
}
