/**
 * /api/report — 종합 리포트 (2026-12-22)
 *
 *   POST {action:'order', user_id, who}   결제 전에 주문을 만든다 → { order_id, job_id, price }
 *   POST {action:'paid', order_id}        결제 뒤 화면이 부른다. 포트원에 직접 물어 확인된 것만 글쓰기를 시작한다
 *   GET  ?job=…                           읽는 화면. 다 쓴 장부터 준다
 *   GET  ?user_id=…                       마이페이지 목록
 *   POST {action:'free', who}             무료 점성술 3쪽(선착순, 로그인 없음) → { id }. GET ?free=<id> 로 읽고 ?free=left 로 남은 자리를 본다
 *   POST {action:'run'|'sweep'}           안에서만(x-report-key). sweep 은 포르투나 워커 5분 크론이 부른다
 *
 * 화면이 닫혀도 된다: 포트원 웹훅(api/payment/notify)과 sweep 이 결제 확인을 대신 하고, 멈춘 글쓰기를 다시 깨운다.
 * 함수 12개 한도라 api/support.js 가 받아 여기로 넘긴다(vercel.json rewrite).
 */
import { createHmac } from 'node:crypto';
import { owner } from './owner.js';
import { waitUntil } from '@vercel/functions';
import { priceNow, FULL_PRICE, CHAPTERS, ROUNDS, buildFacts, writeChapter, writerReady } from './total-report.js';
import { reportHtml, htmlToPdf } from './report-pdf.js';
import { FREE_LIMIT, PARTS, buildFreeFacts, writeFree } from './free-report.js';

const SB = 'https://ymghmfkqctckxxysxkvy.supabase.co';
const SELF = process.env.REPORT_SELF_URL || 'https://fortuna-silk.vercel.app';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORIGINS = ['https://picolab.kr', 'https://www.picolab.kr'];
const key = () => process.env.SB_SERVICE_KEY;
const aiKey = () => process.env.ANTHROPIC_KEY || process.env.ANTHROPIC_API_KEY;
const sbh = (extra = {}) => ({ apikey: key(), Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json', ...extra });

async function sb(path, init = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { ...init, headers: sbh(init.headers || {}) });
  const t = await r.text();
  if (!r.ok) throw new Error(`db ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
const patch = (id, p, cond = '') => sb(`report_jobs?id=eq.${id}${cond}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ ...p, updated_at: new Date().toISOString() }) });
async function notify(type, title, message) {
  try {
    await fetch('https://fortuna.kkdmb7.workers.dev/notify-admin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notify-Key': process.env.NOTIFY_SHARED_KEY || '' }, body: JSON.stringify({ type, title, message, user_name: '종합 리포트' }) });
  } catch (e) {}
}
/** 다음 호출 부르기. 받는 쪽은 바로 202 로 답한다. 안 되면 sweep 이 6분 뒤 깨운다 */
async function kick(id) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${SELF}/api/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-report-key': process.env.REPORT_KEY, 'User-Agent': 'fortuna-report/2' }, body: JSON.stringify({ action: 'run', job_id: id }) });
      if ((r.headers.get('content-type') || '').includes('json')) return;
      console.warn('[report] 다음 호출이 막힘', r.status, id);
    } catch (e) { console.warn('[report] 다음 호출 실패', e.message, id); }
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
}

/** 포트원에 물어 결제가 확인되면 글쓰기를 시작한다. 여러 번 불려도 한 번만 시작한다 */
export async function confirmPaid(orderId) {
  const job = (await sb(`report_jobs?order_id=eq.${encodeURIComponent(orderId)}&product=eq.total&select=id,status,ctx`))[0];
  if (!job) return { error: 'no_order' };
  if (job.status !== 'unpaid') return { ok: true, job_id: job.id };
  const secret = process.env.PORTONE_SECRET_KEY || process.env.PORTONE_SECRET;
  const r = await fetch(`https://api.portone.io/payments/${encodeURIComponent(orderId)}`, { headers: { Authorization: `PortOne ${secret}` } });
  const p = await r.json().catch(() => ({}));
  if (!r.ok || p.status !== 'PAID') return { error: 'not_paid', status: p.status || r.status };
  const price = job.ctx.price || FULL_PRICE; // 주문할 때 보여 준 값
  if (((p.amount && p.amount.total) || 0) !== price) { await notify('report_fail', '종합 리포트 결제 금액이 다름', `${orderId} · ${JSON.stringify(p.amount)}`); return { error: 'amount_mismatch' }; }
  const won = await patch(job.id, { status: 'queued' }, '&status=eq.unpaid');
  if (won && won.length) {
    waitUntil(kick(job.id));
    waitUntil(notify('info', '종합 리포트 결제', `${job.ctx.who.name} · ${price.toLocaleString()}원`));
  }
  return { ok: true, job_id: job.id };
}

