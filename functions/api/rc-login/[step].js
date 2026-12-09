// POST /api/rc-login/<start|token> — ล็อกอินรุ่งชัย (ไม่ต้องมีบัตร) · ขั้น B2e 26 พ.ย. 69 · ตรรกะทั้งหมดอยู่ใน _lib/rc-login.js
import { json } from '../../_lib/tha-auth.js';
import { onLoginRequest } from '../../_lib/rc-login.js';
export async function onRequestPost(context) { return onLoginRequest(context, String(context.params && context.params.step || '')); }
export async function onRequestGet() { return json({ ok: false, error: 'use POST' }, 405); }
