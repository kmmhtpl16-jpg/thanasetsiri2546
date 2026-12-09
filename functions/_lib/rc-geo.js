// rc-geo.js — ระยะทางของงาน (ขั้น B5d · 27 พ.ย. 69)
// เส้นตรง (แบบเดิม routePts/routeKm ของแอป + route_km_sub ของฐาน): จุด = ต้นทาง → ปลายทาง → จุดแวะ (เรียง seq แล้วเวลา · ไม่นับที่ยกเลิก/ไม่มีพิกัด)
//   รวม haversine (รัศมี 6371 กม.) ทีละช่วง ปัด 0.1 กม. → เก็บ km_t = กม.×10 (จำนวนเต็ม) · จุดน้อยกว่า 2 = ไม่มีระยะ (null)
// ใช้ km_t เส้นตรงจับคู่ราคางานเดิม (±3 กม.) เหมือนเดิม · ระยะตามถนนเก็บแยก road_km_t (rc-road.js) ใช้แสดงผลเท่านั้น
const R = 6371, toR = Math.PI / 180;
export function haversine(a, b) {
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.sin(dLng / 2) * Math.sin(dLng / 2) * Math.cos(a.lat * toR) * Math.cos(b.lat * toR);
  return 2 * R * Math.asin(Math.sqrt(h));
}
const okPt = function (lat, lng) { return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180; };
export function routePoints(job, stops) {
  const pts = [];
  if (okPt(job.start_lat, job.start_lng)) pts.push({ lat: job.start_lat, lng: job.start_lng });
  if (okPt(job.end_lat, job.end_lng)) pts.push({ lat: job.end_lat, lng: job.end_lng });
  (stops || []).filter(function (s) { return s && !s.void && okPt(s.lat, s.lng); })
    .sort(function (a, b) { return ((a.seq || 0) - (b.seq || 0)) || (Date.parse(a.at || a.created_at || '') || 0) - (Date.parse(b.at || b.created_at || '') || 0); })
    .forEach(function (s) { pts.push({ lat: s.lat, lng: s.lng }); });
  return pts;
}
// กม.×10 เส้นตรง (null = จุดไม่พอ)
export function straightKmT(pts) {
  if (!pts || pts.length < 2) return null;
  let d = 0; for (let i = 1; i < pts.length; i++) d += haversine(pts[i - 1], pts[i]);
  const t = Math.round(d * 10);
  return Number.isSafeInteger(t) && t >= 0 && t <= 1000000 ? t : null;
}
// ลายเซ็นของชุดจุด (ระยะถนนใช้ได้เฉพาะเมื่อจุดยังตรงกับตอนคำนวณ)
export async function pointsSig(pts) {
  const s = JSON.stringify((pts || []).map(function (p) { return [Math.round(p.lng * 1e6), Math.round(p.lat * 1e6)]; }));
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).slice(0, 16).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
}
