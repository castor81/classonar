// Közös Supabase-hívás a szerverfüggvényekhez. A kulcs csak a szerveren él (Vercel env).
export async function callRpc(fn, args, ip) {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { status: 500, body: { ok: false, error: 'config', message: 'A szerver nincs beállítva.' } };
  try {
    const headers = { 'content-type': 'application/json', apikey: key };
    if (ip) headers['x-cs-ip'] = ip;
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(8000),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      console.error('rpc', fn, r.status, data && data.code, data && data.message);
      return { status: r.status >= 500 ? 502 : 400, body: { ok: false, error: 'server', message: 'A művelet nem sikerült.' } };
    }
    return { status: 200, body: data };
  } catch (e) {
    console.error('rpc', fn, e.name);
    return { status: 502, body: { ok: false, error: 'server', message: 'Az adatbázis most nem elérhető.' } };
  }
}
