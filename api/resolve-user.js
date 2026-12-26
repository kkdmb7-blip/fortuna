// fortuna-silk.vercel.app/api/resolve-user
// 이메일로 유저 조회 또는 신규 생성 (서비스 키 사용, RLS 우회)

import { randomUUID } from 'crypto';
import { owner, uidOf, readProof, bearer, LOGIN_GUARD } from '../lib/owner.js';

const SB_URL = 'https://ymghmfkqctckxxysxkvy.supabase.co';

/* 진짜 손님 가입은 카카오·구글 로그인이 준 이메일(또는 kakao_id)로만 온다. 그 밖은 새 계정을 만들지 않는다 */
const BOT_UA = /HeadlessChrome|Playwright|puppeteer|PhantomJS|Selenium|webdriver|python-requests|node-fetch|undici|curl\/|wget|axios|^node$|^Deno/i;
const TEST_DOMAIN = /^(example\.(com|net|org)|test\.(com|kr)|b\.c|a\.b|localhost)$|\.(test|local|invalid|example|localhost)$/i;
function fakeSignupReason(req, email) {
  const ua = String(req.headers['user-agent'] || '');
  const ch = String(req.headers['sec-ch-ua'] || '');
  if (!ua.trim()) return 'no_user_agent';
  if (BOT_UA.test(ua) || /HeadlessChrome/i.test(ch)) return 'automated_browser';
  if (email) {
    const m = String(email).trim().match(/^[^\s@]+@([^\s@]+\.[a-z]{2,})$/i);
    if (!m) return 'bad_email';
    if (TEST_DOMAIN.test(m[1])) return 'test_email';
  }
  return null;
}

