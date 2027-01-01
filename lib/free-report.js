/**
 * 무료 점성술 리포트 3쪽 (2027-01-01, 스레드 이벤트) — 나라는 사람 · 사랑 · 올해
 * 별자리 계산은 포르투나 워커, 글은 한 번에 쓴다. 이름과 생일은 AI 에 보내지 않는다(별 위치와 나이만).
 * 접수·저장은 report-api.js (product=astro_free).
 */
import Anthropic from '@anthropic-ai/sdk';
import { jget } from './total-report.js';

const WORKER = 'https://fortuna.kkdmb7.workers.dev';
export const FREE_LIMIT = 300;                    // 선착순
export const PARTS = ['나라는 사람', '사랑', '올해'];

const SLOW = ['목성', '토성', '천왕성', '해왕성'], MINE = ['태양', '달', '금성', '화성'];
const ANGLE = { 0: '겹침', 60: '60도(순함)', 90: '90도(부딪힘)', 120: '120도(잘 통함)', 180: '180도(마주 봄)' };
const gap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** 그해 달마다 15일의 느린 별 위치. 모두에게 같은 값이라 한 번만 계산한다 */
const skies = {};
function sky(year) {
  return skies[year] || (skies[year] = Promise.all(Array.from({ length: 12 }, (_, i) =>
    jget(`${WORKER}/astro?year=${year}&month=${i + 1}&day=15&hour=12&gender=male&lat=37.5665&lon=126.978`)
      .then(d => d.planets.filter(p => SLOW.includes(p.name))))).catch(e => { delete skies[year]; throw e; }));
}

export async function buildFreeFacts(who, now = new Date(Date.now() + 9 * 3600e3)) {
  const known = who.hour != null, year = now.getUTCFullYear();
  const at = (h, m) => jget(`${WORKER}/astro?year=${who.year}&month=${who.month}&day=${who.day}&gender=${who.gender === 'F' ? 'female' : 'male'}&lat=${who.lat}&lon=${who.lon}&hour=${h}&minute=${m}`);
  const [me, a, b, months] = await Promise.all([at(known ? who.hour : 12, known ? who.minute : 0), known ? null : at(0, 0), known ? null : at(23, 59), sky(year)]);
  // 시간을 모르면 상승궁·하우스를 빼고, 그날 안에 자리를 옮긴 별(주로 달)은 확실하지 않다고 적는다
  const moved = n => { if (known) return null; const s = a.planets.find(p => p.name === n).sign, e = b.planets.find(p => p.name === n).sign; return s === e ? null : [s, e]; };
  const mine = me.planets.filter(p => known || !/상승궁|중천/.test(p.name));
  const sure = n => known || (n !== '달' && !moved(n));
  const age = year - who.year - ((now.getUTCMonth() + 1) * 100 + now.getUTCDate() < who.month * 100 + who.day ? 1 : 0);
  const lines = mine.map(p => { const mv = moved(p.name); return mv ? `${p.name} ${mv[0]} 또는 ${mv[1]} (태어난 시간을 몰라 확실하지 않음)` : `${p.name} ${p.sign}${known ? ` ${p.house}하우스` : ''}${p.retrograde ? ' 역행' : ''}`; });
  const asp = me.aspects.filter(x => sure(x.planet1) && sure(x.planet2)).slice(0, 10).map(x => `${x.planet1}·${x.planet2} ${x.type.trim()}`);
  const flow = months.map((ps, i) => {
    const hit = [];
    for (const p of ps) for (const n of MINE) {
      if (!sure(n)) continue;
      const g = gap(p.fullDegree, mine.find(x => x.name === n).fullDegree);
      for (const d of Object.keys(ANGLE)) if (Math.abs(g - d) <= 2.5) hit.push(`하늘의 ${p.name}이 내 ${n}과 ${ANGLE[d]}`);
    }
    return `${i + 1}월: ${hit.join(', ') || '크게 닿는 별 없음'}`;
  });
  const sky0 = [0, 6, 11].map(i => `${i + 1}월 ` + months[i].map(p => `${p.name} ${p.sign}`).join(', '));
  const text = `[손님] ${who.gender === 'F' ? '여성' : '남성'}, 만 ${age}세. 오늘은 ${year}년 ${now.getUTCMonth() + 1}월.
${known ? '' : '태어난 시간을 모른다. 상승궁과 하우스는 언급하지 않는다. 확실하지 않은 별은 단정하지 않는다.\n'}[태어난 순간의 별]
${lines.join('\n')}
별끼리의 각도: ${asp.join(', ') || '없음'}
[${year}년 하늘의 느린 별]
${sky0.join('\n')}
[${year}년 달마다 내 별에 닿는 것] (달마다 15일 기준)
${flow.join('\n')}`;
  const sign = n => { const p = mine.find(x => x.name === n), mv = p && moved(n); return !p ? '' : mv ? mv.join(' 또는 ') : p.sign; };
  return { text, year, signs: { sun: sign('태양'), moon: sign('달'), asc: sign('상승궁'), venus: sign('금성') } };
}

