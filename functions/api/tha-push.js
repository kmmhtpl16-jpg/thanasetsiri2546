// POST /api/tha-push {action, ...}  หัว Authorization: Bearer <Firebase ID token ของ admin หรือ staff>
//   info / on / off / test = เครื่องที่กด (admin + staff) · paid {id} = admin เท่านั้น: แจ้งทุกเครื่องที่เปิดไว้ ว่าใบจ่ายรถร่วมใบนี้จ่ายแล้ว
//   wdslip {ids} = admin เท่านั้น: แจ้งทุกเครื่องที่เปิดไว้ ว่ามีสลิปเงินเดือน/รายการเบิกใหม่
import { json, originOk, readBody, verifyIdToken, thaRoleOf, commit, wIncrement } from '../_lib/tha-auth.js';
import { Reject } from '../_lib/rc-store.js';
import { info, on, off, test, paid, wdSlip } from '../_lib/tha-push.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!originOk(request, env)) return json({ ok: false, error: 'origin' }, 403);
    const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const pl = await verifyIdToken(env, tok, { checkRevoked: true });
    const role = await thaRoleOf(env, pl);
    if (role !== 'admin' && role !== 'staff') return json({ ok: false, error: 'forbidden' }, 403);
    const b = await readBody(request, 4000);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ ok: false, error: 'bad body' }, 400);
    if ((b.action === 'paid' || b.action === 'wdslip') && role !== 'admin') return json({ ok: false, error: 'forbidden' }, 403);
    const min = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-T:]/g, '');
    const rc = await commit(env, null, [wIncrement(env, 'tha_login_guard/_thapush' + (b.action === 'paid' ? 'paid_' : b.action === 'wdslip' ? 'wdslip_' : '_' + role + '_') + min, 'n', 1)]);
    const t = rc.writeResults && rc.writeResults[0] && rc.writeResults[0].transformResults && rc.writeResults[0].transformResults[0];
    if (t && Number(t.integerValue) > 40) return json({ ok: false, error: 'ถี่เกินไป รอ 1 นาที' }, 429);
    let r;
    if (b.action === 'info') r = await info(env, b.endpoint, role);
    else if (b.action === 'on') r = await on(env, b, pl.pv, role);
    else if (b.action === 'off') r = await off(env, b.endpoint);
    else if (b.action === 'test') r = await test(env, b.endpoint, role);
    else if (b.action === 'paid') r = await paid(env, b.id);
    else if (b.action === 'wdslip') r = await wdSlip(env, b.ids);
    else return json({ ok: false, error: 'bad action' }, 400);
    return json(Object.assign({ ok: true }, r));
  } catch (e) {
    if (e instanceof Reject) return json({ ok: false, error: e.message }, 400);
    return json({ ok: false, error: 'server' }, 500);
  }
}
export async function onRequestGet() { return json({ ok: false, error: 'use POST' }, 405); }
