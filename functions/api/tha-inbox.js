// POST /api/tha-inbox {action, ...}  หัว Authorization: Bearer <Firebase ID token ของ admin หรือ staff>
//   create / finish / ping / drop / edit = ผู้ส่ง (เฉพาะรายการของบทบาทตัวเอง · เจ้าของแก้ได้ทุกรายการ) · status = เจ้าของเท่านั้น
import { json, originOk, readBody, verifyIdToken, thaRoleOf, commit, wIncrement } from '../_lib/tha-auth.js';
import { Reject } from '../_lib/rc-store.js';
import { create, finish, edit, status, drop, ping } from '../_lib/tha-inbox.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!originOk(request, env)) return json({ ok: false, error: 'origin' }, 403);
    const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const pl = await verifyIdToken(env, tok, { checkRevoked: true });
    const role = await thaRoleOf(env, pl);
    if (role !== 'admin' && role !== 'staff') return json({ ok: false, error: 'เข้าระบบใหม่อีกครั้ง', code: 'auth' }, 403);
    const b = await readBody(request, 24000);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ ok: false, error: 'ข้อมูลผิดรูป', code: 'field' }, 400);
    const now = Date.now(), me = { role: role, uid: pl.sub };
    const min = new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-T:]/g, '');
    const rc = await commit(env, null, [wIncrement(env, 'tha_login_guard/_thainbox' + (b.action === 'ping' ? 'ping_' : '_') + role + '_' + min, 'n', 1)]);
    const t = rc.writeResults && rc.writeResults[0] && rc.writeResults[0].transformResults && rc.writeResults[0].transformResults[0];
    if (t && Number(t.integerValue) > 60) return json({ ok: false, error: 'ถี่เกินไป รอ 1 นาที', code: 'rate' }, 429);
    let r;
    if (b.action === 'create') r = await create(env, b, me, now);
    else if (b.action === 'finish') r = await finish(env, b, me, now, tok);
    else if (b.action === 'edit') r = await edit(env, b, me, now);
    else if (b.action === 'status') r = await status(env, b, me, now);
    else if (b.action === 'drop') r = await drop(env, b, me, now);
    else if (b.action === 'ping') r = await ping(env, b, me);
    else return json({ ok: false, error: 'bad action', code: 'field' }, 400);
    return json(Object.assign({ ok: true }, r));
  } catch (e) {
    if (e instanceof Reject) return json({ ok: false, error: e.message, code: e.code }, e.code === 'retry' ? 503 : 400);
    return json({ ok: false, error: 'เซิร์ฟเวอร์ขัดข้อง ลองใหม่', code: 'server' }, 500);
  }
}
export async function onRequestGet() { return json({ ok: false, error: 'use POST' }, 405); }
