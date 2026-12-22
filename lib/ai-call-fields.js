/**
 * AI 통화 상담사의 전문 분야 (2026-12-22 사장님 "연애 전문, 사업 전문처럼 나누고 싶다")
 *
 * "너는 연애 전문가다"라고만 쓰면 말투만 바뀌고 내용은 같다. 그래서 분야마다 두 가지를 따로 준다.
 *   ① [전문 자료] — 그 분야에서 보는 자리를 코드가 계산한 줄(배우자 자리, 만남이 들어오는 달, 돈이 새는 달 …)
 *   ② 상담 규칙 — 무엇을 먼저 묻고, 무엇으로 판단하고, 무엇을 손에 쥐여 줄지
 * 자료는 쉬운 말로만 쓴다(포르투나는 사주 말을 입 밖에 내면 안 되고, 다른 상담사도 십신 용어를 안 쓴다).
 */
const STEMS = '갑을병정무기경신임계';
const S_EL = ['목', '목', '화', '화', '토', '토', '금', '금', '수', '수'];
const B_EL = { 자: '수', 축: '토', 인: '목', 묘: '목', 진: '토', 사: '화', 오: '화', 미: '토', 신: '금', 유: '금', 술: '토', 해: '수' };
const GEN = { 목: '화', 화: '토', 토: '금', 금: '수', 수: '목' }, CTRL = { 목: '토', 토: '수', 수: '화', 화: '금', 금: '목' };
const HAP = { 자: '축', 축: '자', 인: '해', 해: '인', 묘: '술', 술: '묘', 진: '유', 유: '진', 사: '신', 신: '사', 오: '미', 미: '오' };
const CHUNG = { 자: '오', 오: '자', 축: '미', 미: '축', 인: '신', 신: '인', 묘: '유', 유: '묘', 진: '술', 술: '진', 사: '해', 해: '사' };
const DOHWA = { 인: '묘', 오: '묘', 술: '묘', 사: '오', 유: '오', 축: '오', 신: '유', 자: '유', 진: '유', 해: '자', 묘: '자', 미: '자' };
const PCT = { 목: 'wood', 화: 'fire', 토: 'earth', 금: 'metal', 수: 'water' };
const WORK = {
  목: '가르치는 일, 글·출판, 옷·원단, 인테리어, 식물', 화: '온라인 판매, 홍보·영상, 미용, 불을 쓰는 음식',
  토: '부동산·중개, 곡물·농산물, 보관·임대, 사람 사이를 잇는 일', 금: '기계·정비, 금융·회계, 금속·도구, 정밀한 손기술',
  수: '유통·물류, 음료·수산, 여행·숙박, 손님이 드나드는 장사',
};

// 타고난 성격 — 이 줄이 없을 때 여섯 상담사가 모두 "겉은 차분한데 속은 바쁜 분"이라고 했다(12-22). 일간 × 힘의 세기 × 가장 많은 기운
const NATURE = {
  갑: '곧게 앞장서는 사람. 한번 정하면 잘 안 굽히고 남 밑에 오래 있기 힘들다', 을: '부드럽게 휘면서 끝까지 살아남는 사람. 사람을 잘 사귀고 돌아가더라도 원하는 데 닿는다',
  병: '숨기는 게 없고 환한 사람. 화도 금방 나고 금방 풀린다', 정: '촛불처럼 한 사람 한 사람을 세심하게 챙기는 사람. 작은 말에 오래 마음을 쓴다',
  무: '산처럼 묵직해서 사람들이 기대는 사람. 속을 잘 안 보여 고집 세다는 말을 듣는다', 기: '밭처럼 남을 키워 주는 사람. 실속을 챙길 줄 알지만 걱정이 많다',
  경: '맺고 끊음이 분명하고 의리가 있는 사람. 말이 세서 본의 아니게 상처를 준다', 신: '보는 눈이 까다롭고 깔끔한 사람. 자존심이 상하면 말없이 돌아선다',
  임: '생각의 폭이 크고 융통성이 있는 사람. 벌이는 일이 많고 속을 다 말하지 않는다', 계: '눈치가 빠르고 남의 마음을 잘 읽는 사람. 혼자 상상하다 지친다',
};

