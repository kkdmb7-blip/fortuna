/**
 * 종합 리포트 — 피코랩에서 파는 하나뿐인 긴 리포트 (2026-12-22)
 * 옛 메이크 시나리오(라이트·프리미엄·사주·통합)와 그 지시문은 모두 없앴다.
 *
 * 열두 장을 네 번에 나눠 쓴다. 한 번에 여러 장을 같이 쓰고, 다 쓴 장은 바로 저장해 손님이 먼저 읽는다.
 * 계산값은 모두 포르투나 워커에서 받는다(사주·점성술·베딕·자미두수). 글은 그 값만 근거로 쓴다.
 */
import Anthropic from '@anthropic-ai/sdk';

const WORKER = 'https://fortuna.kkdmb7.workers.dev';
/** 새해 가격 19,800원 — 2027-01-31 24시(한국)까지, 그 뒤 저절로 29,000원 (2026-12-30 사장님 "금액을 바꿔도 좋다").
 *  화면(pico/full-report.html·index.html)도 같은 날짜로 바뀐다. 주문할 때 정해진 값은 주문에 적어 두고 결제 확인도 그 값으로 한다 */
export const FULL_PRICE = 29000, SALE_PRICE = 19800, SALE_END = Date.parse('2027-02-01T00:00:00+09:00');
export const priceNow = (t = Date.now()) => (t < SALE_END ? SALE_PRICE : FULL_PRICE);

/** know:true = 태어난 시간이 있어야 자세히 쓸 수 있는 장 */
export const CHAPTERS = [
  { title: '한눈에 보는 나', ask: '이 사람을 가장 잘 보여주는 모습을 큰 그림으로 소개한다. 가장 큰 힘 세 가지, 스스로를 힘들게 하는 버릇 두 가지, 지금 시기의 핵심 한 가지를 담는다. 뒤의 장을 읽고 싶어지는 첫 장이다.' },
  { title: '타고난 기질', ask: '타고난 성격과 에너지를 쓰는 방식. 기운이 몰린 곳과 비어 있는 곳이 하루하루 어떤 모습으로 나타나는지 생활 장면으로 보여준다.' },
  { title: '겉으로 보이는 나, 속마음의 나', ask: '남이 보는 첫인상과 혼자 있을 때의 마음이 어떻게 다른지. 둘이 어긋나서 생기는 오해와, 가까운 사람에게 어떻게 말하면 좋은지까지.' },
  { title: '일과 재능', ask: '잘하는 일의 방식(혼자/함께, 빠르게/꼼꼼하게, 이끌기/받치기), 어울리는 일의 종류, 지치는 환경, 일을 고르거나 바꿀 때의 기준.' },
  { title: '돈', ask: '돈이 들어오는 길, 새는 구멍, 모으는 데 맞는 방식. 특정 종목이나 투자 상품은 권하지 않는다.' },
  { title: '사랑과 짝', ask: '끌리는 사람과 잘 맞는 사람의 차이, 다툼이 생기는 지점, 관계를 오래 가게 하는 방법. 혼인 여부를 모르니 어느 쪽이 읽어도 맞게 쓴다.' },
  { title: '가족과 사람들', ask: '부모·형제·자녀·친구·일로 만난 사람과의 거리. 힘이 되는 사람의 특징과 선을 그어야 하는 상황.' },
  { title: '몸과 마음 돌보기', ask: '지치는 신호와 회복하는 방법, 생활 습관. 병 이름을 말하거나 진단하지 않고, 아프면 병원에 가라고 쓴다.' },
  { title: '십 년씩 흐르는 인생', ask: '10년 단위 흐름을 처음부터 끝까지 시기별로. 시기마다 "### 나이(연도)" 소제목을 쓴다. 지난 시기는 돌아보기, 지금 시기는 가장 자세히, 앞으로의 시기는 준비할 것 위주로.' },
  { title: '앞으로 열두 달', ask: '받은 달별 값만 써서 받은 첫 달부터 열두 달을 달마다 "### 2027년 3월"처럼 소제목을 달아 쓴다. 달마다 서너 문장으로 힘쓸 일과 조심할 일을 적고, 비슷한 말을 달마다 되풀이하지 않는다. 글 앞에는 한 해 전체의 분위기와, 일·돈·사람에서 이 해에 달라지기 쉬운 점을 먼저 쓴다.', len: '3,800~4,800' },
  { title: '네 가지 눈으로 본 나', ask: '사주, 서양 점성술, 인도 점성술(베딕), 자미두수가 각각 이 사람을 어떻게 보는지 "### 사주가 본 나"처럼 나눠 쓴다. 비슷하게 말하는 점과 엇갈리는 점을 모두 솔직하게 적는다. 여럿이 같은 말을 한다고 더 정확하다는 식으로는 쓰지 않는다. 엇갈리는 점은 상황에 따라 다른 모습이 나온다는 쪽으로 풀어 준다.' },
  { title: '당신에게 드리는 말', ask: '앞 장들을 읽고 온 사람에게 건네는 마무리. 되풀이 요약이 아니라, 오늘부터 해볼 일 다섯 가지(작고 구체적으로)와 힘들 때 다시 펼쳐 볼 짧은 편지로 끝낸다.', last: true },
];
/** 한 번 부를 때 함께 쓰는 장들. 마지막 장은 앞 장을 모두 읽고 쓴다 */
export const ROUNDS = [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10], [11]];

