// 본인 확인 (2026-12-26)
// 예전엔 user_id 만 알면 남의 대화·고민 메모가 열렸다(이메일로 user_id 를 알아낼 수도 있었다).
// 이제 카카오가 확인한 로그인 증표(포르투나 서버가 서명)의 주인과 같아야 한다.
const WORKER = process.env.LOGIN_WORKER || 'https://fortuna.kkdmb7.workers.dev';
export const LOGIN_GUARD = true; // 2026-12-26 화면 배포 뒤 잠금
const seen = new Map(); // 증표 → {uid, until}. 같은 서버가 살아 있는 동안 5분만 기억

export const bearer = req => {
  const a = String(req.headers.authorization || '');
  return a.startsWith('Bearer ') ? a.slice(7) : '';
};

/** 증표의 주인 id. 없거나 틀리면 null. 확인 서버가 답을 안 하면 던진다(로그인이 풀린 것으로 오해하지 않게) */
export async function uidOf(req) {
  const t = bearer(req);
  if (!t || t.length > 600 || !/^[\w-]+\.[\w-]+$/.test(t)) return null;
  const c = seen.get(t);
  if (c && c.until > Date.now()) return c.uid;
  const r = await fetch(WORKER + '/auth/check', { headers: { Authorization: 'Bearer ' + t }, signal: AbortSignal.timeout(6000) });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error('auth ' + r.status);
  const uid = (await r.json()).uid || null;
  if (uid) { if (seen.size > 500) seen.clear(); seen.set(t, { uid, until: Date.now() + 300e3 }); }
  return uid;
}

/** 본인이면 id 를 주고, 아니면 여기서 답을 보내고 null. claimed: 요청이 말하는 user_id */
export async function owner(req, res, claimed) {
  let uid;
  try { uid = await uidOf(req); }
  catch (e) {
    console.error('[owner]', e.message);
    if (!LOGIN_GUARD && claimed) return String(claimed);
    res.status(503).json({ error: 'auth_unavailable', message: '잠시 후 다시 시도해 주세요.' });
    return null;
  }
  if (!LOGIN_GUARD && !uid && claimed) return String(claimed);
  if (!uid) { res.status(401).json({ error: 'need_login', message: '다시 로그인해 주세요.' }); return null; }
  if (claimed != null && claimed !== '' && String(claimed) !== uid) { res.status(403).json({ error: 'not_yours' }); return null; }
  return uid;
}

/** 카카오 로그인 직후 받은 증표(10분) → {kid, email, name} */
export async function readProof(proof) {
  if (!proof) return null;
  const r = await fetch(WORKER + '/auth/proof', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proof }), signal: AbortSignal.timeout(6000) });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error('proof ' + r.status);
  return r.json();
}

/** 하루 횟수(+1). 넘으면 false */
export async function dayLimit(key, limit) {
  const K = process.env.SB_SERVICE_KEY;
  const r = await fetch('https://ymghmfkqctckxxysxkvy.supabase.co/rest/v1/rpc/ai_free_hit', {
    method: 'POST', headers: { apikey: K, Authorization: 'Bearer ' + K, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_key: key, p_limit: limit }),
  });
  return r.ok && (await r.json()) === true;
}