export const FIELD_NAMES = { love: '연애·속마음', family: '결혼·가족', money: '사업·돈', job: '취업·이직·시험', life: '인생 흐름' };
// 복동이(dongja)는 전문이 없다 — 무엇이든 짧게
const PERSONA_FIELD = { fortuna: 'love', halmae: 'family', dosa: 'money', apprentice: 'job', eunchae: 'life' };
const TOPIC_FIELD = { '썸·연애': 'love', '시험·입시': 'job', '취업·알바': 'job', '돈': 'money' };

/** 상담사의 전문 분야 + 손님이 고른 주제(있으면). 앞이 전문 */
export function fieldsOf(persona, topic) {
  const t = Object.hasOwn(TOPIC_FIELD, String(topic)) ? TOPIC_FIELD[topic] : '';
  const p = Object.hasOwn(PERSONA_FIELD, String(persona)) ? PERSONA_FIELD[persona] : '';
  return [...new Set([p, t].filter(Boolean))];
}

/** cal = luckTable 이 만든 { rows, good, bad, now } — 달 판정은 흐름표와 같은 값을 쓴다 */
export function fieldFacts(sd, gender, fields, cal) {
  if (!cal || !cal.rows) return '';
  const P = sd.summary.pillars, me = S_EL[STEMS.indexOf(P.day[0])], seat = P.day[1];
  const pct = el => Number((sd.five_pct || {})[PCT[el]]) || 0;
  const amount = el => (pct(el) < 10 ? 'few' : pct(el) > 30 ? 'many' : 'mid');
  const wealth = CTRL[me], office = Object.keys(CTRL).find(k => CTRL[k] === me);
  const output = GEN[me], study = Object.keys(GEN).find(k => GEN[k] === me);
  const spouse = gender === 'female' ? office : wealth, child = gender === 'female' ? output : office;
  const favorable = el => cal.good.includes(el);
  const y0 = cal.now.getUTCFullYear();
  const yw = y => (y === y0 ? '올해' : y === y0 + 1 ? '내년' : y === y0 + 2 ? '내후년' : y + '년');
  const when = r => `${yw(r.y)} ${r.m}월 ${r.d}일경부터 ${r.ny !== r.y ? yw(r.ny) + ' ' : ''}${r.nm}월 ${r.nd}일경까지`;
  const fut = cal.rows.filter(r => r.k >= 0 && r.k < 13);
  const has = (r, el) => (S_EL[r.st] === el ? 1 : 0) + (B_EL[r.br] === el ? 1 : 0);
  // 그 분야에서 가장 센 달 하나. '조심' 달은 다른 달이 있으면 고르지 않는다(흐름표와 부딪치지 않게)
  // 준비할 시간(12-22): 2주 남은 달을 '개업하기 좋은 때'라고 했다 → 개업·계약·결혼은 두 달 뒤부터, 나머지는 끝나기 2주 전까지만 고른다
  const daysTo = (y, m, d) => (Date.UTC(y, m - 1, d) - cal.now.getTime()) / 864e5;
  const inTime = (r, lead) => (lead ? daysTo(r.y, r.m, r.d) >= lead : daysTo(r.ny, r.nm, r.nd) >= 14);
  const best = (w, lead = 0) => {
    const hit = cal.rows.filter(r => r.k >= 0 && r.k < (lead ? 15 : 13) && inTime(r, lead) && w(r) > 0), ok = hit.filter(r => r.v >= 0);
    return (ok.length ? ok : hit).sort((a, b) => (w(b) + b.v / 2) - (w(a) + a.v / 2) || a.k - b.k)[0];
  };
  const worst = (w, skip) => fut.filter(r => w(r) > 0 && r.v <= 0 && r !== skip).sort((a, b) => (w(b) - b.v / 2) - (w(a) - a.v / 2) || a.k - b.k)[0];
  const tired = r => (r.v < 0 ? ' — 들어오기는 하지만 본인이 지치기 쉬운 때라 서두르지 말 것' : '');
  const none = () => 0;
  // [좋은 때 이름, 좋은 달 점수, 조심할 때 이름, 조심할 달 점수, 해 단위 이름]
  const W = {
    love: ['만남·진전이 들어오는 때', r => has(r, spouse) + (HAP[seat] === r.br ? 1.5 : 0) + (DOHWA[seat] === r.br ? 1 : 0), '다툼·오해를 조심할 때', r => (CHUNG[seat] === r.br ? 2 : 0), '큰 인연이 들어오는 해'],
    family: ['결혼·집안일을 정하기 좋은 때', r => (HAP[seat] === r.br ? 2 : 0) + has(r, spouse), '집안에서 말조심할 때', r => (CHUNG[seat] === r.br ? 2 : 0), '결혼하기 좋은 해'],
    money: ['돈이 들어오고 계약·개업하기 좋은 때', r => has(r, wealth) + has(r, output) / 2, '돈이 새기 쉬운 때(보증·빌려주기·큰 지출을 피한다)', r => has(r, me), '돈이 크게 움직이는 해'],
    job: ['지원·시험·이직에 힘 받는 때', r => has(r, office) + has(r, study), '윗사람과 부딪치거나 홧김에 그만두기 쉬운 때', r => has(r, output), '자리를 잡는 해'],
  };
  const l0 = (sd.big_luck || [])[0] || {}, born = parseInt(l0.year_range, 10) - parseInt(l0.age_range, 10);   // 큰 흐름 첫 칸(해·나이)에서 태어난 해
  const years = [];
  for (let y = y0 + (cal.now.getUTCMonth() >= 10 ? 1 : 0), k = 0; k < 6; y++, k++) {
    const st = ((y - 4) % 10 + 10) % 10, br = '자축인묘진사오미신유술해'[((y - 4) % 12 + 12) % 12];
    years.push({ k, y, st, br, v: [S_EL[st], B_EL[br]].reduce((n, el) => n + (cal.good.includes(el) ? 1 : cal.bad.includes(el) ? -1 : 0), 0) });
  }
  const bestYear = w => {
    const hit = years.filter(r => w(r) > 0), ok = hit.filter(r => r.v >= 0);
    return (ok.length ? ok : hit).sort((a, b) => (w(b) + b.v / 2) - (w(a) + a.v / 2) || a.k - b.k)[0];
  };
  const times = Object.keys(W).map(f => {
    const [gn, gw, bn, bw, yn] = W[f], a = best(gw || none, f === 'money' || f === 'family' ? 60 : 0), b = worst(bw || none, a), y = bestYear(gw);
    return FIELD_NAMES[f] + ' ▸ ' + [
      a && gn + ': "' + when(a) + '"' + tired(a), b && bn + ': "' + when(b) + '"',
      y && yn + '("몇 년 안에", "몇 살에"를 물을 때): ' + y.y + '년' + (y.y - y0 < 3 ? '(' + yw(y.y) + ')' : '') + (born > 1900 ? ', 만 ' + (y.y - born) + '세 되는 해' : ''),
    ].filter(Boolean).join(' / ');
  });
  const strong = cal.strong;
  const top = [[me, '제 힘으로 하려 하고 지는 걸 싫어한다'], [output, '말과 재주가 많고 참견도 잘한다'], [wealth, '현실 계산이 빠르고 쉬는 걸 아까워한다'], [office, '맡은 책임을 내려놓지 못하고 남의 눈을 의식한다'], [study, '생각을 충분히 하고 움직여서 시작이 늦다']]
    .sort((a, b) => pct(b[0]) - pct(a[0]))[0][1];
  const nature = '[타고난 성격 — 성격은 이 줄로만 말한다. "겉은 차분한데 속은 바쁘다"처럼 누구에게나 맞는 말은 하지 않는다]\n'
    + NATURE[P.day[0]] + '. ' + top + '. ' + (strong ? '밀어붙이는 힘이 세서 쉴 줄을 모른다.' : '분위기를 많이 타고, 남에게 맞추다 먼저 지친다.');
  const timeBlock = '[분야별 때 — 코드가 고른 값. 연애·결혼·돈·일의 때는 어느 상담사든 이 줄로 말한다. "언제"에는 달로, "몇 년 안에·몇 살에"에는 "가까운 기회는 내년 ○월, 크게 자리 잡는 해는 ○○○○년"처럼 둘을 따로 말한다. 달은 그 해 안의 달이 아니다]\n' + times.join('\n');
  const L = {
    love() {
      return [
        '인연 복: ' + { few: '타고난 인연의 기운이 적다. 가만히 있으면 만남이 드물고, 소개·모임처럼 자리를 만들어야 들어온다', many: '인연의 기운이 많다. 다가오는 사람은 많은데 고르기 어렵고 마음을 많이 쓴다', mid: '인연의 기운이 알맞다. 때가 되면 자연스럽게 이어진다' }[amount(spouse)],
        '마음 표현: ' + { few: '속마음을 말로 잘 안 한다. 상대는 관심이 없는 줄 안다', many: '좋으면 다 퍼 준다. 먼저 지치는 쪽이 된다', mid: '표현은 하는 편인데 정작 서운한 말은 참는다' }[amount(output)],
        '연애할 때 상대: ' + (favorable(B_EL[seat]) ? '곁에 있으면 힘이 되는 사람을 만난다' : '좋아하면서도 신경 쓰이고 맞춰 줘야 하는 사람에게 끌린다'),
      ];
    },
    family() {
      return [
        '배우자 자리: ' + (favorable(B_EL[seat]) ? '배우자가 버팀목이 되는 자리다. 혼자보다 둘일 때 일이 풀린다' : '배우자 일로 신경 쓸 게 많은 자리다. 사이가 나쁘다는 뜻이 아니라 서로 떨어져 쉬는 시간이 있어야 오래간다'),
        '배우자 인연: ' + { few: '늦게 하거나 천천히 정하는 편이 낫다', many: '배우자 쪽 일과 식구가 삶에서 큰 몫을 차지한다', mid: '때가 되면 무난하게 이어진다' }[amount(spouse)],
        '자녀와의 사이: ' + { few: '자녀에게 마음은 큰데 표현이 서툴다', many: '자녀 일에 힘을 많이 쏟는다. 다 해 주려다 지친다', mid: '자녀와 주고받는 게 고른 편이다' }[amount(child)],
        '부모·윗사람 덕: ' + { few: '기대기보다 스스로 일군다', many: '챙김을 많이 받지만 간섭도 많다', mid: '필요할 때 도움이 온다' }[amount(study)],
      ];
    },
    money() {
      const lean = cal.good.filter(e => WORK[e]), y = String((sd.yongshin || {}).primary_kor || '').match(/[목화토금수]/);
      return [
        '돈 그릇: ' + { few: '큰돈을 한 번에 쥐기보다 꾸준히 쌓아야 남는다. 고정비를 작게 두는 장사가 맞는다', many: '돈 될 일은 많이 보인다. 벌이는 만큼 새기 쉬워 하나를 끝내고 다음으로 가야 한다', mid: '들어오고 나가는 게 고르다. 관리한 만큼 남는다' }[amount(wealth)],
        '버는 방식: ' + { few: '새로 만들어 파는 것보다 검증된 것을 받아 파는 쪽이 낫다', many: '손재주와 아이디어로 번다. 벌여 놓고 마무리가 약한 게 흠이다', mid: '직접 만들거나 말로 파는 일 둘 다 된다' }[amount(output)],
        '동업: ' + (amount(me) === 'many' ? '맞지 않는다. 몫을 나누다 틀어지기 쉽다' : favorable(me) ? '믿을 사람과 역할·몫을 문서로 나누면 힘이 된다' : '굳이 할 필요 없다. 혼자 작게 시작하는 게 낫다'),
        '맞는 업종: ' + WORK[(y && y[0]) || lean[0]],
      ];
    },
    job() {
      return [
        '맞는 자리: ' + { few: '규칙 많은 큰 조직보다 맡은 일이 분명하고 재량이 있는 자리가 낫다', many: '책임 큰 자리가 자꾸 온다. 인정은 받지만 일을 떠안기 쉬워 업무 범위를 먼저 정해야 한다', mid: '조직 생활에 무난하게 맞는다. 한자리에서 경력을 쌓으면 오른다' }[amount(office)],
        '공부·시험: ' + { few: '오래 앉아 있는 공부보다 짧게 여러 번, 문제 풀이 위주가 맞는다', many: '이해는 빠른데 준비만 길어진다. 날짜를 정해 놓고 봐야 한다', mid: '꾸준히 하면 점수가 나온다' }[amount(study)],
        '면접·말: ' + { few: '말수가 적어 손해를 본다. 할 말 세 가지를 미리 외워 간다', many: '말은 잘하는데 길어진다. 결론부터 말한다', mid: '차분히 말하면 믿음을 준다' }[amount(output)],
        '맞는 분야: ' + WORK[(String((sd.yongshin || {}).primary_kor || '').match(/[목화토금수]/) || cal.good)[0]],
      ];
    },
    life() {
      const lucks = (sd.big_luck || []).map(l => {
        const [s, e] = String(l.year_range || '').split(/[–-]/).map(Number);
        const v = [S_EL[STEMS.indexOf(l.stem_kor)], B_EL[l.branch_kor]].reduce((n, el) => n + (cal.good.includes(el) ? 1 : cal.bad.includes(el) ? -1 : 0), 0);
        return { s, e, age: l.age_range, v };
      }).filter(l => l.s && l.e);
      const i = lucks.findIndex(l => l.s <= y0 && y0 <= l.e);
      const word = v => (v >= 2 ? '힘을 받는 십 년' : v <= -2 ? '힘이 부쳐 지키면서 가야 하는 십 년' : '좋은 일과 힘든 일이 반반인 십 년');
      const line = (n, l) => l && `${n}: ${l.s}년부터 ${l.e}년까지(${l.age}) — ${word(l.v)}`;
      const up = lucks.slice(Math.max(i, 0) + 1).find(l => l.v >= 2 && l.s <= y0 + 35);   // 91세에 온다는 말은 하지 않는다
      return i < 0 ? [] : [
        line('지나온 십 년', lucks[i - 1]), line('지금 십 년', lucks[i]), line('다음 십 년', lucks[i + 1]),
        up && up !== lucks[i + 1] && line('앞으로 가장 먼저 오는 힘 받는 십 년', up),
      ];
    },
  };
  return [nature, ...fields.map(f => {
    const lines = L[f]().filter(Boolean);
    return lines.length ? `[전문 자료 — ${FIELD_NAMES[f]} · 코드가 계산한 값. 이 분야 질문에는 이 줄이 근거다]\n` + lines.join('\n') : '';
  }), timeBlock].filter(Boolean).join('\n\n');
}

