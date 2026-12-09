/**
 * /api/report — 메일 리포트 (메이크 대체, 2026-12-09)
 *
 *   POST {action:'start', order_id}     결제 완료 화면·무통장 크론이 부른다(메이크 웹훅 자리).
 *        주문표(pico DB orders)에 실제로 있고 결제된 주문만 받는다 — 아무나 불러 Claude 비용·스팸 메일을 만들지 못하게.
 *   POST {action:'run', job_id}         안에서만(x-report-key). Claude 한 단계 → 저장 → 다음 단계를 다시 부른다.
 *   GET  ?order_id=…&key=…              관리용 상태 보기
 *
 * 끝나면: A안 PDF → reports 보관함 저장 → Gmail 로 손님에게(사장님 숨은 사본). Gmail 설정 전이면 사장님 텔레그램에 PDF 링크만.
 * 실패하면 3번까지 다시 하고, 그래도 안 되면 사장님 텔레그램.
 * 환경변수: ANTHROPIC_KEY · SB_SERVICE_KEY(memox) · PICO_SB_SERVICE_KEY(주문표) · REPORT_KEY · NOTIFY_SHARED_KEY · (GMAIL_USER · GMAIL_APP_PASSWORD)
 */
import { waitUntil } from '@vercel/functions';
import { advance, payloadFromOrder, reportParts, chartSvg, planetsFor, stepCount } from './report-engine.js';
import { reportHtml, htmlToPdf } from './report-pdf.js';
import { sendReport, mailReady } from './report-mail.js';
// Hobby 요금제는 서버 기능 12개까지라 api/support.js 가 /api/report 를 받아 여기로 넘긴다(vercel.json rewrite)

const SB = 'https://ymghmfkqctckxxysxkvy.supabase.co';
const PICO = 'https://afktkixkbcirsknahbmx.supabase.co';
const SELF = process.env.REPORT_SELF_URL || 'https://fortuna-silk.vercel.app';
const PRODUCTS = ['light', 'premium', 'saju', 'saju_premium'];

const sbh = (key, extra = {}) => ({ apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra });
async function sb(path, init = {}, base = SB, key = process.env.SB_SERVICE_KEY) {
  const r = await fetch(`${base}/rest/v1/${path}`, { ...init, headers: sbh(key, init.headers || {}) });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error(`db ${r.status} ${String(t).slice(0, 200)}`);
  return d;
}
async function notify(type, title, message) {
  try {
    await fetch('https://fortuna.kkdmb7.workers.dev/notify-admin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Notify-Key': process.env.NOTIFY_SHARED_KEY || '' },
      body: JSON.stringify({ type, title, message, user_name: '메일 리포트' }) });
  } catch (e) {}
}
/** 다음 호출 부르기. 받는 쪽은 바로 202 로 답하니 금방 끝난다.
 *  Vercel 보안 검문(HTML 화면)에 막히면 JSON 이 안 온다 — 확인하고 다시. 그래도 안 되면 워커 크론(sweep)이 6분 뒤 깨운다. */
