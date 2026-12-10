import { createClient } from '@supabase/supabase-js';
import reportHandler from '../lib/report-api.js';
import aiCallHandler from '../lib/ai-call.js';

const sb = createClient(process.env.SUPABASE_URL, process.env.SB_SERVICE_KEY);
const ADMIN_ID = '99f9f77a-2f2a-4055-ab44-421d1c070341';

// Admin 인증 헬퍼: Bearer ADMIN_SECRET 우선, 없으면 backwards-compat 으로 admin_id 검증.
// 운영자가 Vercel env 에 ADMIN_SECRET 등록 시 즉시 강화 (admin_id 평문 노출 우회 차단).
function _isSupportAdmin(req) {
  try {
    const adminSecret = process.env.ADMIN_SECRET;
    if (adminSecret) {
      const auth = req.headers.authorization || req.headers.Authorization || '';
      if (auth.startsWith('Bearer ') && auth.slice(7) === adminSecret) return true;
      const xs = req.headers['x-admin-secret'] || '';
      if (xs && xs === adminSecret) return true;
    }
    // admin_id 파라미터 방식 병행 허용 (memox 등 클라이언트 앱용)
    const adminId = (req.query && req.query.admin_id) || (req.body && req.body.admin_id) || '';
    if (adminId === ADMIN_ID) return true;
  } catch(e) {}
  return false;
}