async function finish(job, ctx) {
  const w = ctx.who, date = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const pdf = await htmlToPdf(reportHtml({
    name: w.name, date, show: ctx.show,
    birth: `${w.year}년 ${w.month}월 ${w.day}일 ${w.hour == null ? '시간 모름' : `${String(w.hour).padStart(2, '0')}:${String(w.minute || 0).padStart(2, '0')}`}`,
    chapters: CHAPTERS.map((c, i) => ({ title: c.title, text: ctx.text[i] })),
  }));
  const path = `total/${job.id}.pdf`;
  const up = await fetch(`${SB}/storage/v1/object/reports/${path}`, { method: 'POST', headers: sbh({ 'Content-Type': 'application/pdf', 'x-upsert': 'true' }), body: Buffer.from(pdf) });
  if (!up.ok) throw new Error('PDF 저장 실패 ' + up.status);
  await patch(job.id, { status: 'done', pdf_path: path, error: null, finished_at: new Date().toISOString(), ctx: { ...ctx, facts: undefined } });
  await notify('info', '종합 리포트 완성', `${w.name} · ${ctx.text.join('').length.toLocaleString()}자${ctx.test ? ' · 시험' : ''}`);
}

async function runJob(job, t0 = Date.now()) {
  const ctx = job.ctx;
  try {
    ctx.text = ctx.text || CHAPTERS.map(() => null);
    if (!ctx.facts) { const f = await buildFacts(ctx.who); ctx.facts = f.text; ctx.show = f.show; await patch(job.id, { ctx }); }
    const round = ROUNDS.find(r => r.some(i => !ctx.text[i]));
    if (!round) return await finish(job, ctx);
    let saving = Promise.resolve();
    const res = await Promise.allSettled(round.filter(i => !ctx.text[i]).map(async i => {
      const c = await writeChapter(i, ctx.facts, ctx.text, aiKey());
      ctx.text[i] = c.text; (ctx.usage = ctx.usage || []).push([i, c.usage.input_tokens, c.usage.cache_read_input_tokens, c.usage.output_tokens]);
      await (saving = saving.then(() => patch(job.id, { ctx, pos: ctx.text.filter(Boolean).length }))); // 다 쓴 장은 바로 저장
    }));
    const bad = res.find(x => x.status === 'rejected');
    if (bad) throw bad.reason;
    // 5분 한도 안에서 여유가 있으면 이 자리에서 이어 한다(다음 호출이 사라져 멈추는 일을 줄인다). 한 묶음은 길어야 2분 남짓
    if (Date.now() - t0 < 110e3) { await patch(job.id, { attempts: 0, error: null }); return await runJob({ ...job, attempts: 0 }, t0); }
    await patch(job.id, { status: 'queued', attempts: 0, error: null });
    await kick(job.id);
  } catch (e) {
    const attempts = (job.attempts || 0) + 1, error = String((e && e.message) || e).slice(0, 500);
    if (attempts < 4) { await patch(job.id, { attempts, error, status: 'queued' }); await new Promise(r => setTimeout(r, 15000)); await kick(job.id); }
    else { await patch(job.id, { attempts, error, status: 'failed' }); await notify('report_fail', '종합 리포트 실패 — 손님이 돈을 냈어요', `${ctx.who.name} · 주문 ${job.order_id}\n${error}`); }
  }
}

/** 화면이 보낸 생일 확인 */
function cleanWho(w) {
  const n = (v, a, b) => { const x = Number(v); if (!Number.isInteger(x) || x < a || x > b) throw new Error('생년월일을 확인해 주세요'); return x; };
  const year = n(w.year, 1920, new Date().getFullYear()), month = n(w.month, 1, 12), day = n(w.day, 1, 31);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) throw new Error('없는 날짜예요');
  const known = !(w.hour == null || w.hour === '' || w.hour === 'unknown');
  const f = (v, d) => (Number.isFinite(Number(v)) && Number(v) ? Number(v) : d);
  return { name: String(w.name || '손님').replace(/[<>\n\r\[\]]/g, '').trim().slice(0, 20) || '손님', year, month, day, hour: known ? n(w.hour, 0, 23) : null, minute: known ? n(w.minute || 0, 0, 59) : 0, gender: /^(f|여)/i.test(w.gender || '') ? 'F' : 'M', lat: f(w.lat, 37.5665), lon: f(w.lon, 126.978) };
}