const RULES = `당신은 한 사람만을 위한 긴 리포트를 쓰는 작가입니다. 손님은 돈을 내고 이 글을 삽니다. 휴대폰으로 읽습니다.

[글 쓰는 법]
- 처음부터 끝까지 "~해요"체로, 옆에서 차분히 말해 주듯 씁니다("~합니다"와 섞지 않습니다). 중학생도 바로 알아듣는 쉬운 말을 씁니다.
- 여러 점술이 같은 말을 한다는 것을 근거나 자랑으로 삼지 않습니다.
- 사주·점성술 용어는 되도록 쓰지 않습니다. 꼭 필요하면 바로 옆에 쉬운 말로 풀어 줍니다. 한자는 쓰지 않습니다.
- "당신은 따뜻한 사람입니다"처럼 누구에게나 맞는 말은 쓰지 않습니다. 이 사람의 계산값에서만 나올 수 있는 이야기를 생활 장면으로 보여줍니다.
- 좋은 말만 하지 않습니다. 약한 점도 다정하지만 분명하게 말하고, 어떻게 다루면 되는지 함께 씁니다.
- 앞일은 단정하지 않습니다. "그러기 쉬워요", "이런 때예요"처럼 씁니다. 죽음, 사고, 이혼, 파산, 병을 예언하지 않습니다.
- 겁을 주거나, 부적·굿·물건을 사라고 권하지 않습니다.
- 같은 비유와 같은 말을 되풀이하지 않습니다. 줄표(—)와 느낌표는 쓰지 않습니다. 이모지도 쓰지 않습니다.

[사실 지키기]
- 아래 계산값만 근거로 씁니다. 없는 값(별자리, 연도, 나이, 글자)을 지어내지 않습니다.
- 연도와 나이는 계산값에 적힌 것을 그대로 씁니다. 나이는 만 나이입니다.
- 계산값끼리 어긋나 보이면 사주는 '사주' 칸, 별자리는 '서양 점성술' 칸을 따릅니다.
- 손님의 직업, 결혼, 자녀, 과거 사건은 알지 못합니다. 아는 척하지 않습니다.

[모양]
- 장 제목은 쓰지 않고 바로 본문으로 시작합니다. 인사말이나 "이 장에서는", "앞으로 살펴볼" 같은 안내도 쓰지 않습니다.
- 첫 줄은 "> "로 시작하는 한 문장으로, 이 장에서 가장 기억할 말을 씁니다.
- 작은 제목은 "### "로 답니다. 그 밖의 표시(굵게, 목록 기호, 표)는 쓰지 않습니다.
- 문단은 두세 문장으로 짧게 나눕니다.`;

export async function jget(url, init) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, init), d = await r.json();
      if (!r.ok || (d && d.error)) throw new Error((d && d.error) || r.status);
      return d;
    } catch (e) {
      if (i >= 2) throw new Error('계산 서버 ' + new URL(url).pathname + ' ' + e.message);
      await new Promise(r => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

const S = '갑을병정무기경신임계', B = '자축인묘진사오미신유술해';
const pad = n => String(n).padStart(2, '0');

/** 앞으로 열두 달의 월주 — 그 달 15일의 월주를 사주 엔진에 물어 확정값으로 쓴다 */
async function nextMonths(now) {
  const out = [];
  const first = now.getUTCMonth() === 11 ? 12 : now.getUTCMonth(); // 12월에 사면 다음 해 1월부터(2027년 열두 달)
  await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), first + i, 15));
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    const s = await jget(`${WORKER}/saju-test?year=${y}&month=${m}&day=15&hour=12&gender=male`);
    out[i] = { y, m, year: s.summary.pillars.year, month: s.summary.pillars.month };
  }));
  return out;
}
const EL = '목목화화토토금금수수', BEL = '수토목목토화화토금금토수', MAIN = [9, 5, 0, 1, 4, 2, 3, 5, 6, 7, 4, 8];
function tenGod(me, other) {
  const gen = { 목: '화', 화: '토', 토: '금', 금: '수', 수: '목' }, ctl = { 목: '토', 토: '수', 수: '화', 화: '금', 금: '목' };
  const a = EL[me], b = EL[other], same = me % 2 === other % 2;
  if (a === b) return same ? '비견' : '겁재';
  if (gen[a] === b) return same ? '식신' : '상관';
  if (ctl[a] === b) return same ? '편재' : '정재';
  if (ctl[b] === a) return same ? '편관' : '정관';
  return same ? '편인' : '정인';
}