async function kickNow(jobId) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${SELF}/api/report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-report-key': process.env.REPORT_KEY, 'User-Agent': 'fortuna-report/1' }, body: JSON.stringify({ action: 'run', job_id: jobId }) });
      if ((r.headers.get('content-type') || '').includes('json')) return true;
    } catch (e) {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1)));
  }
  return false;
}
function kick(jobId) { waitUntil(kickNow(jobId)); }
const saveJob = (id, patch) => sb(`report_jobs?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }) });

async function finish(job, ctx) {
  const parts = reportParts(ctx);
  const svg = job.product === 'saju' ? '' : await chartSvg(ctx);
  const planets = job.product === 'saju' ? [] : await planetsFor(ctx);
  const pdf = await htmlToPdf(reportHtml({ product: job.product, payload: ctx.payload, parts, svg, planets }));
  const path = `${job.order_id}.pdf`;
  const up = await fetch(`${SB}/storage/v1/object/reports/${encodeURIComponent(path)}`, { method: 'POST', headers: { ...sbh(process.env.SB_SERVICE_KEY), 'Content-Type': 'application/pdf', 'x-upsert': 'true' }, body: Buffer.from(pdf) });
  if (!up.ok) throw new Error('PDF 저장 실패 ' + up.status);
  const sign = await fetch(`${SB}/storage/v1/object/sign/reports/${encodeURIComponent(path)}`, { method: 'POST', headers: sbh(process.env.SB_SERVICE_KEY), body: JSON.stringify({ expiresIn: 7 * 86400 }) }).then(r => r.json()).catch(() => ({}));
  const link = sign.signedURL ? `${SB}/storage/v1${sign.signedURL}` : '';
  const to = ctx.payload.recipient_email;
  const test = !!ctx.payload.test_only;
  let mailed = false;
  if (!test && to) mailed = await sendReport({ product: job.product, to, name: ctx.payload.client_name, pdf });
  await saveJob(job.id, { status: mailed ? 'done' : 'dry_done', pdf_path: path, mailed_to: mailed ? to : null, finished_at: new Date().toISOString(), ctx: { ...ctx, astro: undefined } });
  await notify('info', mailed ? '리포트 발송 완료' : (test ? '시험 리포트 완성' : '리포트 완성(메일 설정 전)'),
    `${job.product} · ${ctx.payload.client_name} · ${mailed ? to + ' 로 보냄' : (test ? '시험' : 'Gmail 설정 전이라 안 보냄')}\nPDF(7일): ${link}`);
}

async function runJob(job) {
  const ctx = job.ctx;
  try {
    // 글이 다 써졌으면 이번 호출은 PDF·메일만 (긴 글 단계와 한 호출에 묶으면 5분을 넘길 수 있다)
    if (ctx.pos >= stepCount(job.product)) { await finish(job, ctx); return; }
    await advance(ctx, process.env.ANTHROPIC_KEY || process.env.ANTHROPIC_API_KEY);
    await saveJob(job.id, { ctx: { ...ctx, astro: undefined }, pos: ctx.pos, attempts: 0, error: null, status: 'queued' });
    await kickNow(job.id);
  } catch (e) {
    const attempts = (job.attempts || 0) + 1;
    const msg = String(e && e.message || e).slice(0, 500);
    if (attempts < 3) { await saveJob(job.id, { attempts, error: msg, status: 'queued' }); await new Promise(r => setTimeout(r, 20000)); await kickNow(job.id); }
    else { await saveJob(job.id, { attempts, error: msg, status: 'failed' }); await notify('report_fail', '메일 리포트 실패', `${job.product} · 주문 ${job.order_id}\n${msg}`); }
  }
}

export default async function reportHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-report-key');
  if (req.method === 'OPTIONS') return res.status(200).end();
  try {
    if (req.method === 'GET') {
      if (req.query.key !== process.env.REPORT_KEY) return res.status(403).json({ error: 'forbidden' });
      const j = (await sb(`report_jobs?order_id=eq.${encodeURIComponent(req.query.order_id || '')}&select=id,order_id,product,status,pos,attempts,error,pdf_path,mailed_to,created_at,finished_at`))[0];
      return res.status(200).json({ ok: true, job: j || null, mail_ready: mailReady() });
    }
    const b = req.body || {};

    if (b.action === 'start') {
      const oid = String(b.order_id || '').slice(0, 80);
      const test = b.test === true && b.key === process.env.REPORT_KEY;   // 관리자 시험: 메일 안 보냄
      if (!oid) return res.status(400).json({ error: 'order_id required' });
      const o = (await sb(`orders?order_id=eq.${encodeURIComponent(oid)}&select=*`, {}, PICO, process.env.PICO_SB_SERVICE_KEY))[0];
      if (!o) return res.status(404).json({ error: 'no_order' });
      if (!test && !['paid', 'confirmed'].includes(o.status)) return res.status(409).json({ error: 'not_paid' });
      if (!PRODUCTS.includes(o.report_type)) return res.status(400).json({ error: 'unknown_product' });
      const exist = (await sb(`report_jobs?order_id=eq.${encodeURIComponent(oid)}&select=id,status`))[0];
      if (exist && !test) return res.status(200).json({ ok: true, already: exist.status });
      if (exist && test) await sb(`report_jobs?id=eq.${exist.id}`, { method: 'DELETE' });
      // 결제 화면이 같이 보낸 값(사주 계산 등)은 주문표에 없는 것만 보탠다
      const extra = {};
      for (const k of Object.keys(b.payload || {})) if (/^(saju_|dominant_planet|aspects_summary|planets_json)/.test(k)) extra[k] = b.payload[k];
      if (test) extra.test_only = true;
      const ctx = { product: o.report_type, pos: 0, payload: payloadFromOrder(o, extra), vars: {}, mods: {} };
      const job = (await sb('report_jobs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ order_id: oid, product: o.report_type, ctx, status: 'queued' }) }))[0];
      kick(job.id);
      return res.status(200).json({ ok: true, job_id: job.id });
    }

    if (b.action === 'sweep') {
      if (req.headers['x-report-key'] !== process.env.REPORT_KEY) return res.status(403).json({ error: 'forbidden' });
      const old = new Date(Date.now() - 6 * 60e3).toISOString();
      const stuck = await sb(`report_jobs?status=in.(running,queued)&updated_at=lt.${old}&select=id,order_id,product,attempts`);
      for (const j of stuck) {
        const attempts = (j.attempts || 0) + 1;
        if (attempts >= 3) { await saveJob(j.id, { attempts, status: 'failed', error: '멈춤 3번' }); await notify('report_fail', '메일 리포트 멈춤', `${j.product} · 주문 ${j.order_id}
세 번 멈춰서 중단`); }
        else { await saveJob(j.id, { attempts, status: 'queued', error: '멈춤 — 다시 깨움' }); kick(j.id); }
      }
      return res.status(200).json({ ok: true, woke: stuck.length });
    }

    if (b.action === 'run') {
      if (req.headers['x-report-key'] !== process.env.REPORT_KEY) return res.status(403).json({ error: 'forbidden' });
      const job = (await sb(`report_jobs?id=eq.${encodeURIComponent(b.job_id || '')}&select=*`))[0];
      if (!job || ['done', 'dry_done', 'failed'].includes(job.status)) return res.status(200).json({ ok: true, skip: true });
      if (job.status === 'running' && Date.now() - new Date(job.updated_at).getTime() < 5 * 60e3) return res.status(200).json({ ok: true, skip: 'busy' });
      await saveJob(job.id, { status: 'running' });
      // 바로 '받았음'만 답하고 일은 뒤에서 — 부른 쪽이 끝까지 기다리다 자기 시간 한도에 같이 끊기지 않게 (12-09 4단계 뒤 두 번 멈춤)
      waitUntil(runJob(job));
      return res.status(202).json({ ok: true, accepted: true });
    }
    return res.status(400).json({ error: 'bad_action' });
  } catch (e) {
    return res.status(500).json({ error: String(e && e.message || e).slice(0, 300) });
  }
}
