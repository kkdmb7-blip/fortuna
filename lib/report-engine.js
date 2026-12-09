/**
 * 메일 리포트 엔진 — 메이크(Make) 시나리오를 그대로 따라 한다 (2026-12-09)
 *   사장님: "메이크 안 쓰고 바로 … 메일을 쏴줄 수 있는 프로그래밍"
 *
 * 단계 목록은 lib/report-steps.json — 메이크 시나리오 4개에서 뽑은 그대로(지시문 한 글자도 안 바꿈).
 *   var/vars : 메이크 '변수 정하기' — {{…}} 를 채워 이름으로 저장
 *   http     : 메이크가 astrologyapi.com 에서 받던 별자리 데이터 → 포르투나 워커 우리 계산으로 바꿔 넣는다
 *   claude   : Claude 호출 (메이크와 같은 모델·max_tokens)
 * 메이크 문법은 {{모듈번호.이름}}·{{now}} 뿐이라 이름으로 찾아 넣으면 된다. data/textResponse 만 모듈 번호로 찾는다.
 *
 * 한 번 부를 때 Claude 한 단계까지만 한다(Vercel 시간 한도). 멈춘 자리(pos)와 값(ctx)은 report_jobs 에 저장.
 */
import STEPS from './report-steps.json' with { type: 'json' };

const WORKER = 'https://fortuna.kkdmb7.workers.dev';

export function stepCount(product) { return productSteps(product).length; }
export function productSteps(product) {
  const p = STEPS[product];
  if (!p) throw new Error('unknown product ' + product);
  return p.steps;
}

/** 주문 행 → 메이크 웹훅이 받던 값 이름 그대로 */
export function payloadFromOrder(o, extra = {}) {
  const kstNow = new Date(Date.now() + 9 * 3600e3);
  return {
    request_id: o.order_id, client_name: o.name || '', recipient_email: o.email || '',
    birth_info_raw: `${o.birthdate_raw || ''} (${o.calendar || '양력'}) ${o.birthtime_raw || `${o.hour}시 ${o.min}분`} ${o.birthplace || ''}`.trim(),
    birth_place_text: o.birthplace || '', place: o.place_en || '',
    year: o.year, month: o.month, day: o.day, hour: o.hour, min: o.min,
    lat: o.lat, lon: o.lon, tzone: o.tzone || 9, gender: o.gender || o.saju_gender || '',
    report_type: o.report_type, doc_name: `포르투나_${o.name || ''}`,
    dominant_planet: o.dominant_planet || '', aspects_summary: o.aspects_summary || '',
    planets_json: typeof o.planets_json === 'string' ? o.planets_json : JSON.stringify(o.planets_json || []),
    report_text: '', status: 'paid', payment_key: o.order_id,
    now: kstNow.toISOString().slice(0, 16).replace('T', ' '),
    ...extra,
  };
}

/** {{…}} 채우기 */
export function fill(tpl, ctx) {
  if (tpl == null) return '';
  return String(tpl).replace(/\{\{([^{}]+)\}\}/g, (_, expr) => {
    let e = expr.trim();
    let mod = null;
    const m = e.match(/^(\d+)\.(.+)$/);
    if (m) { mod = m[1]; e = m[2]; }
    e = e.replace(/^`|`$/g, '');
    if (mod && (e === 'data' || e === 'textResponse')) {
      const v = ctx.mods[mod];
      return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
    }
    if (ctx.vars[e] != null) return String(ctx.vars[e]);
    if (ctx.payload[e] != null) { const v = ctx.payload[e]; return typeof v === 'string' ? v : JSON.stringify(v); }
    return '';
  });
}

const signOf = (deg) => ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'][Math.floor(((deg % 360) + 360) % 360 / 30)];
async function wpost(path, body) {
  const r = await fetch(WORKER + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`worker ${path} ${r.status}`);
  return path === '/chart-svg' ? r.text() : r.json();
}