/** who: {name, year, month, day, hour(null=모름), minute, gender:'M'|'F', lat, lon} → { text(지시문에 넣을 계산값), show(화면·PDF 표지용) } */
export async function buildFacts(who, now = new Date(Date.now() + 9 * 3600e3)) {
  const known = who.hour != null, g = who.gender === 'F' ? 'female' : 'male';
  const base = `year=${who.year}&month=${who.month}&day=${who.day}&gender=${g}&lat=${who.lat}&lon=${who.lon}`;
  const time = known ? `&hour=${who.hour}&minute=${who.minute || 0}` : '';
  const today = `&current_year=${now.getUTCFullYear()}&current_month=${now.getUTCMonth() + 1}&current_day=${now.getUTCDate()}`;
  const [sj, rp, as, vd, zw, months] = await Promise.all([
    jget(`${WORKER}/saju-test?${base}${time}`), jget(`${WORKER}/saju-report?${base}${time}${today}`),
    jget(`${WORKER}/astro?${base}${time || '&hour=12'}`), jget(`${WORKER}/vedic?${base}${time || '&hour=12'}&tz=9`),
    known ? jget(`${WORKER}/ziwei?${base}${time}`) : null, nextMonths(now),
  ]);
  const pl = sj.summary.pillars, me = S.indexOf(pl.day[0]);
  const age = now.getUTCFullYear() - who.year - ((now.getUTCMonth() + 1) * 100 + now.getUTCDate() < who.month * 100 + who.day ? 1 : 0);
  const planets = as.planets.filter(p => known || !/상승궁|중천/.test(p.name));
  const say = k => (rp[k] && rp[k].문장) || '';
  const r0 = (rp.리포트 && rp.리포트.기본) || {};
  const luck = sj.big_luck_analysis.map(l => `${l.age_range} (${l.year_range}년) ${l.pillar_kor}: ${l.stem_ten_god}·${l.branch_ten_god}${l.clashes_with.length ? ', 부딪힘: ' + l.clashes_with.join(' ') : ''}`);
  const mon = months.map(m => {
    const si = S.indexOf(m.month[0]), bi = B.indexOf(m.month[1]), db = B.indexOf(pl.day[1]);
    const rel = (bi - db + 12) % 12 === 6 ? ', 내 일지와 부딪힘' : '';
    return `${m.y}년 ${m.m}월: ${m.month}월 (${m.year}년) ${tenGod(me, si)}·${tenGod(me, MAIN[bi])}, 기운 ${EL[si]}·${BEL[bi]}${rel}`;
  });
  const text = `[손님]
이름 ${who.name}, ${who.gender === 'F' ? '여성' : '남성'}, ${who.year}년 ${who.month}월 ${who.day}일 ${known ? `${who.hour}시 ${who.minute || 0}분` : '(태어난 시간 모름)'}생, 만 ${age}세
오늘 ${now.getUTCFullYear()}년 ${now.getUTCMonth() + 1}월 ${now.getUTCDate()}일
${known ? '' : '태어난 시간을 모르므로 시주, 상승궁, 하우스, 자미두수는 계산하지 않았다. 이 값들을 언급하거나 짐작하지 않는다. 자미두수가 필요한 곳에서는 시간을 몰라 볼 수 없다고 한 문장으로만 적는다.\n'}
[사주]
년주 ${pl.year}, 월주 ${pl.month}, 일주 ${pl.day}${pl.hour ? `, 시주 ${pl.hour}` : ''}
십신 ${Object.entries(sj.ten_gods_map).map(([k, v]) => k + '=' + v).join(', ')}
오행 비율(%) 목 ${sj.five_pct.wood}, 화 ${sj.five_pct.fire}, 토 ${sj.five_pct.earth}, 금 ${sj.five_pct.metal}, 수 ${sj.five_pct.water}
강약 ${sj.strength_level_5}, 격국 ${sj.geokguk.geok_zpjj}, 도움이 되는 기운 ${sj.yongshin.primary_kor}, 그다음 ${sj.yongshin.secondary_kor}
글자끼리의 관계 ${JSON.stringify(sj.branch_relations_kor)}
[사주 10년 흐름] 지금은 만 ${age}세
${luck.join('\n')}
[앞으로 열두 달]
${mon.join('\n')}
[사주 풀이 참고] (표현은 그대로 베끼지 말고 쉬운 말로 다시 쓴다)
${['일주론', '십신궁위', '재물운', '직업적성', '건강경향', '일주궁합', '대운세운교차', '신살종합'].map(k => say(k) && `${k}: ${say(k)}`).filter(Boolean).join('\n')}
${['성격', '재물운', '연애운', '직업운'].map(k => r0[k] && `일주 ${k}: ${r0[k]}`).filter(Boolean).join('\n')}

[서양 점성술]
${planets.map(p => `${p.name} ${p.sign} ${Math.floor(p.degree)}도${known ? `, ${p.house}하우스` : ''}${p.retrograde ? ', 역행' : ''}`).join('\n')}
가까운 각도: ${as.aspects.slice(0, 12).map(a => `${a.planet1}${a.type}${a.planet2}(${a.orb}도)`).join(', ')}

[인도 점성술(베딕)]
${known ? vd.certifiedFacts.split('\n작성 규칙')[0].replace(/^\[.*\]\n/, '') : `달 별자리 ${vd.moonSign}, 낙샤트라 ${vd.nakshatra}, 태양 별자리 ${vd.sunSign}. 시간을 몰라 상승궁과 하우스는 쓰지 않는다.`}

[자미두수]
${zw ? `명궁 ${zw.soulPalace.earthlyBranch}: ${zw.soulPalace.majorStars.join(', ') || '주된 별 없음'}
${zw.palaces.map(p => `${p.name}: ${[...p.majorStars, ...p.minorStars].join(', ') || '없음'} (${p.ageRange}세)`).join('\n')}
사화: 화록 ${zw.sihua.lu.star}(${zw.sihua.lu.palace}), 화권 ${zw.sihua.quan.star}(${zw.sihua.quan.palace}), 화과 ${zw.sihua.ke.star}(${zw.sihua.ke.palace}), 화기 ${zw.sihua.ji.star}(${zw.sihua.ji.palace})
지금 10년: ${zw.currentDecade ? `${zw.currentDecade.name} ${zw.currentDecade.ageRange}` : ''}` : '태어난 시간을 몰라 계산하지 않음'}`;
  const sign = n => (planets.find(p => p.name === n) || {}).sign || '';
  return { text, show: { pillars: pl, five: sj.five_pct, sun: sign('태양'), moon: sign('달'), asc: sign('상승궁') } };
}

