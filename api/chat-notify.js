import { callRpc } from './_supabase.js';

// Értesítő e-mail a rendszergazdának, ha szerkesztői üzenet érkezett. Az üzenet szövegét NEM tartalmazza.
// A böngésző a küldés után hívja; a jogosultságot a szerkesztői jegy adja, a „jár-e értesítés” döntést az adatbázis hozza (cs_chat_notify_claim).
// Env: CS_CHAT_WEBHOOK_URL (n8n webhook), CS_CHAT_NOTIFY_TO (a rendszergazda e-mail-címe),
//      CS_CHAT_WEBHOOK_SECRET (közös titok a fejlécben; ha nincs megadva, a CS_MAIL_WEBHOOK_SECRET érvényes – ugyanaz az n8n Header Auth hitelesítő),
//      CS_PUBLIC_HOST (nem kötelező; a levélben szereplő hivatkozás gazdagépe, alapértelmezés: classonar.vercel.app).
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) return res.status(415).json({ ok: false, error: 'type' });
  const { token } = req.body || {};
  if (typeof token !== 'string' || token.length < 10 || token.length > 200) return res.status(400).json({ ok: false, error: 'input' });

  const ip = String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim();
  const claim = await callRpc('cs_chat_notify_claim', { p_token: token }, ip);
  if (!claim.body?.ok) return res.status(401).json({ ok: false, error: 'auth' });
  const ids = claim.body.ids || [];
  if (!ids.length) return res.status(200).json({ ok: true, sent: false });

  const hook = process.env.CS_CHAT_WEBHOOK_URL; const secret = process.env.CS_CHAT_WEBHOOK_SECRET || process.env.CS_MAIL_WEBHOOK_SECRET; const to = process.env.CS_CHAT_NOTIFY_TO;
  const reset = () => callRpc('cs_chat_notify_reset', { p_token: token, p_ids: ids }, ip);
  if (!hook || !secret || !to) { await reset(); return res.status(200).json({ ok: true, sent: false, reason: 'config' }); }

  // a hivatkozás gazdagépe nem a kérésből jön, így a küldő nem tud tetszőleges címet a levélbe csempészni
  const host = process.env.CS_PUBLIC_HOST || 'classonar.vercel.app';
  try {
    const r = await fetch(hook, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'x-cs-secret': secret },
      body: JSON.stringify({
        kind: 'chat', to, from: claim.body.name, username: claim.body.username, unread: claim.body.unread,
        link: `https://${host}/master#uzenetek`,
      }),
    });
    if (!r.ok) { await reset(); return res.status(200).json({ ok: true, sent: false, reason: 'mail' }); }
  } catch (e) {
    console.error('chat-notify', e.name); await reset();
    return res.status(200).json({ ok: true, sent: false, reason: 'mail' });
  }
  return res.status(200).json({ ok: true, sent: true });
}