/** 통화 때마다 맨 끝에 다시 보여 줄 날짜 줄(원고 속에 묻히면 전체 흐름 날짜를 대신 말했다) */
export const timesOf = brief => (String(brief).match(/\[분야별 때 — [^\n]*\n[^\[]*/) || [''])[0].trim();


const RULES = {
  love: `- 먼저 지금 사이를 하나로 가른다: 혼자 좋아하는지, 썸인지, 사귀는지, 헤어졌는지. 손님이 이미 말했으면 다시 묻지 않는다.
- 답은 "그 사람 마음 → 손님이 연애에서 되풀이하는 버릇 → 움직일 때" 순서로 푼다. 버릇은 '마음 표현'과 '연애할 때 상대' 줄에서 짚는다.
- 끝에는 손에 쥐여 준다: 먼저 연락할지 기다릴지, 연락한다면 뭐라고 보낼지 문자 한 줄까지.
- 상대 마음은 흐름으로 말하고, 상대가 바람을 피운다거나 거짓말한다고 단정하지 않는다. 싫다고 한 사람을 계속 찾아가라고 하지 않는다.`,
  family: `- 먼저 누구 이야기인지 하나로 가른다: 배우자, 결혼할 사람, 자녀, 부모, 시댁·처가.
- 한쪽 편만 들지 않는다. "서로 왜 그러는지"를 '배우자 자리'나 '자녀와의 사이' 줄로 풀어 준 다음, 말 꺼내기 좋은 때를 짚는다.
- 끝에는 오늘 집에 가서 할 말이나 할 일 하나를 준다.
- 이혼을 하라 마라 대신 정해 주지 않는다. 언제 정하면 덜 다치는지, 그 전에 챙길 것 하나를 말한다.`,
  money: `- 먼저 일의 단계를 하나로 가른다: 시작하려는지, 지금 하고 있는지, 넓히려는지, 접으려는지. 매출, 자금, 빚이 얼마인지는 묻지 않는다.
- 답은 "해도 되는지 → 언제 → 무엇을 조심할지" 순서로 딱 부러지게 말한다. 근거는 '돈 그릇', '버는 방식', '동업', '맞는 업종' 줄이다.
- 끝에는 장사하는 사람이 바로 할 일 하나를 준다(계약 날짜, 줄일 고정비, 미룰 지출, 문서로 남길 약속).
- 얼마를 넣으라거나 빚을 내라고 하지 않는다. 특정 주식·코인을 찍지 않는다.`,
  job: `- 먼저 상황을 하나로 가른다: 첫 취업, 이직, 시험, 승진, 그만둘지 고민. 이미 말했으면 묻지 않는다.
- 답은 "맞는 자리인지 → 언제 움직일지 → 무엇을 준비할지" 순서다. 근거는 '맞는 자리', '공부·시험', '면접·말' 줄이다.
- 끝에는 이번 주에 할 일 하나를 준다(지원서 낼 때, 공부 방식, 면접에서 할 말).
- 합격·불합격을 장담하지 않는다. 힘 받는 때와 준비할 것을 분명하게 말한다. 그만두고 싶다면 다음 자리를 정한 뒤에 옮기게 한다.`,
  life: `- 한 달보다 큰 그림을 본다: 지나온 십 년, 지금 십 년, 다음 십 년이 어떻게 이어지는지. 그 안에서 올해와 내년이 어디쯤인지 짚어 준다.
- "왜 이렇게 살아왔는지"를 먼저 알아봐 주고, 앞으로 무엇을 늘리고 무엇을 줄일지 말한다.
- 십 년 흐름의 판정은 자료 줄 그대로 말하고 점수를 매기지 않는다(점수는 해마다 흐름에만). 힘이 부치는 십 년이면 거기서 끝내지 말고, 그 안에서 숨통이 트이는 가까운 좋은 때([짚을 거리])를 이어서 말한다.
- 끝에는 앞으로 일 년 동안 붙들 것 하나를 준다.`,
};

/** 통화 AI 에 주는 전문 상담 규칙. 전문이 아닌 질문도 똑같이 답한다 */
export function fieldRules(persona, topic) {
  const fields = fieldsOf(persona, topic);
  if (!fields.length) return '';
  return '\n\n' + fields.map((f, i) => `[${i || !PERSONA_FIELD[persona] ? '손님이 고른 주제' : '전문 분야'} — ${FIELD_NAMES[f]}]\n` + RULES[f]).join('\n\n')
    + `\n\n[전문 자료 쓰는 법]
- 이 분야를 물으면 원고의 [전문 자료] 줄을 근거로 답하고, 때는 [분야별 때]에서 이 분야 줄을 쓴다. 자료 줄을 줄줄 읽지 말고 지금 질문에 맞는 한두 줄만 네 말투로 바꿔 말한다. 자료에 없는 것은 지어내지 않는다.
- 다른 분야를 물어도 미루지 않고 [상담 원고]로 똑같이 답한다. "나는 무슨 전문"이라고 자랑하지 않는다.
- 손님이 맞았다거나 위협받는다고 직접 말하면 풀이보다 안전이 먼저다. 사이가 나쁘다, 말을 안 한다 정도로는 꺼내지 않는다. 여성긴급전화 1366(24시간)이나 112 를 알려 준다.`;
}

// 손님 말에서 분야를 알아채 그 줄만 한 번 더 — "큰돈 언제 조심해?"에 자꾸 전체 흐름 날짜를 말했다(12-22)
const ASK = [
  ['money', /돈|계약|개업|가게|장사|사업|투자|대출|보증|매출|창업|동업/],
  ['job', /이직|취업|취직|회사|직장|시험|면접|합격|승진|원서|퇴사|알바/],
  ['family', /결혼|남편|아내|부부|이혼|시댁|처가|시어머니|장모/],
  ['love', /연애|썸|남자\s*친구|여자\s*친구|남친|여친|재회|헤어진|좋아하는 사람|그 사람|소개팅/],
];
export function askedTimes(brief, text) {
  const hit = ASK.filter(([, re]) => re.test(text)).map(([k]) => k);
  const when = /언제|몇 월|며칠|날짜|시기|나아질|괜찮아질|좋아질|풀릴/.test(text), years = /몇 년|몇 살|몇 해/.test(text), care = /조심|피해야|안 좋은|나쁜 때/.test(text);
  // 답에 쓸 날짜를 코드가 하나로 정해 준다 — 자료 줄만 보여 주면 다른 달을 지어내거나(12-22 도사 '2월'), 위로만 하다 끝났다(윤은채)
  const say = (d, what) => '★ 이번 답에 쓸 때는 이것 하나다: ' + what + ' = ' + d + '. 첫째나 둘째 문장에서 이 날짜를 그대로 말한다. 다른 달은 말하지 않는다.\n';
  if (hit.length > 1) return '';   // 두 분야가 섞이면 AI 가 고르게 둔다
  if (!hit.length) {
    if (!when || years) return '';
    const m = String(brief).match(care ? /앞으로 조심할 때:[^\n]*?그대로: "([^"]+)"/ : /앞으로 가장 가까운 좋은 때:[^\n]*?그대로: "([^"]+)"/);
    return m ? say('"' + m[1] + '"', care ? '조심할 때' : '좋아지는 때') : '';
  }
  const line = timesOf(brief).split('\n').find(l => l.startsWith(FIELD_NAMES[hit[0]] + ' ▸'));
  if (!line) return '';
  const part = line.slice(line.indexOf('▸') + 1).split(' / ');
  if (when && !years && part[care ? 1 : 0]) { const q = part[care ? 1 : 0].match(/^(.*?): ("[^"]+")/); if (q) return say(q[2], q[1].trim()); }
  return '★ 손님이 방금 물은 것은 이 분야다. 때를 말한다면 좋은 때든 조심할 때든 이 줄의 날짜만 쓴다 → ' + line + '\n';
}
