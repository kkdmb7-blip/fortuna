import { createClient } from '@supabase/supabase-js';
import reportHandler from '../lib/report-api.js';
import aiCallHandler from '../lib/ai-call.js';
import { owner, uidOf, LOGIN_GUARD } from '../lib/owner.js';

const sb = createClient(process.env.SUPABASE_URL, process.env.SB_SERVICE_KEY);
const ADMIN_ID = '99f9f77a-2f2a-4055-ab44-421d1c070341';

// 관리자 확인 (2026-12-26): 관리자 비밀키이거나, 사장님 계정으로 로그인한 증표.
// 예전엔 화면 코드에 적힌 관리자 번호(admin_id)만 보내면 통과돼 누구나 문의·통계를 볼 수 있었다.
async function _isSupportAdmin(req) {
  const secret = process.env.ADMIN_SECRET;
  const auth = String(req.headers.authorization || '');
  if (secret && (auth === 'Bearer ' + secret || req.headers['x-admin-secret'] === secret)) return true;
  const said = (req.query && req.query.admin_id) || (req.body && req.body.admin_id) || '';
  if (said !== ADMIN_ID) return false;
  if (!LOGIN_GUARD) return true;
  return (await uidOf(req)) === ADMIN_ID;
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  // GET: 관리자 통계 / 문의 목록 / 본인 문의
  if (req.method === 'GET') {
    const { user_id, action } = req.query;
    const isAdmin = await _isSupportAdmin(req).catch(() => false);

    // 공개 통계 (총 상담수)
    if (action === 'public-stats') {
      const { count, error } = await sb.from('chat_messages').select('*', { count: 'exact', head: true }).eq('role', 'user');
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ total_consultations: count || 0 });
    }

    // 관리자 통계
    if (action === 'stats' && isAdmin) {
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
    if (isAdmin) {
      const { data, error } = await sb.from('support_tickets').select('*').order('created_at', { ascending: false }).limit(50);
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ tickets: data });
    }

    // 본인 문의
    if (user_id) {
      if (!(await owner(req, res, user_id))) return;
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
    // 초대받은 본인만, 카카오로 새로 가입한 지 7일 안에 한 번 (확인·지급은 DB 함수가 한 번에)
    if (!(await owner(req, res, referee_id))) return;
    const { data: rf, error: re } = await sb.rpc('orb_referral', { p_referrer: String(referrer_id), p_referee: String(referee_id) });
    if (re) return res.status(500).json({ error: re.message });
    if (!rf || !rf.ok) return res.status(409).json({ error: (rf && rf.error) || 'failed' });
    return res.json({ ok: true, added: 50 });
  }

  // POST: 문의 등록
  if (req.method === 'POST') {
    const { user_id, user_name, user_email, category, message } = req.body || {};
    if (!user_id || !message) return res.status(400).json({ error: 'user_id, message 필수' });
    if (!(await owner(req, res, user_id))) return;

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
    if (!(await _isSupportAdmin(req).catch(() => false))) return res.status(403).json({ error: 'forbidden' });

    const update = { updated_at: new Date().toISOString() };
    if (admin_reply) update.admin_reply = admin_reply;
    if (status) update.status = status;

    const { error } = await sb.from('support_tickets').update(update).eq('id', ticket_id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  }

  res.status(405).json({ error: 'method not allowed' });
}
