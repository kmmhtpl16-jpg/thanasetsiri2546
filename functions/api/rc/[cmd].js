// POST /api/rc/<คำสั่ง> — ตัวกลางเขียนข้อมูลรุ่งชัย (ขั้น B2b · 26 พ.ย. 69)
// ลำดับ: ตรวจที่มา + บัตร (นอกธุรกรรม) → ธุรกรรม: อ่าน session/พนักงาน/opId/ข้อมูลคำสั่ง → ตรวจสิทธิ์ปัจจุบัน → ส่งซ้ำ = ผลเดิม → ทำคำสั่ง → commit ครั้งเดียว
import { json, randomHex } from '../../_lib/tha-auth.js';
import { Reject, withTx5, tGet, wSet, wPatch, opPath, payloadHash, opReplay, wOp } from '../../_lib/rc-store.js';
import { rcToken, actorPaths, checkActor, rcBody, only } from '../../_lib/rc-auth.js';
import { COMMANDS as JOB_COMMANDS, jobNoAfter } from '../../_lib/rc-jobs.js';
import { FUEL_COMMANDS } from '../../_lib/rc-fuel.js';
import { ADMIN_COMMANDS } from '../../_lib/rc-admin.js';
import { ADJ_COMMANDS } from '../../_lib/rc-adj.js';   // 26 ธ.ค. 69 ปรับยอดตอนจ่าย
import { CARRY_COMMANDS } from '../../_lib/rc-carry.js';   // 26 ธ.ค. 69 ยกยอดงวดไปเดือนถัดไป
import { USER_COMMANDS, rcUserExists, rcRevoke } from '../../_lib/rc-login.js';
import { PHOTO_COMMANDS, dupAfter } from '../../_lib/rc-photos.js';
import { CONFIG_COMMANDS } from '../../_lib/rc-config.js';
import { MATCH_COMMANDS } from '../../_lib/rc-match.js';
import { PUSH_COMMANDS, pushKick } from '../../_lib/rc-push.js';
import { AI_COMMANDS } from '../../_lib/rc-ai.js';   // 15 ธ.ค. 69 ขั้น 3 AI อ่านรูป: ai-info / ai-set / photo-ai-ok
import { ROAD_COMMANDS, roadNow } from '../../_lib/rc-road-now.js';   // 26 ธ.ค. 69 คิดระยะถนนทันทีหลังแก้พิกัด
const COMMANDS = Object.assign(Object.create(null), JOB_COMMANDS, FUEL_COMMANDS, ADMIN_COMMANDS, USER_COMMANDS, PHOTO_COMMANDS, CONFIG_COMMANDS, MATCH_COMMANDS, PUSH_COMMANDS, AI_COMMANDS, ADJ_COMMANDS, CARRY_COMMANDS, ROAD_COMMANDS);

const STATUS = { frozen: 423, odo: 409, auth: 401, session: 401, inactive: 403, forbidden: 403, origin: 403, method: 405, not_found: 404, conflict: 409, op_conflict: 409, dup_active: 409, need_ack: 409, state: 409, limit: 409, retry: 503 };

