// rc-road-now.js — คิดระยะถนนทันทีเมื่อหน้าเจ้าของขอ (26 ธ.ค. 69) · ใช้คิว rc_road_q + lease ชุดเดียวกับตัวตั้งเวลา (rc-road.js ใน Worker rc-cron)
// ล้ม/ไม่ตอบ = คิวยังค้าง wait → ตัวตั้งเวลาทำต่อเอง · ส่งเฉพาะพิกัดออกไป ไม่ส่งชื่อ/ข้อมูลงาน
import { withTx5, tGet, tQuery, wPatch, wSet, Reject } from './rc-store.js';
import { routePoints, pointsSig } from './rc-geo.js';
import { randomHex } from './tha-auth.js';
import { CFG_PATHS, roadSettle, reqId } from './rc-jobs.js';

const MIN = 60e3, LEASE = MIN, MAX_TRIES = 6, MAX_M = 3000000, WAIT_MS = 12e3;
const iso = function (t) { return new Date(t).toISOString(); };
const ptsOut = function (pts) { return pts.map(function (p) { return [Math.round(p.lat * 1e6), Math.round(p.lng * 1e6)]; }); };

async function ask(pts) {
  let r = null;
  try {
    const path = pts.map(function (p) { return p.lng.toFixed(6) + ',' + p.lat.toFixed(6); }).join(';');
    r = await fetch('https://router.project-osrm.org/route/v1/driving/' + path + '?overview=false', { signal: AbortSignal.timeout(WAIT_MS), headers: { 'User-Agent': 'rc-route/1.0' } });
    const j = await r.json();
    return { m: j && j.routes && j.routes[0] && j.routes[0].distance, status: r.status };
  } catch (e) { return { m: null, status: r ? r.status : 0 }; }
}
async function stopsOf(env, tx, id) { return (await tQuery(env, tx, 'rc_job_stops', { job_id: id }, 60)).map(function (d) { return Object.assign({ id: d._id }, d); }); }

// คืน { road: done|busy|moved|fail|none, km_t, pts } · pts = จุดที่ใช้คิด (หน้าจอเทียบว่าเป็นพิกัดชุดล่าสุด)
export async function roadNow(env, jobId) {
  const qp = 'rc_road_q/' + jobId, jp = 'rc_jobs/' + jobId, lid = randomHex(8);
  const c = await withTx5(env, async function (tx) {
    const nowMs = Date.now(), d = await tGet(env, tx, [qp, jp]), q = d[qp], j = d[jp];
    if (!j || j.void || j.status !== 'done') return { writes: [], result: { road: 'none' } };
    const pts = routePoints(j, await stopsOf(env, tx, jobId));
    if (pts.length < 2) return { writes: [], result: { road: 'none' } };
    const sig = await pointsSig(pts);
    if (j.road_sig === sig && Number.isSafeInteger(j.road_km_t)) return { writes: [], result: { road: 'done', km_t: j.road_km_t, pts: ptsOut(pts) } };
    if (q && q.lease && Date.parse(q.lease_until || '') > nowMs) return { writes: [], result: { road: 'busy' } };   // ตัวตั้งเวลา/อีกเครื่องกำลังถามอยู่
    const tries = q && q.status === 'wait' && Number.isSafeInteger(q.tries) ? q.tries : 0;
    const v = { job_id: jobId, status: 'wait', tries: tries, next_ms: nowMs, at: iso(nowMs), lease: lid, lease_until: iso(nowMs + LEASE) };
    return { writes: [q ? wPatch(qp, v, { updateTime: q._updateTime }) : wSet(qp, v, { mustNotExist: true })], result: { go: true, pts: pts, sig: sig, tries: tries } };
  });
  if (!c.go) return c;
  const a = await ask(c.pts);
  const okM = typeof a.m === 'number' && Number.isFinite(a.m) && a.m >= 0 && a.m <= MAX_M;
  return withTx5(env, async function (tx) {
    const nowMs = Date.now(), d = await tGet(env, tx, [qp, jp]), q = d[qp], j = d[jp];
    if (!q || q.status !== 'wait' || q.lease !== lid) return { writes: [], result: { road: 'moved' } };   // งานถูกแก้ระหว่างถาม (คิวถูกตั้งใหม่) = ไม่ใช้ผลนี้
    const clear = { lease: null, lease_until: null };
    if (!okM) {
      const t = c.tries + 1;
      return { writes: [wPatch(qp, Object.assign(clear, { tries: t, status: t >= MAX_TRIES ? 'dead' : 'wait', next_ms: nowMs + Math.min(5 * t, 60) * MIN, err: 'osrm_' + a.status }), { updateTime: q._updateTime })], result: { road: 'fail' } };
    }
    if (!j || j.void || j.status !== 'done') return { writes: [wPatch(qp, Object.assign(clear, { status: 'skip' }), { updateTime: q._updateTime })], result: { road: 'none' } };
    const pts = routePoints(j, await stopsOf(env, tx, jobId)), sig = await pointsSig(pts);
    if (sig !== c.sig) return { writes: [wPatch(qp, Object.assign(clear, { next_ms: nowMs }), { updateTime: q._updateTime })], result: { road: 'moved' } };
    const cfg = await tGet(env, tx, CFG_PATHS), t = cfg['rc_config/trucks'], s = cfg['rc_config/settings'];
    if (!t || !Array.isArray(t.items) || !s || !s.values) throw new Error('config missing');
    const jj = Object.assign({}, j, { id: jobId }); Object.defineProperty(jj, '_updateTime', { value: j._updateTime, enumerable: false });
    const ctx = { env: env, tx: tx, actor: { emp: null, role: 'system', via: 'road' }, now: iso(nowMs), nowMs: nowMs, docs: cfg, opHash: 'road' + lid + randomHex(8), cfg: { trucks: t.items, settings: s.values } };
    const km = Math.round(a.m / 100);
    const w = await roadSettle(ctx, jj, { road_km_t: km, road_src: 'osrm', road_sig: sig, road_at: iso(nowMs) });
    return { writes: w.concat([wPatch(qp, Object.assign(clear, { status: 'done', tries: 0, err: null, at: iso(nowMs) }), { updateTime: q._updateTime })]), result: { road: 'done', km_t: km, pts: ptsOut(pts) } };
  });
}

export const ROAD_COMMANDS = {
  'job-road-now': {
    noCfg: true, after: 'road_now',
    allow: ['opId', 'job_id'],
    paths: function (b) { return ['rc_jobs/' + reqId(b.job_id, 'งาน')]; },
    run: async function (ctx, b) {
      if (ctx.actor.role !== 'owner' && ctx.actor.role !== 'admin') throw new Reject('forbidden', 'เฉพาะเจ้าของ/แอดมิน');
      if (!ctx.docs['rc_jobs/' + b.job_id]) throw new Reject('not_found', 'ไม่พบงาน');
      return { writes: [], result: { job_id: b.job_id } };
    }
  }
};