// ── 무료 점성술 3쪽 (스레드 이벤트) ─────────────────────────
const mark = s => createHmac('sha256', process.env.REPORT_KEY || 'free').update(s).digest('hex').slice(0, 32);
const FREE = 'report_jobs?product=eq.astro_free&ctx->>test=is.null&status=neq.failed';
const freeLeft = async () => Math.max(0, FREE_LIMIT - (await sb(`${FREE}&select=id&limit=${FREE_LIMIT}`)).length);
/** 기다리는 것만 잡아서 쓴다. 두 번까지 해 보고 안 되면 알린다 */
async function runFree(id) {
  const won = await patch(id, { status: 'running' }, '&product=eq.astro_free&status=eq.queued');
  if (!won || !won.length) return;
  const { ctx, attempts } = won[0];
  try {
    const f = await buildFreeFacts(ctx.who);
    const w = await writeFree(f.text, f.year, aiKey());
    await patch(id, { status: 'done', error: null, finished_at: new Date().toISOString(), ctx: { ...ctx, year: f.year, signs: f.signs, parts: w.parts, usage: w.usage } });
  } catch (e) {
    const n = (attempts || 0) + 1, error = String((e && e.message) || e).slice(0, 500);
    await patch(id, { attempts: n, error, status: n < 2 ? 'queued' : 'failed' });
    if (n < 2) return runFree(id);
    await notify('report_fail', '무료 점성술 리포트를 못 썼어요', /credit balance/i.test(error) ? 'AI(앤트로픽) 충전금이 바닥났어요.' : error);
  }
}
async function freeOrder(req, res, b, test) {
  let who; try { who = cleanWho(b.who || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
  // 한 사람 한 번: 같은 이름·생일·성별이면 처음 만든 글을 다시 보여 준다
  const order_id = (test ? 'FREETEST-' : 'FREE-') + mark([who.name.replace(/\s/g, ''), who.year, who.month, who.day, who.gender].join('|'));
  const old = (await sb(`report_jobs?order_id=eq.${order_id}&select=id,status`))[0];
  if (old && old.status !== 'failed') return res.status(200).json({ id: old.id });
  const ip = mark('ip' + (req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0]));
  // 이름을 바꾸거나 새 창으로 또 받는 것을 막는다: 같은 인터넷 주소 + 같은 기기 종류는 행사 내내 한 번
  const dev = mark('dev' + ip + String(req.headers['user-agent'] || ''));
  if (!test) {
    if ((await sb(`${FREE}&ctx->>dev=eq.${dev}&select=id&limit=1`)).length) return res.status(409).json({ error: 'used' });
    if (!(await freeLeft())) return res.status(410).json({ error: 'closed' });
    // 기기를 바꿔 가며 받는 것. 통신사 주소와 집 와이파이는 여럿이 같이 쓰므로 하루 다섯까지 둔다
    const mine = await sb(`report_jobs?product=eq.astro_free&ctx->>ip=eq.${ip}&created_at=gt.${new Date(Date.now() - 864e5).toISOString()}&select=id&limit=5`);
    if (mine.length >= 5) return res.status(429).json({ error: '오늘은 여기까지 받을 수 있어요. 내일 다시 와 주세요.' });
  }
  let id = old && old.id;
  if (id) await patch(id, { status: 'queued', attempts: 1, error: null }, '&status=eq.failed');
  else {
    const made = await sb('report_jobs?on_conflict=order_id', { method: 'POST', headers: { Prefer: 'return=representation,resolution=ignore-duplicates' }, body: JSON.stringify({ order_id, product: 'astro_free', status: 'queued', ctx: { who, ip, dev, ...(test ? { test: true } : {}) } }) });
    id = ((made && made[0]) || (await sb(`report_jobs?order_id=eq.${order_id}&select=id`))[0]).id;
  }
  waitUntil(runFree(id));
  return res.status(200).json({ id });
}
async function freeRead(res, id, inside) {
  if (id === 'left') return res.status(200).json({ left: await freeLeft() });
  if (!UUID.test(id)) return res.status(400).json({ error: 'bad_id' });
  const j = (await sb(`report_jobs?id=eq.${id}&product=eq.astro_free&select=status,ctx,error,attempts,updated_at`))[0];
  if (!j) return res.status(404).json({ error: 'no_job' });
  // 쓰다가 끊긴 글은 읽는 화면이 다시 깨운다
  if (/queued|running/.test(j.status) && Date.now() - new Date(j.updated_at) > 290e3) {
    const again = (j.attempts || 0) < 2 ? await patch(id, { status: 'queued', attempts: (j.attempts || 0) + 1 }, `&status=eq.${j.status}&updated_at=eq.${encodeURIComponent(j.updated_at)}`) : await patch(id, { status: 'failed', error: '여러 번 멈춤' });
    if (again && again[0] && again[0].status === 'queued') waitUntil(runFree(id));
  }
  const c = j.ctx;
  return res.status(200).json({ status: j.status, name: c.who.name, who: c.who, year: c.year, signs: c.signs || null, parts: (c.parts || []).map((t, i) => ({ title: i === 2 ? `${c.year}년` : PARTS[i], text: t })), ...(inside ? { error: j.error, usage: c.usage } : {}) });
}

export default async function reportHandler(req, res) {
  const origin = req.headers.origin || '', inside = req.headers['x-report-key'] === process.env.REPORT_KEY && !!process.env.REPORT_KEY;
  res.setHeader('Access-Control-Allow-Origin', ORIGINS.includes(origin) ? origin : ORIGINS[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(200).end();
  try {
    if (req.method === 'GET') {
      if (req.query.free) return await freeRead(res, String(req.query.free), inside);
      if (UUID.test(req.query.user_id || '')) {
        if (!(await owner(req, res, req.query.user_id))) return;
        const list = await sb(`report_jobs?product=eq.total&status=neq.unpaid&ctx->>user_id=eq.${req.query.user_id}&select=id,status,created_at,name:ctx->who->>name&order=created_at.desc&limit=50`);
        return res.status(200).json({ list });
      }
      if (!UUID.test(req.query.job || '')) return res.status(400).json({ error: 'bad_job' });
      const j = (await sb(`report_jobs?id=eq.${req.query.job}&product=eq.total&select=status,pdf_path,ctx,error,attempts,updated_at`))[0];
      if (!j) return res.status(404).json({ error: 'no_job' });
      // 기다리는 상태로 40초 넘게 있으면 신호가 사라진 것 — 읽고 있는 화면이 다시 깨운다(중복은 run 이 막는다)
      if (j.status === 'queued' && Date.now() - new Date(j.updated_at) > 40e3) waitUntil(kick(req.query.job));
      let pdf = null;
      if (j.pdf_path) {
        const s = await fetch(`${SB}/storage/v1/object/sign/reports/${j.pdf_path}`, { method: 'POST', headers: sbh(), body: JSON.stringify({ expiresIn: 3600 }) }).then(r => r.json()).catch(() => ({}));
        if (s.signedURL) pdf = `${SB}/storage/v1${s.signedURL}&download=${encodeURIComponent(`종합리포트_${j.ctx.who.name}.pdf`)}`;
      }
      const text = j.ctx.text || [];
      return res.status(200).json({ status: j.status, name: j.ctx.who.name, show: j.ctx.show || null, chapters: CHAPTERS.map((c, i) => ({ title: c.title, text: text[i] || null })), pdf, ...(inside ? { error: j.error, attempts: j.attempts, usage: j.ctx.usage } : {}) });
    }
    const b = req.body || {};
    if (b.action === 'free') {
      const test = b.test === true && inside;
      if (!test && !ORIGINS.includes(origin)) return res.status(403).json({ error: 'origin' });
      return await freeOrder(req, res, b, test);
    }
    if (b.action === 'order') {
      const test = b.test === true && inside;
      if (!test && !ORIGINS.includes(origin)) return res.status(403).json({ error: 'origin' });
      if (!UUID.test(b.user_id || '')) return res.status(401).json({ error: '로그인이 필요해요' });
      if (!test && !(await owner(req, res, b.user_id))) return;
      let who; try { who = cleanWho(b.who || {}); } catch (e) { return res.status(400).json({ error: e.message }); }
      // 글을 쓸 수 없는 때에는 돈을 받지 않는다 (2026-12-22 시험 중 AI 충전금이 바닥난 일이 있었다)
      const down = test ? null : await writerReady(aiKey());
      if (down) {
        waitUntil(notify('report_fail', '종합 리포트를 팔 수 없어요', /credit balance/i.test(down) ? 'AI(앤트로픽) 충전금이 바닥났어요. 충전하면 바로 다시 팔 수 있어요.' : down));
        return res.status(503).json({ error: '지금은 글을 쓸 수 없어 결제를 받지 않고 있어요. 조금 뒤에 다시 와 주세요.' });
      }
      const price = priceNow();
      const order_id = `TOTAL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const job = (await sb('report_jobs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ order_id, product: 'total', status: test ? 'queued' : 'unpaid', ctx: { who, user_id: b.user_id, price, ...(test ? { test: true } : {}) } }) }))[0];
      if (test) waitUntil(kick(job.id));
      return res.status(200).json({ order_id, job_id: job.id, price });
    }
    if (b.action === 'paid') {
      const r = await confirmPaid(String(b.order_id || '').slice(0, 60));
      return res.status(r.ok ? 200 : 402).json(r);
    }
    if (!inside) return res.status(403).json({ error: 'forbidden' });
    if (b.action === 'run') {
      if (!UUID.test(b.job_id || '')) return res.status(400).json({ error: 'bad_job' });
      // 상태를 바꾸는 데 성공한 호출만 일한다(같은 작업이 두 번 돌지 않게)
      const won = await patch(b.job_id, { status: 'running' }, '&product=eq.total&status=eq.queued');
      if (!won || !won.length) return res.status(200).json({ ok: true, skip: true });
      waitUntil(runJob(won[0]));
      return res.status(202).json({ ok: true });
    }
    if (b.action === 'remove_test') { // 시험으로 만든 것만 지운다
      if (!UUID.test(b.job_id || '')) return res.status(400).json({ error: 'bad_job' });
      await sb(`report_jobs?id=eq.${b.job_id}&product=in.(total,astro_free)&ctx->>test=eq.true`, { method: 'DELETE' });
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'sweep') {
      const ago = m => new Date(Date.now() - m * 60e3).toISOString();
      const stuck = await sb(`report_jobs?product=eq.total&status=in.(running,queued)&updated_at=lt.${ago(6)}&select=id,order_id,attempts`);
      for (const j of stuck) {
        const attempts = (j.attempts || 0) + 1;
        if (attempts >= 6) { await patch(j.id, { attempts, status: 'failed', error: '여러 번 멈춤' }); await notify('report_fail', '종합 리포트 멈춤 — 손님이 돈을 냈어요', `주문 ${j.order_id}`); }
        else { await patch(j.id, { attempts, status: 'queued' }); waitUntil(kick(j.id)); }
      }
      // 충전금이 바닥나 멈춘 주문은 충전되면 저절로 이어 쓴다
      const broke = await sb('report_jobs?product=eq.total&status=eq.failed&error=ilike.*credit%20balance*&select=id&limit=10');
      if (broke.length && !(await writerReady(aiKey()))) for (const j of broke) { await patch(j.id, { status: 'queued', attempts: 0, error: null }); waitUntil(kick(j.id)); }
      // 결제하고 화면을 닫은 손님: 아직 '결제 전'인 최근 주문을 포트원에 물어본다
      const open = await sb(`report_jobs?product=eq.total&status=eq.unpaid&created_at=gt.${ago(180)}&created_at=lt.${ago(4)}&select=order_id&order=created_at.desc&limit=5`);
      for (const o of open) await confirmPaid(o.order_id).catch(() => {});
      await sb(`report_jobs?product=eq.total&status=eq.unpaid&created_at=lt.${ago(3 * 1440)}`, { method: 'DELETE' });
      await sb(`report_jobs?product=eq.astro_free&created_at=lt.${ago(90 * 1440)}`, { method: 'DELETE' }); // 무료 글은 90일 뒤 지운다(개인정보처리방침)
      return res.status(200).json({ ok: true, woke: stuck.length, checked: open.length });
    }
    return res.status(400).json({ error: 'bad_action' });
  } catch (e) {
    console.error('[report]', e);
    return res.status(500).json({ error: '잠시 문제가 생겼어요. 다시 시도해 주세요.' });
  }
}