export async function onRequestPost(context) {
  const { request, env, params } = context;
  try {
    const cmdName = String(params && params.cmd || '');
    const cmd = Object.prototype.hasOwnProperty.call(COMMANDS, cmdName) ? COMMANDS[cmdName] : null;
    if (!cmd) return json({ ok: false, code: 'not_found', error: 'ไม่มีคำสั่งนี้' }, 404);
    if (env && env.RC_FREEZE === '1' && !cmd.readOnly && !cmd.freezeExempt) return json({ ok: false, code: 'frozen', error: 'ระบบปิดรับข้อมูลชั่วคราว (ถอยกลับ/ปรับปรุง) — ห้ามลงงานในแอปนี้ ติดต่อเจ้าของ' }, 423);   // ถอยกลับระหว่างขั้น D
    const body = await rcBody(request, env, 32768);
    only(body, cmd.allow);
    const t = await rcToken(env, request);
    // คำสั่งอ่านอย่างเดียว (readOnly): ไม่มี opId ไม่บันทึกผล · ยังตรวจสิทธิ์ปัจจุบันในธุรกรรมเหมือนกัน
    const op = cmd.readOnly ? null : await opPath(t.uid, cmdName, body.opId);
    const payload = Object.assign({}, body); delete payload.opId;
    const ph = cmd.readOnly ? null : await payloadHash(payload);
    let dupQ = null, dupAt = 0;   // กันรูปซ้ำ: คิวรูปที่ผูกในคำสั่งนี้ (รอบธุรกรรมสุดท้ายเท่านั้น) → ทำหลัง commit
    const result = await withTx5(env, async function (tx) {
      dupQ = null; dupAt = 0;   // ทุกรอบเริ่มใหม่ (รอบที่จบด้วย replay = ไม่มีคิว · Codex r2)
      const nowMs = Date.now(), now = new Date(nowMs).toISOString();
      const paths = Array.from(new Set(actorPaths(t).concat(op ? [op] : [], cmd.readOnly ? [] : ['rc_config/freeze'], cmd.paths(payload, t))));   // ตัดซ้ำ (เช่น เจ้าของยกเลิกเครื่องตัวเอง)
      const docs = await tGet(env, tx, paths);
      const actor = checkActor(t, docs, now);                     // สิทธิ์ปัจจุบันก่อนเสมอ (ส่งซ้ำหลังถูกยกเลิกเครื่อง = ไม่ได้ผล)
      if (!cmd.readOnly && !cmd.freezeExempt && docs['rc_config/freeze'] && docs['rc_config/freeze'].on === true) throw new Reject('frozen', 'ระบบปิดรับข้อมูลชั่วคราว (ถอยกลับ/ปรับปรุง) — ห้ามลงงานในแอปนี้ ติดต่อเจ้าของ');   // สวิตช์กลาง (ทุก deployment)
      const rep = op ? opReplay(docs[op], t.uid, cmdName, ph) : null;
      if (rep) return { writes: [], result: Object.assign({ replay: true }, rep.result) };
      const ctx = { env: env, tx: tx, actor: actor, now: now, nowMs: nowMs, docs: docs, opHash: op ? op.split('/')[1] : 'readonly' };
      ctx.cfg = cmd.noCfg ? null : cfgFrom(docs);
      const r = await cmd.run(ctx, payload);
      dupQ = ctx._dupQ && ctx._dupQ.length ? ctx._dupQ : null; dupAt = nowMs;
      if (cmd.readOnly) { if (r.writes.length) throw new Error('readOnly command wrote'); return { writes: [], result: r.result }; }
      // ผลที่เก็บไว้ตอบส่งซ้ำ: คำสั่งที่คืนค่าลับ (เช่น PIN ใหม่) เก็บเฉพาะฉบับตัดค่าลับ
      const extra = [];
      if (cmd.after === 'revoke_uid' && r.result && typeof r.result.revoke_uid === 'string') extra.push(wPatch('rc_revoke_queue/' + r.result.revoke_uid, { uid: r.result.revoke_uid, status: 'pending', at: now, by_op: ctx.opHash.slice(0, 24), done_op: null, no_user: null }));   // patch: คง max_since/intent_max เดิมไว้ · ล้างช่องผลรอบก่อน
      return { writes: r.writes.concat(extra, [wOp(op, t.uid, cmdName, ph, cmd.sanitizeOp ? cmd.sanitizeOp(r.result) : r.result, now)]), result: r.result };
    });
    // หลัง commit: ตัด refresh token ของคนที่ถูกยกเลิกเครื่อง/ปิดใช้งาน (ล้ม = ยังปลอดภัย เพราะทุกคำขอตรวจเครื่องในฐานอยู่แล้ว)
    // ส่งซ้ำ (replay) ก็ตัดซ้ำ — ทำซ้ำได้ไม่เสียหาย และเป็นทางลองใหม่เมื่อรอบแรกล้ม
    if (cmd.after === 'revoke_uid' && result && typeof result.revoke_uid === 'string') {
      const myOp = op.split('/')[1].slice(0, 24), uid = result.revoke_uid;
      // ปิดคิว "เฉพาะงานของคำสั่งนี้" (by_op ตรง) — ถ้ามีคำสั่งตัดใหม่กว่าเขียนทับคิวแล้ว ปล่อยให้คำสั่งนั้น/งานเก็บกวาดปิดเอง (ไม่ตัดสินด้วยเวลา)
      // เก็บ since ไว้ให้งานเก็บกวาด B5 ตรวจ validSince จริงย้อนหลังได้ (กรณีคำขอเก่ามาถึงทีหลัง)
      // หลักฐานให้ B5: intent_max = เวลาตัดสูงสุดที่ "ตั้งใจส่ง" (บันทึกก่อนเรียก Firebase — แม้คำตอบหาย Firebase อาจรับไปแล้ว)
      //                max_since  = เวลาตัดสูงสุดที่ได้ผลสำเร็จ · B5 ต้องทำให้ validSince จริง ≥ intent_max (ตัดซ้ำด้วยเวลาใหม่กว่าได้เสมอ ไม่เสียหาย)
      const intent = async function (since) {
        return withTx5(env, async function (tx) {
          const qp = 'rc_revoke_queue/' + uid, q = (await tGet(env, tx, [qp]))[qp];
          if (q && q.status === 'done') return { writes: [], result: false };   // ปิดไปแล้ว (มีการตัดหลังคำสั่งนี้เข้าคิว) = ไม่ส่งคำขอเก่าตามหลัง
          // ได้สิทธิ์ส่ง = เขียน grant ใหม่เสมอ (แม้ intent_max ไม่เพิ่ม) → cron ที่อ่านคิวไว้ก่อนเห็นว่ามีผู้ส่งแทรก = ไม่ปิด
          const g = randomHex(8);
          return { writes: [wPatch(qp, { uid: uid, intent_max: Math.max((q && q.intent_max) || 0, since), grant: g }, q ? { updateTime: q._updateTime } : { mustExist: true })], result: g };
        });
      };
      const close = async function (since, extra) {
        await withTx5(env, async function (tx) {
          const qp = 'rc_revoke_queue/' + uid, q = (await tGet(env, tx, [qp]))[qp];
          if (!q) return { writes: [], result: null };
          const upd = {};
          if (since && !(q.max_since >= since)) upd.max_since = since;
          // ตัดสำเร็จ = verify (B5 อ่าน validSince จริงซ้ำจนพ้นขอบเขตคำขอเก่า) · no_user ปิดได้เฉพาะเมื่อไม่มีเจตนาใหม่กว่าที่เข้ามาระหว่างถามบัญชี
          if (q.status === 'pending' && q.by_op === myOp && !(extra.no_user && ((q.intent_max || 0) > sentAt || (q.grant || null) !== myGrant))) Object.assign(upd, extra.no_user ? { status: 'done', done_op: myOp, no_user_upto: q.intent_max || 0 } : { status: 'verify', done_op: myOp, done_at: new Date().toISOString() }, extra);
          if (!Object.keys(upd).length) return { writes: [], result: null };
          return { writes: [wPatch(qp, upd, { updateTime: q._updateTime })], result: null };
        });
      };
      const since = Math.floor(Date.now() / 1000), sentAt = since;
      let intentOk = false;
      let may = true, myGrant = null;
      try { may = await intent(since); myGrant = may || null; intentOk = true; } catch (e) { result.revoke_pending = true; }   // may = grant ที่ได้ (false = ไม่ได้สิทธิ์ส่ง) ·   // บันทึกเจตนาไม่ได้ = ไม่ส่ง ไม่ถาม ไม่ปิดคิว (คงค้างให้ลองซ้ำ)
      if (intentOk && may) try { await rcRevoke(env, uid, since); await close(since, {}); }
      catch (e) {
        // ไม่มีบัญชี Firebase (ยังไม่เคยรับบัตร) = ไม่มีอะไรให้ตัด → ปิดคิว · lookup ล้ม/ตอบผิดรูป = ถือว่าไม่รู้ → คงค้างให้ลองซ้ำ
        let none = false; try { none = (await rcUserExists(env, uid)) === false; } catch (x) {}
        if (none) { try { await close(null, { no_user: true }); } catch (x) { result.revoke_pending = true; } }
        else result.revoke_pending = true;
      }
    }
    // ระยะถนน: ถามบริการแผนที่นอกธุรกรรม · ล้ม = ตัวตั้งเวลาทำต่อ
    if (cmd.after === 'road_now' && result && typeof result.job_id === 'string') { let rn; try { rn = await roadNow(env, result.job_id); } catch (e) { rn = { road: 'fail' }; } return json(Object.assign({ ok: true, job_id: result.job_id }, rn), 200); }
    const waits = [];   // งานหลัง commit ที่ต้องเสร็จก่อนออกหมายเลขงาน
    // หลัง commit: เด้งเตือนทันที (คิวอยู่ในฐานแล้ว · ล้ม = cron ส่งแทน) · ไม่ส่ง id ภายในกลับไปที่เครื่อง
    if (cmd.after === 'push_kick' && result && Array.isArray(result.push_ids)) {
      const ids = result.push_ids; delete result.push_ids;
      if (!result.replay) { const pk = pushKick(env, ids).catch(function () {}); waits.push(pk); if (typeof context.waitUntil === 'function') context.waitUntil(pk); else await pk; }
    }
    // หลัง commit: เช็กรูปซ้ำ (ล้ม = ไม่มีป้าย ไม่กระทบผลคำสั่ง) · ทำซ้ำได้ (รูปที่อยู่ในดัชนีแล้ว = ข้าม) · คำสั่งส่งซ้ำจากเครื่อง = ไม่มีคิว
    if (dupQ) { try { const dp = dupAfter(env, dupQ, dupAt); waits.push(dp); if (typeof context.waitUntil === 'function') context.waitUntil(dp); else await dp; } catch (e) {} }
    // หมายเลขงาน (19 ธ.ค. 69): หลังเด้งเตือน/เช็กรูปซ้ำ · ล้ม = งานไม่กระทบ หน้าเจ้าของตามเก็บเลขให้
    if (cmdName === 'job-open' && result && !result.replay && typeof result.job_id === 'string') { const np = Promise.allSettled(waits).then(function () { return jobNoAfter(env, result.job_id); }).catch(function () {}); if (typeof context.waitUntil === 'function') context.waitUntil(np); else await np; }
    return json(Object.assign({ ok: true }, result), 200);
  } catch (e) {
    if (e instanceof Reject) return json({ ok: false, code: e.code, error: e.message, extra: e.extra || undefined }, STATUS[e.code] || 400);
    return json({ ok: false, code: 'server', error: 'ระบบขัดข้อง ลองใหม่อีกครั้ง' }, 500);   // ไม่ส่งรายละเอียดภายในออกไป
  }
}
export async function onRequestGet() { return json({ ok: false, error: 'use POST' }, 405); }

function cfgFrom(docs) {
  const t = docs['rc_config/trucks'], s = docs['rc_config/settings'];
  if (!t || !Array.isArray(t.items) || !s || !s.values) throw new Error('config missing');
  return { trucks: t.items, settings: s.values };
}