const _CORS_ALLOWED = ['https://picolab.kr','https://www.picolab.kr','https://kkdmb7-blip.github.io','https://fortuna-silk.vercel.app'];
export default async function handler(req, res) {
  const _origin = req.headers.origin || '';
  res.setHeader('Access-Control-Allow-Origin', _CORS_ALLOWED.includes(_origin) ? _origin : _CORS_ALLOWED[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method === 'DELETE') {
    const user_id = await owner(req, res, (req.body || {}).user_id);
    if (!user_id) return;
    const SB_KEY2 = process.env.SB_SERVICE_KEY;
    // 대화 내역만 삭제 (chat_users 행은 절대 삭제하지 않음 — ID 안정성 보장)
    const del = await fetch(SB_URL + '/rest/v1/chat_messages?user_id=eq.' + encodeURIComponent(user_id), {
      method: 'DELETE',
      headers: { 'apikey': SB_KEY2, 'Authorization': 'Bearer ' + SB_KEY2 }
    });
    if (!del.ok) return res.status(500).json({ error: 'delete ' + del.status });
    return res.json({ ok: true });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // 누구인지는 카카오가 확인한 것만 믿는다 (2026-12-26). 화면이 보낸 이메일·카카오 번호로는 찾아 주지 않는다.
  //   로그인 직후: proof(증표) → 찾거나 새로 만든다 / 이미 로그인한 사람: Authorization 증표 → 본인 것만
  let { email, name, kakao_id, source, proof } = req.body || {};
  try {
    if (proof) {
      const pf = await readProof(proof);
      if (!pf) return res.status(401).json({ error: 'need_login' });
      kakao_id = pf.kid; email = pf.email; name = pf.name || name;
    } else if (bearer(req)) {
      const uid = await uidOf(req);
      if (!uid) return res.status(401).json({ error: 'need_login' });
      const K = process.env.SB_SERVICE_KEY;
      const r = await fetch(`${SB_URL}/rest/v1/chat_users?id=eq.${encodeURIComponent(uid)}&select=*&limit=1`, { headers: { apikey: K, Authorization: `Bearer ${K}` } });
      const row = r.ok ? (await r.json())[0] : null;
      return row ? res.status(200).json(row) : res.status(404).json({ error: 'not_found' });
    } else if (LOGIN_GUARD) return res.status(401).json({ error: 'need_login' });
  } catch (e) { console.error('[resolve-user auth]', e.message); return res.status(503).json({ error: 'auth_unavailable' }); }
  if (!email && !kakao_id) return res.status(400).json({ error: 'email or kakao_id required' });

  const SB_KEY = process.env.SB_SERVICE_KEY;
  if (!SB_KEY) return res.status(500).json({ error: 'Server config error' });

  const headers = { 'apikey': SB_KEY, 'Authorization': `Bearer ${SB_KEY}` };

  try {
    // 1. kakao_id로 먼저 조회 (가장 안정적인 식별자)
    if (kakao_id) {
      const r1 = await fetch(
        `${SB_URL}/rest/v1/chat_users?kakao_id=eq.${encodeURIComponent(String(kakao_id))}&select=*&limit=1`,
        { headers }
      );
      const d1 = await r1.json();
      const byKakao = Array.isArray(d1) && d1[0];
      if (byKakao) {
        const patch = {};
        if (email && byKakao.email !== email) patch.email = email;
        // source가 null인 경우에만 채움 (이미 있는 값 덮어쓰지 않음)
        if (source && !byKakao.source) patch.source = String(source).slice(0, 50);
        if (Object.keys(patch).length > 0) {
          await fetch(`${SB_URL}/rest/v1/chat_users?id=eq.${byKakao.id}`, {
            method: 'PATCH',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(patch)
          });
          Object.assign(byKakao, patch);
        }
        return res.status(200).json(byKakao);
      }
    }

    // 2. 이메일로 조회
    if (email) {
      const r2 = await fetch(
        `${SB_URL}/rest/v1/chat_users?email=eq.${encodeURIComponent(email)}&select=*&limit=1`,
        { headers }
      );
      const d2 = await r2.json();
      const byEmail = Array.isArray(d2) && d2[0];
      if (byEmail) {
        const patch2 = {};
        if (kakao_id && !byEmail.kakao_id) patch2.kakao_id = String(kakao_id);
        if (source && !byEmail.source) patch2.source = String(source).slice(0, 50);
        if (Object.keys(patch2).length > 0) {
          await fetch(`${SB_URL}/rest/v1/chat_users?id=eq.${byEmail.id}`, {
            method: 'PATCH',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify(patch2)
          });
          Object.assign(byEmail, patch2);
        }
        return res.status(200).json(byEmail);
      }
    }

    // 3. 없으면 새 레코드 생성
    // 2026-12-22 시험 스크립트가 가짜 이메일(a@b.c)로 새 계정·가입 보너스를 만든 일 → 새로 만들기만 막는다(있는 계정 찾기는 그대로).
    //   막는 것: 자동 브라우저(HeadlessChrome·Playwright 등)에서 온 요청, 이메일 모양이 아닌 것·시험용 주소
    const why = fakeSignupReason(req, email);
    if (why) return res.status(403).json({ error: 'signup_blocked', reason: why });
    const newId = randomUUID();
    const newRecord = { id: newId, email: email || null, name: name || '포르투나 회원' };
    if (kakao_id) newRecord.kakao_id = String(kakao_id);
    // 유입 경로 저장 (direct/kakao_share/referral/pico_report/memox 등)
    if (source) newRecord.source = String(source).slice(0, 50);

    const insertResp = await fetch(`${SB_URL}/rest/v1/chat_users`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
      body: JSON.stringify(newRecord)
    });
    const inserted = await insertResp.json();

    // INSERT 실패(중복 충돌) 시 다시 SELECT
    if (!insertResp.ok || (Array.isArray(inserted) && inserted.length === 0)) {
      if (kakao_id) {
        const r3 = await fetch(
          `${SB_URL}/rest/v1/chat_users?kakao_id=eq.${encodeURIComponent(String(kakao_id))}&select=*&limit=1`,
          { headers }
        );
        const d3 = await r3.json();
        if (Array.isArray(d3) && d3[0]) return res.status(200).json(d3[0]);
      }
      if (email) {
        const r4 = await fetch(
          `${SB_URL}/rest/v1/chat_users?email=eq.${encodeURIComponent(email)}&select=*&limit=1`,
          { headers }
        );
        const d4 = await r4.json();
        if (Array.isArray(d4) && d4[0]) return res.status(200).json(d4[0]);
      }
    }

    const newProfile = Array.isArray(inserted) ? inserted[0] : inserted;
    const finalId = (newProfile && newProfile.id) || newId;

    // 신규가입 보너스 500 Orb (balance/free/paid 동시)
    let bonusGranted = false;
    try {
      const obResp = await fetch(`${SB_URL}/rest/v1/orb_balance`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal,resolution=ignore-duplicates' },
        body: JSON.stringify({ user_id: finalId, balance: 500, free_balance: 500, paid_balance: 0 })
      });
      if (obResp.ok) {
        bonusGranted = true;
        await fetch(`${SB_URL}/rest/v1/orb_transactions`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
          body: JSON.stringify({ user_id: finalId, type: 'bonus', amount: 500, description: '신규가입 축하 보너스', balance_after: 500, created_at: new Date().toISOString() })
        });
      }
    } catch(e) {}

    const responseProfile = newProfile || newRecord;
    if (bonusGranted) responseProfile.signup_bonus = 500;
    return res.status(200).json(responseProfile);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
