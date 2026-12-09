// rc-text.js — ตัดข้อความให้เป็นบรรทัดเดียว (ย้ายจาก rc-tank.js ตรงตัว · C2 r3 1 ธ.ค. 69)
// แยกไฟล์เพื่อตัดวง import rc-jobs → rc-notify → rc-tank → rc-jobs (ตัวรวมไฟล์ C2 ไม่รับ import วงกลม) · ไม่มี import
export function oneLine(s, n) { return String(s == null ? '' : s).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n || 60); }
