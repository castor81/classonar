import { callRpc } from './_supabase.js';

// Csak ezek az adatbázis-függvények hívhatók a böngészőből (az állapot-lekérdezés: /api/state).
const ALLOWED = new Set([
  'cs_login', 'cs_logout',
  'cs_join', 'cs_ping', 'cs_signal', 'cs_question', 'cs_quiz_answer',
  'cs_teacher_state', 'cs_teacher_action',
  'cs_master_overview', 'cs_project_get', 'cs_project_save', 'cs_quizzes_save', 'cs_polls_save', 'cs_poll_answer', 'cs_set_mode', 'cs_audit_list', 'cs_retention_run', 'cs_project_action',
  'cs_analytics', 'cs_run_detail',
  'cs_me', 'cs_password_change', 'cs_prefs_save',
  'cs_editors_list', 'cs_editor_save', 'cs_editor_action',
  'cs_chat_send', 'cs_chat_list', 'cs_chat_summary', 'cs_chat_clear',
]);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
    return res.status(415).json({ ok: false, error: 'type' });
  }
  const { fn, args } = req.body || {};
  if (typeof fn !== 'string' || !ALLOWED.has(fn) || typeof args !== 'object' || !args || Array.isArray(args)) {
    return res.status(400).json({ ok: false, error: 'input', message: 'Érvénytelen kérés.' });
  }
  if (JSON.stringify(args).length > 100_000) return res.status(413).json({ ok: false, error: 'size', message: 'Túl nagy kérés.' });
  const ip = String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim();
  const out = await callRpc(fn, args, ip);
  return res.status(out.status).json(out.body);
}
