/** 지적도 캔버스 크기 — A4 양식 가운데 박스(638×720 단위)의 지적도 행(10:50:25:10 중 50, 여백 5) 비율: 628 × 369 */
export const W = 1200;
export const H = 705;
/** 주변 필지를 도면 범위보다 이만큼(도면 px) 더 받음 — 지적도만 보기에서 화면을 꽉 채우기 위해 */
export const FETCH_PAD = 350;

const R = 6378137;

/** 경위도 → Web Mercator 정규좌표 (0~1) */
export function merc(lon: number, lat: number): [number, number] {
  const s = Math.sin((lat * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

/** Web Mercator 정규좌표 → 경위도 */
export function unmerc(x: number, y: number): [number, number] {
  const lon = x * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [lon, lat];
}

/** 화면 기준: 캔버스 중심의 메르카토르 좌표와 정규단위당 픽셀 수 */
export interface View {
  cx: number;
  cy: number;
  ppu: number;
  /** 화면 1px 당 지상 거리(m) */
  mpp: number;
}

/** 필지 경계가 캔버스에 적당히 들어오도록 축척 결정 (1px = 0.12~0.4m) */
export function fitView(rings: [number, number][][], fill = 0.4): View {
  const pts = rings.flat().map(([lon, lat]) => merc(lon, lat));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const lat = unmerc(cx, cy)[1];
  const groundPerUnit = 2 * Math.PI * R * Math.cos((lat * Math.PI) / 180);
  const fit = Math.min((W * fill) / Math.max(maxX - minX, 1e-12), (H * fill) / Math.max(maxY - minY, 1e-12));
  const mpp = Math.min(0.4, Math.max(0.12, groundPerUnit / fit));
  return { cx, cy, ppu: groundPerUnit / mpp, mpp };
}

export function project(v: View, lon: number, lat: number): [number, number] {
  const [x, y] = merc(lon, lat);
  return [W / 2 + (x - v.cx) * v.ppu, H / 2 + (y - v.cy) * v.ppu];
}

/** 캔버스 전체 범위(경위도) — [minLon, minLat, maxLon, maxLat] */
export function extent(v: View, pad = 0): [number, number, number, number] {
  const [x0, y0] = [v.cx - (W / 2 + pad) / v.ppu, v.cy - (H / 2 + pad) / v.ppu];
  const [x1, y1] = [v.cx + (W / 2 + pad) / v.ppu, v.cy + (H / 2 + pad) / v.ppu];
  const [minLon, maxLat] = unmerc(x0, y0);
  const [maxLon, minLat] = unmerc(x1, y1);
  return [minLon, minLat, maxLon, maxLat];
}

/** 캔버스 좌표를 다른 화면 기준으로 옮김 (본건 추가로 축척이 바뀔 때 기존 도형 보존) */
export function remap(from: View, to: View, p: [number, number]): [number, number] {
  const X = from.cx + (p[0] - W / 2) / from.ppu;
  const Y = from.cy + (p[1] - H / 2) / from.ppu;
  return [W / 2 + (X - to.cx) * to.ppu, H / 2 + (Y - to.cy) * to.ppu];
}