/** 메이크가 astrologyapi 에서 받던 것 → 우리 워커 계산 (한 번 계산해 ctx.astro 에 둔다) */
async function astroData(ctx) {
  if (ctx.astro) return ctx.astro;
  const p = ctx.payload;
  const b = { day: +p.day, month: +p.month, year: +p.year, hour: +p.hour, min: +p.min, lat: +p.lat, lon: +p.lon, tzone: +p.tzone || 9 };
  const [planets, aspects, plac] = await Promise.all([wpost('/astro', b), wpost('/astro/aspects', b), wpost('/placidus', b)]);
  const moon = await fetch(`${WORKER}/moon-phase?year=${b.year}&month=${b.month}&day=${b.day}`).then(r => r.json()).catch(() => ({}));
  const cusps = (plac && plac.cusps) || {};
  const houses = Object.keys(cusps).map(k => ({ house: +k, sign: signOf(cusps[k]), degree: +(+cusps[k]).toFixed(4) }));
  ctx.astro = {
    planets, aspects, moon,
    house_cusps: { houses, ascendant: cusps['1'], midheaven: cusps['10'], system: 'Placidus' },
    western_horoscope: { planets, houses, aspects, ascendant: cusps['1'], midheaven: cusps['10'] },
    geo: { place_name: p.birth_place_text || p.place, latitude: b.lat, longitude: b.lon, timezone: b.tzone },
  };
  return ctx.astro;
}
async function httpStep(s, ctx) {
  const a = await astroData(ctx);
  const u = s.url || '';
  if (/planets\/tropical/.test(u)) return a.planets;
  if (/house_cusps/.test(u)) return a.house_cusps;
  if (/moon_phase/.test(u)) return a.moon;
  if (/western_horoscope/.test(u)) return a.western_horoscope;
  if (/natal_wheel_chart/.test(u)) return { status: true, chart_note: '출생 차트 그림은 리포트 PDF 에 함께 들어갑니다' };
  if (/geo_details/.test(u)) return a.geo;
  return {};
}

/** 사주 상품인데 결제 화면이 사주 값을 안 실어 보냈으면(무통장 입금 크론 등) 워커로 계산해 채운다 */
export async function ensureSaju(ctx) {
  const p = ctx.payload;
  if (p.saju_pillars) return;
  const g = /^(f|여|female)/i.test(String(p.gender || p.saju_gender || '')) ? 'F' : 'M';
  const pad = (n) => String(n).padStart(2, '0');
  const sd = await wpost('/saju-test', { birth: `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour == null || p.hour === "" ? 12 : p.hour)}:${pad(p.min == null || p.min === "" ? 0 : p.min)}:00`, gender: g, calendar: /음/.test(p.birth_info_raw || '') ? 'lunar' : 'solar' });
  Object.assign(p, {
    saju_pillars: sd.summary && sd.summary.pillars ? JSON.stringify(sd.summary.pillars) : '',
    saju_strength: (sd.summary && sd.summary.strength) || '', saju_zodiac: (sd.summary && sd.summary.zodiac) || '',
    saju_yongshin_primary: (sd.yongshin && sd.yongshin.primary_kor) || '', saju_yongshin_secondary: (sd.yongshin && sd.yongshin.secondary_kor) || '',
    saju_five_pct: JSON.stringify(sd.five_pct || {}), saju_geokguk: JSON.stringify(sd.geokguk || {}),
    saju_big_luck: JSON.stringify((sd.big_luck || []).slice(0, 5)), saju_data_full: JSON.stringify(sd),
    saju_lucky: JSON.stringify(sd.lucky || {}), saju_branch_relations: JSON.stringify(sd.branch_relations_kor || []),
    saju_zodiac_compatibility: JSON.stringify(sd.zodiac_compatibility || {}),
  });
}

/**
 * Claude 한 단계. 긴 단계(16000토큰)는 5분 한도를 넘길 수 있어서 흘려 받으며(stream) 시간을 잰다.
 * budgetMs 가 다 되면 거기까지 쓴 글을 돌려주고(complete:false), 다음 호출이 그 글을 앞에 깔고(assistant 미리 채우기) 이어 쓴다.
 */