/** AI 가 지금 글을 쓸 수 있나(충전금 바닥·장애). 결제를 받기 전에 확인한다 */
export async function writerReady(apiKey) {
  try {
    await new Anthropic({ apiKey, maxRetries: 1 }).messages.create({ model: 'claude-opus-5-5', max_tokens: 16, output_config: { effort: 'low' }, messages: [{ role: 'user', content: '네라고만 답하세요.' }] }, { timeout: 20000 });
    return null;
  } catch (e) { return String((e && e.message) || e).slice(0, 300); }
}

/** 한 장 쓰기 */
export async function writeChapter(i, facts, done, apiKey) {
  const c = CHAPTERS[i];
  const outline = CHAPTERS.map((x, k) => `${k + 1}장 ${x.title}`).join(' / ');
  const client = new Anthropic({ apiKey, maxRetries: 2 });
  const prev = c.last ? `\n\n[이미 쓴 앞 장들]\n${done.map((t, k) => t && `## ${k + 1}장 ${CHAPTERS[k].title}\n${t}`).filter(Boolean).join('\n\n')}` : '';
  const stream = client.beta.messages.stream({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium' },
    system: [{ type: 'text', text: `${RULES}\n\n━━ 계산값 ━━\n${facts}`, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: `리포트 전체 차례: ${outline}\n\n지금은 ${i + 1}장 "${c.title}"만 씁니다. 다른 장에서 다룰 이야기는 깊이 들어가지 않습니다.\n\n담을 내용: ${c.ask}\n\n길이는 공백을 넣어 ${c.len || (c.last ? '1,800~2,300' : '2,600~3,400')}자입니다.${prev}` }],
  }, { timeout: 230000 });
  const m = await stream.finalMessage();
  if (m.stop_reason === 'refusal') throw new Error(`${i + 1}장 거절됨`);
  if (m.stop_reason === 'max_tokens') throw new Error(`${i + 1}장 길이 초과`);
  const t = m.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (t.length < 600) throw new Error(`${i + 1}장이 너무 짧음(${t.length}자)`);
  return { text: t.replace(/^#{1,2}\s.*\n+/, '').replace(/\*\*/g, '').replace(/\s*—\s*/g, ', '), usage: m.usage };
}
