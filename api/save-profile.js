// fortuna-silk.vercel.app/api/save-profile
// 카카오 유저 프로필 저장 + 이벤트 로깅 + 구독 관리 (12함수 한도 통합)

import { owner } from '../lib/owner.js';

const SB_URL = 'https://ymghmfkqctckxxysxkvy.supabase.co';
const PO_API = 'https://api.portone.io';
const CHANNEL_KEY = 'channel-key-c7608d6b-f758-4bbb-a0ad-252c5141c50c';
const PLANS = {
  monthly_5000:  { name: '포르투나 월정액 Basic', price: 9900,  orb: 5000 },
  monthly_12000: { name: '포르투나 월정액 Pro',   price: 19900, orb: 12000 },
};

const _CORS_ALLOWED = ['https://picolab.kr','https://www.picolab.kr','https://kkdmb7-blip.github.io','https://fortuna-silk.vercel.app'];
export default async function handler(req, res) {
  const _origin = req.headers.origin || '';
  res.setHeader('Access-Control-Allow-Origin', _CORS_ALLOWED.includes(_origin) ? _origin : _CORS_ALLOWED[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const SB_KEY = process.env.SB_SERVICE_KEY;
  if (!SB_KEY) return res.status(500).json({ error: 'Server config error' });
  const sbH = { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' };

  // ── GET ?action=subscription: 구독 상태 조회 ──
  if (req.method === 'GET' && req.query.action === 'subscription') {
    const user_id = await owner(req, res, req.query.user_id);
    if (!user_id) return;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(user_id)}&status=eq.active&order=created_at.desc&limit=1`, { headers: sbH });
      const data = await r.json();
      return res.status(200).json(Array.isArray(data) && data[0] ? data[0] : null);
    } catch (e) { return res.status(500).json({ error: e.message }); }
  }

  // ── DELETE ?action=subscription: 구독 취소 ──
  if (req.method === 'DELETE' && req.query.action === 'subscription') {
    const user_id = await owner(req, res, (req.body || {}).user_id);
    if (!user_id) return;
    try {
      await fetch(`${SB_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(user_id)}&status=eq.active`, { method: 'PATCH', headers: sbH, body: JSON.stringify({ status: 'cancelled', cancelled_at: new Date().toISOString() }) });
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // ── POST ?action=charge: PortOne 영수증 검증 + Orb 안전 충전 ──
  // (charge.html 의 anon UPSERT 위협 차단 — Vercel 12 함수 한도 내 통합)
  if (req.query.action === 'charge') {
    const PACKS_CHARGE = {
      'pack_first_1plus1': { price: 5500,  orb: 500,   bonus: 500, firstOnly: true },
      'pack_950':          { price: 9900,  orb: 950 },
      'pack_1650':         { price: 16500, orb: 1650 },
      'pack_2200':         { price: 22000, orb: 2200 },
      'pack_3300':         { price: 33000, orb: 3300 },
      'pack_5500':         { price: 49900, orb: 5500 },
      'pack_10000':        { price: 79900, orb: 10000 },
    };
    const UUID_RE_C = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const { user_id, payment_id, pack_id } = req.body || {};
    if (!user_id || !payment_id || !pack_id) return res.status(400).json({ error: 'missing_params' });
    if (!UUID_RE_C.test(user_id)) return res.status(400).json({ error: 'invalid_user_id' });
    const pack = PACKS_CHARGE[pack_id];
    if (!pack) return res.status(400).json({ error: 'invalid_pack' });

    // env 이름이 PORTONE_SECRET_KEY 로 등록된 경우 (기존 구독 부분과 통일) + 호환 fallback
    const PORTONE_SECRET = process.env.PORTONE_SECRET_KEY || process.env.PORTONE_SECRET;
    if (!PORTONE_SECRET) return res.status(500).json({ error: 'portone_not_configured' });
    try {
      const verifyRes = await fetch(`${PO_API}/payments/${encodeURIComponent(payment_id)}`, {
        headers: { 'Authorization': `PortOne ${PORTONE_SECRET}` }
      });
      if (!verifyRes.ok) return res.status(402).json({ error: 'portone_verify_failed' });
      const payment = await verifyRes.json();
      if (payment.status !== 'PAID') return res.status(402).json({ error: 'payment_not_paid', portone_status: payment.status });
      const paidAmount = (payment.amount && (payment.amount.total || payment.amount.paid)) || 0;
      if (paidAmount !== pack.price) return res.status(402).json({ error: 'amount_mismatch', expected: pack.price, got: paidAmount });

      // 지급은 DB 함수 한 번으로 (2026-12-26): 같은 결제번호는 누가 불러도 한 번만, 동시에 와도 정확.
      // 예전 방식(읽고 더해 upsert)은 이미 잔액 줄이 있는 손님에게 고유 칸 충돌로 실패했다.
      const g = await fetch(`${SB_URL}/rest/v1/rpc/orb_charge`, {
        method: 'POST', headers: sbH,
        body: JSON.stringify({ p_user: user_id, p_orb: pack.orb, p_bonus: pack.firstOnly ? (pack.bonus || 0) : 0, p_payment: payment_id, p_pack: pack_id })
      });
      const out = await g.json().catch(() => null);
      if (!g.ok || !out || !out.ok) {
        console.error('[charge] 지급 실패', g.status, JSON.stringify(out).slice(0, 300));
        return res.status(500).json({ error: 'grant_failed' });
      }
      if (out.duplicate) return res.status(200).json({ ok: true, duplicate: true, balance: out.balance, new_balance: out.balance, total_orb: pack.orb });
      return res.status(200).json({ ok: true, total_orb: out.total_orb, new_balance: out.balance });
    } catch (e) {
      console.error('[save-profile charge] error:', e);
      return res.status(500).json({ error: 'server_error', detail: e.message });
    }
  }

  // ── POST ?action=log: 이벤트 로깅 ──
  if (req.query.action === 'log') {
    const { user_id, event_type, properties } = req.body || {};
    if (!event_type) return res.status(400).json({ error: 'event_type required' });
    try {
      await fetch(`${SB_URL}/rest/v1/user_events`, { method: 'POST', headers: { ...sbH, 'Prefer': 'return=minimal' }, body: JSON.stringify({ user_id: user_id || null, event_type, properties: properties || {} }) });
      return res.status(200).json({ ok: true });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  }

  // ── POST ?action=subscription: 구독 신청 ──
  if (req.query.action === 'subscription') {
    const { user_id, plan, billing_key, user_name, user_email } = req.body || {};
    if (!user_id || !plan || !billing_key) return res.status(400).json({ error: 'user_id, plan, billing_key required' });
    if (!(await owner(req, res, user_id))) return;
    const planInfo = PLANS[plan];
    if (!planInfo) return res.status(400).json({ error: 'invalid plan' });
    const PO_SECRET = process.env.PORTONE_SECRET_KEY;
    if (!PO_SECRET) return res.status(500).json({ error: 'Payment config error' });

    const paymentId = `SUB-${plan}-${String(user_id).slice(0, 8)}-${Date.now()}`;
    const poResp = await fetch(`${PO_API}/payments/${encodeURIComponent(paymentId)}/billing-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `PortOne ${PO_SECRET}` },
      body: JSON.stringify({ billingKey: billing_key, channelKey: CHANNEL_KEY, orderName: planInfo.name, amount: { total: planInfo.price }, currency: 'KRW', customer: { customerId: user_id, fullName: user_name || '포르투나 회원', email: user_email || 'user@fortuna.app', phoneNumber: '01000000000' } }),
    });
    const poData = await poResp.json();
    if (!poResp.ok || (poData.status && poData.status !== 'PAID')) return res.status(400).json({ error: poData.message || '첫 결제 실패' });

    await fetch(`${SB_URL}/rest/v1/subscriptions?user_id=eq.${encodeURIComponent(user_id)}&status=eq.active`, { method: 'PATCH', headers: sbH, body: JSON.stringify({ status: 'cancelled', cancelled_at: new Date().toISOString() }) });
    const nextBilling = new Date(); nextBilling.setMonth(nextBilling.getMonth() + 1);
    await fetch(`${SB_URL}/rest/v1/subscriptions`, { method: 'POST', headers: { ...sbH, 'Prefer': 'return=minimal' }, body: JSON.stringify({ user_id, plan, billing_key, status: 'active', price: planInfo.price, orb_per_month: planInfo.orb, next_billing_at: nextBilling.toISOString(), created_at: Date.now() }) });

    try {
      const g = await fetch(`${SB_URL}/rest/v1/rpc/orb_grant`, { method: 'POST', headers: sbH, body: JSON.stringify({ p_user: user_id, p_free: 0, p_paid: planInfo.orb, p_type: 'subscription', p_desc: `구독 첫 결제 (${plan}) imp:${paymentId}`, p_key: 'pay:' + paymentId }) });
      const out = await g.json().catch(() => null);
      if (!g.ok || !out || !out.ok) throw new Error('지급 ' + g.status);
      return res.status(200).json({ ok: true, orb: planInfo.orb, balance: out.balance });
    } catch (e) { return res.status(200).json({ ok: true, orb: planInfo.orb, warn: 'Orb 지급 오류: ' + e.message }); }
  }

  // ── POST 기본: 프로필 저장 ──
  const profile = req.body;
  if (!profile || !profile.id) return res.status(400).json({ error: 'profile.id required' });
  const uid = await owner(req, res, profile.id);
  if (!uid) return;
  // 손님이 바꿀 수 있는 칸만 (카카오 번호·이메일·결제 횟수는 안 됨)
  const CAN = ['name', 'birth_date', 'birth_time', 'birth_place', 'gender', 'saju_data', 'astro_data', 'calendar', 'is_leap_month', 'persona', 'gemini_key'];
  const patch = { updated_at: Date.now() };
  for (const k of CAN) if (k in profile) patch[k] = profile[k];
  try {
    const resp = await fetch(`${SB_URL}/rest/v1/chat_users?id=eq.${encodeURIComponent(uid)}`, {
      method: 'PATCH',
      headers: { ...sbH, 'Prefer': 'return=representation' },
      body: JSON.stringify(patch)
    });
    if (!resp.ok) { console.error('[save-profile]', resp.status, (await resp.text()).slice(0, 200)); return res.status(500).json({ error: 'save_failed' }); }
    const data = await resp.json();
    if (!Array.isArray(data) || !data.length) return res.status(404).json({ error: 'not_found' });
    return res.status(200).json({ ok: true, data });
  } catch (e) { return res.status(500).json({ error: e.message }); }
}
