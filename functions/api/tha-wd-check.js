// POST /api/tha-wd-check {ym, ids}  หัว Authorization: Bearer <Firebase ID token ของหน้าเว็บท่าทราย admin/staff>
// เช็กเบิกเกิน 50% ของรายการที่เพิ่งบันทึก · ตอบแค่ over/ok/na ไม่มีตัวเลขรายได้ (ดู _lib/tha-wdchk.js)
import { json, originOk, readBody, verifyIdToken, thaRoleOf, commit, wIncrement } from '../_lib/tha-auth.js';
import { Reject } from '../_lib/rc-store.js';
import { wdCheck } from '../_lib/tha-wdchk.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!originOk(request, env)) return json({ ok: false, error: 'origin' }, 403);
    const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const role = await thaRoleOf(env, await verifyIdToken(env, tok, { checkRevoked: true }));
    if (role !== 'admin' && role !== 'staff') return json({ ok: false, error: 'forbidden' }, 403);
    const b = await readBody(request, 8000);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ ok: false, error: 'bad body' }, 400);
    const min = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-T:]/g, '');
    const rc = await commit(env, null, [wIncrement(env, 'tha_login_guard/_wdchk_' + role + '_' + min, 'n', 1)]);
    const t = rc.writeResults && rc.writeResults[0] && rc.writeResults[0].transformResults && rc.writeResults[0].transformResults[0];
    if (t && Number(t.integerValue) > 20) return json({ ok: false, error: 'ถี่เกินไป รอ 1 นาที' }, 429);
    return json(Object.assign({ ok: true }, await wdCheck(env, role, b.ym, b.ids)));
  } catch (e) {
    if (e instanceof Reject) return json({ ok: false, error: e.message }, 400);
    return json({ ok: false, error: 'server' }, 500);
  }
}
export async function onRequestGet() { return json({ ok: false, error: 'use POST' }, 405); }
