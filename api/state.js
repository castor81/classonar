import { callRpc } from './_supabase.js';

// Nyilvános munkamenet-állapot a vászonnak és a hallgatóknak; 2 mp-es CDN-gyorsítótár.
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'method' });
  const code = String(req.query.code || '');
  // csak a pontos alak fogadható el, hogy a gyorsítótárat ne lehessen megkerülni
  if (!/^[A-Z2-9]{6}$/.test(code) || Object.keys(req.query).length !== 1) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ ok: false, error: 'nocode', message: 'Érvénytelen kód.' });
  }
  const out = await callRpc('cs_state', { p_code: code });
  res.setHeader('Cache-Control', out.status === 200 ? 'public, max-age=0, s-maxage=2' : 'no-store');
  return res.status(out.status).json(out.body);
}