const _CORS_ALLOWED = ['https://picolab.kr','https://www.picolab.kr','https://kkdmb7-blip.github.io','https://fortuna-silk.vercel.app'];
export default async function handler(req, res) {
  // /api/report (메일 리포트, 메이크 대체) — vercel.json rewrite 로 여기 들어온다. Hobby 12개 한도 때문
  if (req.query && req.query.__route === 'report') return reportHandler(req, res);
  // /api/ai-call (AI 상담사 음성 통화 시험판) — 같은 이유로 여기로 넘어온다
  if (req.query && req.query.__route === 'ai-call') return aiCallHandler(req, res);
  const _origin = req.headers.origin || '';
  res.setHeader('Access-Control-Allow-Origin', _CORS_ALLOWED.includes(_origin) ? _origin : _CORS_ALLOWED[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // GET: 관리자 통계 / 문의 목록 / 본인 문의
  if (req.method === 'GET') {
    const { admin_id, user_id, action } = req.query;

    // 공개 통계 (총 상담수)
    if (action === 'public-stats') {
      const { count, error } = await sb.from('chat_messages').select('*', { count: 'exact', head: true }).eq('role', 'user');
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ total_consultations: count || 0 });
    }

    // 관리자 통계
    if (action === 'stats' && _isSupportAdmin(req)) {
      const todayKST = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const [
        { count: totalUsers },
        { count: todayUsers },
        { count: totalMessages },
        { count: todayMessages },
        { count: totalPayers }
      ] = await Promise.all([
        sb.from('chat_users').select('*', { count: 'exact', head: true }),
        sb.from('chat_users').select('*', { count: 'exact', head: true }).eq('daily_reset_at', todayKST),
        sb.from('chat_messages').select('*', { count: 'exact', head: true }).eq('role', 'user'),
        sb.from('chat_messages').select('*', { count: 'exact', head: true }).eq('role', 'user').gte('created_at', new Date(todayKST + 'T00:00:00+09:00').getTime()),
        sb.from('orb_balance').select('*', { count: 'exact', head: true }).gt('total_charged', 0)
      ]);
      return res.json({ totalUsers, todayUsers, totalMessages, todayMessages, totalPayers });
    }

    // 관리자 문의 목록
    if (_isSupportAdmin(req)) {
      const { data, error } = await sb.from('support_tickets').select('*').order('created_at', { ascending: false }).limit(50);
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ tickets: data });
    }

    // 본인 문의
    if (user_id) {
      const { data, error } = await sb.from('support_tickets').select('*').eq('user_id', user_id).order('created_at', { ascending: false }).limit(20);
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ tickets: data });
    }

    return res.status(400).json({ error: 'admin_id 또는 user_id 필요' });
  }

  // POST: 친구 초대 (referral) — referrer_id 있으면 분기
  if (req.method === 'POST' && (req.body || {}).referrer_id !== undefined) {
    const { referrer_id, referee_id } = req.body || {};
    if (!referrer_id || !referee_id) return res.status(400).json({ error: 'missing fields' });
    if (referrer_id === referee_id) return res.status(400).json({ error: 'self_referral' });
    const { data: existing } = await sb.from('referrals').select('id').eq('referee_id', referee_id).limit(1);
    if (existing && existing.length > 0) return res.status(409).json({ error: 'already_referred' });
    const { data: inserted, error: e1 } = await sb.from('referrals').insert({ referrer_id, referee_id, rewarded: true, created_at: Date.now() }).select('id').single();
    if (e1) return res.status(500).json({ error: e1.message });
    const now = new Date().toISOString();
    // 3필드 동시 읽기/쓰기: balance = free_balance + paid_balance 불변 유지
    const { data: refData } = await sb.from('orb_balance').select('balance,free_balance,paid_balance').eq('user_id', referrer_id).maybeSingle();
    if (!refData) { await sb.from('referrals').delete().eq('id', inserted.id); return res.status(404).json({ error: 'referrer_not_found' }); }
    const refFree = refData.free_balance || 0;
    const refNewPaid = (refData.paid_balance || 0) + 50;
    const refNewBal = refFree + refNewPaid;
    const { error: e2 } = await sb.from('orb_balance').update({ balance: refNewBal, free_balance: refFree, paid_balance: refNewPaid, updated_at: now }).eq('user_id', referrer_id);
    if (e2) { await sb.from('referrals').delete().eq('id', inserted.id); return res.status(500).json({ error: e2.message }); }
    await sb.from('orb_transactions').insert({ user_id: referrer_id, type: 'referral_reward', amount: 50, description: '친구 초대 보상', balance_after: refNewBal, created_at: now });
    const { data: eeData } = await sb.from('orb_balance').select('balance,free_balance,paid_balance').eq('user_id', referee_id).maybeSingle();
    if (eeData) {
      const eeFree = eeData.free_balance || 0;
      const eeNewPaid = (eeData.paid_balance || 0) + 50;
      const eeNewBal = eeFree + eeNewPaid;
      await sb.from('orb_balance').update({ balance: eeNewBal, free_balance: eeFree, paid_balance: eeNewPaid, updated_at: now }).eq('user_id', referee_id);
      await sb.from('orb_transactions').insert({ user_id: referee_id, type: 'referral_bonus', amount: 50, description: '초대받기 보상', balance_after: eeNewBal, created_at: now });
    }
    return res.json({ ok: true, added: 50 });
  }

  // POST: 문의 등록
  if (req.method === 'POST') {
    const { user_id, user_name, user_email, category, message } = req.body || {};
    if (!user_id || !message) return res.status(400).json({ error: 'user_id, message 필수' });

    const { data, error } = await sb.from('support_tickets').insert({
      user_id, user_name: user_name || null, user_email: user_email || null,
      category: category || '기타', message
    }).select().single();

    if (error) return res.status(500).json({ error: error.message });

    // 관리자에게 푸시 알림
    try {
      const { data: subs } = await sb.from('push_subscriptions').select('subscription').eq('user_id', ADMIN_ID);
      if (subs && subs.length > 0) {
        const webpush = await import('web-push');
        webpush.default.setVapidDetails(
          'mailto:admin@memox.app',
          process.env.VAPID_PUBLIC_KEY,
          process.env.VAPID_PRIVATE_KEY
        );
        const payload = JSON.stringify({
          title: '새 문의가 접수됐어요',
          body: (user_name || '익명') + ': ' + message.slice(0, 60),
          url: '/memox/'
        });
        for (const s of subs) {
          try { await webpush.default.sendNotification(JSON.parse(s.subscription), payload); } catch(e) {}
        }
      }
    } catch(e) { console.warn('push failed', e.message); }

    return res.json({ ok: true, ticket: data });
  }

  // PATCH: 관리자 답변
  if (req.method === 'PATCH') {
    const { ticket_id, admin_reply, status } = req.body || {};
    // PATCH 는 body 의 admin_id 를 query 로 옮겨 _isSupportAdmin 헬퍼와 일치시킴
    const fakeReq = { headers: req.headers, query: { admin_id: (req.body || {}).admin_id || '' } };
    if (!_isSupportAdmin(fakeReq)) return res.status(403).json({ error: 'forbidden' });

    const update = { updated_at: new Date().toISOString() };
    if (admin_reply) update.admin_reply = admin_reply;
    if (status) update.status = status;

    const { error } = await sb.from('support_tickets').update(update).eq('id', ticket_id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  }

  res.status(405).json({ error: 'method not allowed' });
}