const RULES = `당신은 별자리로 한 사람을 읽어 주는 짧은 글을 씁니다. 손님은 휴대폰으로 읽습니다.

[글 쓰는 법]
- "~해요"체로, 옆에서 차분히 말해 주듯 씁니다. 중학생도 바로 알아듣는 쉬운 말을 씁니다.
- 손님을 부를 때는 "당신"이라고 하되 꼭 필요할 때만 씁니다.
- 누구에게나 맞는 말은 쓰지 않습니다. 아래 별 위치에서만 나올 수 있는 이야기를 생활 장면으로 보여줍니다.
- 별 이름은 한 부분에 두세 번만 꺼내고, 바로 옆에 무슨 뜻인지 쉬운 말로 풀어 줍니다. 각도나 하우스 번호 같은 말은 쓰지 않습니다.
- 좋은 말만 하지 않습니다. 약한 점도 다정하지만 분명하게 말하고 어떻게 다루면 되는지 함께 씁니다.
- 앞일은 단정하지 않습니다. "그러기 쉬워요", "이런 때예요"처럼 씁니다. 죽음, 사고, 이혼, 파산, 병을 예언하지 않습니다.
- 겁을 주거나 무엇을 사라고 권하지 않습니다. 손님의 직업, 결혼, 자녀, 과거 사건은 아는 척하지 않습니다.
- 같은 비유를 되풀이하지 않습니다. 줄표(—), 느낌표, 이모지, 한자는 쓰지 않습니다.
- 아래 값만 근거로 씁니다. 없는 별자리나 달을 지어내지 않습니다.

[모양]
- 세 부분을 차례대로 쓰고, 각 부분은 "## 1", "## 2", "## 3" 줄로 시작합니다. 그 밖의 앞뒤 말은 쓰지 않습니다.
- 각 부분의 첫 줄은 "> "로 시작하는 한 문장으로, 가장 기억할 말을 씁니다.
- 작은 제목은 부분마다 두 개, "### "로 답니다. 굵게, 목록, 표는 쓰지 않습니다.
- 문단은 두세 문장으로 짧게 나눕니다. 부분마다 공백을 넣어 850~1,050자입니다.`;

export async function writeFree(facts, year, apiKey) {
  const m = await new Anthropic({ apiKey, maxRetries: 1 }).beta.messages.stream({
    model: 'claude-sonnet-5-6', max_tokens: 12000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: RULES,
    messages: [{ role: 'user', content: `${facts}

1 나라는 사람: 겉으로 보이는 모습과 속마음, 가장 큰 힘과 스스로를 힘들게 하는 버릇.
2 사랑: 끌리는 사람과 편안한 사람의 차이, 가까워질수록 나오는 모습, 관계를 오래 가게 하는 방법. 혼자인 사람이 읽어도, 짝이 있는 사람이 읽어도 맞게 쓴다.
3 ${year}년: 올해 전체의 분위기, 힘이 실리는 달과 천천히 갈 달을 합해 두세 달만 골라 그때 하면 좋을 일을 구체적으로.` }],
  }, { timeout: 200000 }).finalMessage();
  if (m.stop_reason !== 'end_turn') throw new Error('글이 끝나지 않음: ' + m.stop_reason);
  const t = m.content.filter(x => x.type === 'text').map(x => x.text).join('').replace(/\*\*/g, '').replace(/\s*—\s*/g, ', ');
  const parts = t.split(/^##\s*[123]\b.*$/m).slice(1).map(s => s.trim());
  if (parts.length !== 3 || parts.some(p => p.length < 400)) throw new Error('모양이 어긋남 ' + parts.map(p => p.length).join('/'));
  return { parts, usage: [m.usage.input_tokens, m.usage.output_tokens] };
}