async function claude(s, ctx, key, budgetMs) {
  const prev = (ctx.partial && ctx.partial[s.id]) || '';
  const messages = (s.messages || []).map(m => ({ role: m.role || 'user', content: typeof m.content === 'string' ? fill(m.content, ctx) : fill(JSON.stringify(m.content), ctx) }));
  const prefill = prev.replace(/\s+$/, '');
  if (prefill) messages.push({ role: 'assistant', content: prefill });
  const used = prev ? Math.ceil(prev.length / 1.5) : 0;   // 한글 대략 1.5자=1토큰
  const body = { model: s.model || 'claude-haiku-4-5-20251001', max_tokens: Math.max(1024, (s.max_tokens || 8192) - used), messages, stream: true };
  const sys = s.system && s.system !== 'undefined' ? fill(s.system, ctx) : '';
  if (sys) body.system = sys;
  if (s.temperature != null && s.temperature !== '') body.temperature = +s.temperature;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), budgetMs);
  let text = '', stop = null;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ac.signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(`claude ${s.name} ${r.status}: ${t.slice(0, 200)}`); }
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        let ev; try { ev = JSON.parse(line.slice(5)); } catch { continue; }
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') text += ev.delta.text;
        else if (ev.type === 'message_delta' && ev.delta) stop = ev.delta.stop_reason || stop;
        else if (ev.type === 'error') throw new Error(`claude ${s.name} stream: ${JSON.stringify(ev.error).slice(0, 200)}`);
      }
    }
  } catch (e) {
    if (!(e && e.name === 'AbortError')) throw e;
  } finally { clearTimeout(timer); }
  const full = (prefill ? prefill + (/^\s/.test(text) ? '' : '') : '') + text;
  if (!stop) {   // 시간이 다 돼서 끊음 — 쓴 데까지 저장
    if (!text.trim() && !prev) throw new Error(`claude ${s.name}: 시간 안에 한 글자도 못 받음`);
    return { text: full, complete: false };
  }
  if (!full.trim()) throw new Error(`claude ${s.name}: 빈 답`);
  return { text: full, complete: true };
}

/**
 * 다음 Claude 단계 하나까지 진행한다. 반환: { done } — done 이면 ctx.vars.final_report_text 가 완성본
 * ctx = { product, pos, payload, vars, mods, astro }
 */
export async function advance(ctx, anthropicKey, budgetMs = 170000) {
  const steps = productSteps(ctx.product);
  if (/saju/.test(ctx.product)) await ensureSaju(ctx);
  while (ctx.pos < steps.length) {
    const s = steps[ctx.pos];
    if (s.kind === 'var') ctx.vars[s.name] = fill(s.value, ctx);
    else if (s.kind === 'vars') for (const v of s.vars || []) ctx.vars[v.name] = fill(v.value, ctx);
    else if (s.kind === 'http') ctx.mods[s.id] = await httpStep(s, ctx);
    else if (s.kind === 'claude') {
      const r = await claude(s, ctx, anthropicKey, budgetMs);
      ctx.partial = ctx.partial || {};
      if (!r.complete) { ctx.partial[s.id] = r.text; return { done: false, did: s.name + ' (이어 쓰기)' }; }
      delete ctx.partial[s.id];
      ctx.mods[s.id] = r.text;
      ctx.pos++;
      return { done: ctx.pos >= steps.length, did: s.name };
    }
    ctx.pos++;
  }
  return { done: true };
}

/** 단계 이름 → 본문 덩어리(PDF 소제목용) */
export function reportParts(ctx) {
  const v = ctx.vars;
  const order = [
    ['claude_step1_partA', '1부'], ['claude_step2_partB', '2부'], ['claude_step3_partC', '3부'],
    ['claude_step4_part_D', '4부'], ['claude_step4_partD', '4부'], ['claude_step5_finalwrap', '마무리'],
  ];
  const seen = new Set(), parts = [];
  for (const [k, label] of order) {
    const t = v[k]; if (!t || seen.has(t)) continue; seen.add(t); parts.push({ label, text: t });
  }
  return parts;
}
export async function chartSvg(ctx) {
  if (!ctx.payload.lat) return '';
  const p = ctx.payload;
  try { return await wpost('/chart-svg', { day: +p.day, month: +p.month, year: +p.year, hour: +p.hour, min: +p.min, lat: +p.lat, lon: +p.lon, tzone: +p.tzone || 9 }); } catch (e) { return ''; }
}
/** PDF 앞쪽 행성 표용 */
export async function planetsFor(ctx) {
  if (!ctx.payload.lat) return [];
  const p = ctx.payload;
  try { return await wpost('/astro', { day: +p.day, month: +p.month, year: +p.year, hour: +p.hour, min: +p.min, lat: +p.lat, lon: +p.lon, tzone: +p.tzone || 9 }); } catch (e) { return []; }
}
