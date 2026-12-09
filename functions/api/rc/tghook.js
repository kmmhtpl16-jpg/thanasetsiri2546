// POST /api/rc/tghook — webhook ของบอท Telegram รุ่งชัย (ขั้น B5b · 26 พ.ย. 69)
// ตั้งตอน deploy: setWebhook(url, secret_token = RC_TG_HOOK_SECRET, allowed_updates = ["callback_query"])
// · หัว X-Telegram-Bot-Api-Secret-Token ต้องตรง (เวลาคงที่) · ไม่ตรง/ไม่ได้ตั้ง = 401 ไม่ทำอะไร
// · ตรงแล้ว = ตอบ 200 เสมอ (Telegram จะไม่ยิงซ้ำวน) · ปุ่มใช้ได้ครั้งเดียว (rc_tg_confirm.used_at) จึงยิงซ้ำก็ไม่คิดเงินซ้ำ
// · ไม่ต้องมีหัว Origin (Telegram ยิงมาจากเซิร์ฟเวอร์) · จำกัดขนาด 64 KB
import { secretOk, handleUpdate } from '../../_lib/rc-tg.js';

const MAX = 65536;
// อ่าน body ทีละก้อน เกิน MAX ไบต์ = หยุดอ่านทันที (ไม่เชื่อ Content-Length)
async function readCapped(request, max) {
  if (!request.body) return '';
  const rd = request.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.byteLength; if (n > max) { try { await rd.cancel(); } catch (e) {} return null; } parts.push(value); }
  const all = new Uint8Array(n); let o = 0; parts.forEach(function (p) { all.set(p, o); o += p.byteLength; });
  return new TextDecoder('utf-8', { fatal: true }).decode(all);
}
const ok = function (s) { return new Response(s || 'ok', { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } }); };
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!secretOk(env, request.headers.get('X-Telegram-Bot-Api-Secret-Token'))) return new Response('no', { status: 401 });
  if (env && env.RC_FREEZE === '1') return ok();   // ปิดรับข้อมูล: ปุ่มยืนยันราคาไม่ทำอะไร (ตอบ 200 กัน Telegram ส่งซ้ำ)
  let u = null;
  try {
    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > MAX) return ok();
    const t = await readCapped(request, MAX); if (t === null) return ok();
    u = JSON.parse(t);
  } catch (e) { return ok(); }
  try { await handleUpdate(env, u); } catch (e) { /* ไม่ให้ Telegram ยิงซ้ำ · ปุ่มยังไม่ถูกใช้ถ้าธุรกรรมไม่ commit */ }
  return ok();
}
export async function onRequestGet() { return new Response('no', { status: 405 }); }
