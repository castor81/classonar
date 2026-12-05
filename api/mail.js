import { callRpc } from './_supabase.js';

// Szerkesztői hozzáférés kiküldése e-mailben: ellenőrzi a mastert, majd az n8n webhookot hívja.
// Env: CS_MAIL_WEBHOOK_URL (n8n webhook), CS_MAIL_WEBHOOK_SECRET (közös titok a fejlécben).
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) return res.status(415).json({ ok: false, error: 'type' });
  const { token, id, password, kind } = req.body || {};
  if (typeof token !== 'string' || typeof id !== 'string' || typeof password !== 'string' || password.length < 10 || password.length > 200) {
    return res.status(400).json({ ok: false, error: 'input', message: 'Érvénytelen kérés.' });
  }
  const hook = process.env.CS_MAIL_WEBHOOK_URL; const secret = process.env.CS_MAIL_WEBHOOK_SECRET;
  if (!hook || !secret) return res.status(503).json({ ok: false, error: 'mailconfig', message: 'Az e-mail-küldés még nincs beállítva (n8n webhook). Add át a belépési adatokat kézzel.' });

  const ip = String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim();
  const me = await callRpc('cs_me', { p_token: token }, ip);
  if (me.body?.role !== 'master') return res.status(401).json({ ok: false, error: 'auth', message: 'Jelentkezz be újra.' });
  const list = await callRpc('cs_editors_list', { p_token: token }, ip);
  const ed = list.body?.editors?.find((e) => e.id === id);
  if (!ed) return res.status(404).json({ ok: false, error: 'nocode', message: 'A szerkesztő nem található.' });

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'classonar.vercel.app';
  let sent = false;
  try {
    const r = await fetch(hook, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'x-cs-secret': secret },
      body: JSON.stringify({
        kind: kind === 'reset' ? 'reset' : 'new', to: ed.email, name: ed.name, username: ed.username, password,
        validFrom: ed.validFrom, validUntil: ed.validUntil, maxProjects: ed.maxProjects, loginUrl: `https://${host}/`,
      }),
    });
    sent = r.ok;
  } catch (e) { console.error('mail', e.name); }
  const upd = await callRpc('cs_editor_action', { p_token: token, p_id: id, p_action: 'mailed', p_arg: { status: sent ? 'sent' : 'failed' } }, ip);
  if (!sent) return res.status(502).json({ ok: false, error: 'mail', message: 'Az e-mail kiküldése nem sikerült. Add át a belépési adatokat kézzel.', editor: upd.body?.editor });
  return res.status(200).json({ ok: true, editor: upd.body?.editor });
}
