/**
 * 지적 및 건물개황도 캔버스 편집기 — 좌표는 모두 캔버스 픽셀(W×H)
 * 배경은 지적도(브이월드 벡터)만.
 */
import { H, W } from "./geo";
import type { Item, Kind, Pt } from "./types";

export interface BaseParcel {
  jibun: string;
  rings: Pt[][];
  target?: boolean;
}

/** 항목별 고정 스타일 */
export const STYLE: Record<Exclude<Kind, "text">, { color: string; width: number; alpha: number; dash?: number[] }> = {
  parcel: { color: "#ed2224", width: 2, alpha: 1 },
  road: { color: "#ffff00", width: 2, alpha: 0.8 },
  building: { color: "#1362fb", width: 2, alpha: 1 },
  extra: { color: "#1362fb", width: 2, alpha: 1, dash: [8, 5] },
};
export const TEXT_COLOR = "#3e3a39";
export const KIND_LABEL: Record<Kind, string> = { parcel: "본건", road: "도로", building: "건물", extra: "제시외", text: "텍스트" };

export const EMPTY_MESSAGE = "왼쪽에서 토지 주소를 입력해주세요";

export class Sketch {
  ctx: CanvasRenderingContext2D;
  items: Item[] = [];
  pts: Pt[] = [];
  cursor: Pt | null = null;
  /** 목록에서 고른 도형 (도면에 강조) */
  selected: Item | null = null;
  /** 도로 수정 모드: 꼭짓점·중점 손잡이 표시 */
  editRoads = false;
  activeRoad: Item | null = null;
  /** 브이월드에서 받은 지적 경계(벡터) */
  base: BaseParcel[] | null = null;
  /** 1px 당 m (축척 막대) */
  mpp: number | null = null;
  roadCandidates: Item[] = [];

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
  }

  private cadLines() {
    const c = this.ctx;
    const parcels = this.items.filter((o) => o.kind === "parcel");
    c.save();
    c.lineJoin = "round";
    c.strokeStyle = "#8a8f98";
    c.lineWidth = 1.2;
    for (const p of this.base!) {
      for (const r of p.rings) {
        c.beginPath();
        r.forEach((v, i) => (i ? c.lineTo(v[0], v[1]) : c.moveTo(v[0], v[1])));
        c.closePath();
        c.stroke();
      }
    }
    // 지번 — 필지가 너무 작으면 생략
    c.font = "500 17px Pretendard, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = "#555b66";
    for (const p of this.base!) {
      const r = p.rings[0];
      if (!r?.length || !p.jibun) continue;
      const xs = r.map((v) => v[0]), ys = r.map((v) => v[1]);
      if (Math.max(...xs) - Math.min(...xs) < 46 || Math.max(...ys) - Math.min(...ys) < 20) continue;
      const [x, y] = labelPoint(r);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      if (parcels.some((o) => inside([x, y], o.pts))) continue; // 본건 안은 일련번호만
      c.fillText(p.jibun, x, y);
    }
    c.restore();
  }

  private path(o: Item) {
    const c = this.ctx, p = o.pts;
    c.beginPath();
    if (o.shape === "rect") c.rect(p[0][0], p[0][1], p[1][0] - p[0][0], p[1][1] - p[0][1]);
    else {
      p.forEach((v, i) => (i ? c.lineTo(v[0], v[1]) : c.moveTo(v[0], v[1])));
      if (o.shape === "poly" && !o.preview) c.closePath();
    }
  }

  /** 다각형 내부 45° 빗금 */
  private hatch(o: Item) {
    const c = this.ctx;
    const xs = o.pts.map((v) => v[0]), ys = o.pts.map((v) => v[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    c.save();
    this.path(o);
    c.clip();
    c.setLineDash([]);
    c.lineWidth = 1;
    c.beginPath();
    for (let d = x0 - (y1 - y0); d < x1; d += 9) {
      c.moveTo(d, y1);
      c.lineTo(d + (y1 - y0), y0);
    }
    c.stroke();
    c.restore();
  }

  draw(o: Item) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = c.fillStyle = o.color;
    c.lineWidth = o.width;
    c.globalAlpha = o.alpha;
    c.lineJoin = "round";
    if (o.kind === "extra") c.setLineDash(STYLE.extra.dash!);
    if (o.shape === "mask") {
      for (const r of o.runs || []) c.fillRect(...r);
    } else if (o.kind === "text") {
      c.font = `600 ${o.font}px Pretendard, sans-serif`;
      c.textBaseline = "alphabetic";
      c.fillText(o.text || "", o.pts[0][0], o.pts[0][1]);
    } else {
      this.path(o);
      if (o.kind === "road" && o.shape !== "line" && !o.preview) c.fill();
      else {
        if (o.fill === "hatch" && !o.preview && o.pts.length > 2) {
          this.hatch(o);
          this.path(o); // 빗금이 현재 경로를 바꾸므로 외곽선 경로를 다시 만듦
        }
        c.stroke();
      }
    }
    c.restore();
  }

  render(preview?: (pts: Pt[]) => Item | null) {
    const c = this.ctx;
    c.fillStyle = "#fff";
    c.fillRect(0, 0, W, H);
    if (this.base) this.cadLines();
    else if (!this.items.length) {
      c.fillStyle = "#9ca3af";
      c.font = "500 30px Pretendard, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(EMPTY_MESSAGE, W / 2, H / 2);
    }
    for (const o of this.items) {
      if (o === this.selected) this.highlight(o);
      this.draw(o);
    }
    this.serials();
    if (this.editRoads) this.handles();
    if (this.pts.length && preview) {
      const p = this.cursor ? [...this.pts, this.cursor] : this.pts;
      const item = p.length > 1 ? preview(p) : null;
      if (item) this.draw({ ...item, preview: true });
      c.fillStyle = "#1362fb";
      this.pts.forEach((v) => c.fillRect(v[0] - 4, v[1] - 4, 8, 8));
    }
    this.scaleBar();
  }

  /** 목록에서 고른 도형 강조 */
  private highlight(o: Item) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = "rgba(255, 140, 0, .45)";
    c.fillStyle = "rgba(255, 140, 0, .12)";
    c.lineWidth = 10;
    c.lineJoin = "round";
    if (o.kind === "text") {
      c.font = `600 ${o.font}px Pretendard, sans-serif`;
      const w = c.measureText(o.text || "").width;
      c.fillRect(o.pts[0][0] - 6, o.pts[0][1] - (o.font || 22) - 2, w + 12, (o.font || 22) + 12);
    } else if (o.pts.length > 1) {
      this.path(o);
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  /** 본건 일련번호 (1), (2)… 도형 가운데 */
  private serials() {
    const c = this.ctx;
    c.save();
    c.font = "700 32px Pretendard, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    this.items
      .filter((o) => o.kind === "parcel")
      .forEach((o, i) => {
        const [x, y] = labelPoint(o.pts);
        const t = `(${i + 1})`;
        c.lineWidth = 5;
        c.strokeStyle = "#fff";
        c.strokeText(t, x, y);
        c.fillStyle = STYLE.parcel.color;
        c.fillText(t, x, y);
      });
    c.restore();
  }

  roads() {
    return this.items.filter((o) => o.kind === "road" && o.shape === "poly");
  }

  /** 도로 수정 손잡이: 꼭짓점(■), 변 가운데(●) */
  private handles() {
    const c = this.ctx;
    c.save();
    for (const o of this.roads()) {
      const active = o === this.activeRoad;
      c.lineWidth = active ? 2.5 : 1.5;
      c.strokeStyle = active ? "#e67700" : "#8a6d00";
      this.path(o);
      c.stroke();
      o.pts.forEach((a, i) => {
        const b = o.pts[(i + 1) % o.pts.length];
        c.fillStyle = "#fff";
        c.beginPath();
        c.arc((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 4, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      });
      for (const v of o.pts) {
        c.fillStyle = active ? "#e67700" : "#fff";
        c.fillRect(v[0] - 5, v[1] - 5, 10, 10);
        c.strokeRect(v[0] - 5, v[1] - 5, 10, 10);
      }
    }
    c.restore();
  }

  /** 가장 가까운 도로 꼭짓점 */
  vertexAt(p: Pt, tol: number) {
    let best: { item: Item; i: number; d: number } | null = null;
    for (const o of this.roads())
      o.pts.forEach((v, i) => {
        const d = Math.hypot(v[0] - p[0], v[1] - p[1]);
        if (d <= tol && (!best || d < best.d)) best = { item: o, i, d };
      });
    return best as { item: Item; i: number; d: number } | null;
  }

  /** 가장 가까운 변 가운데 점 → 그 자리에 꼭짓점 삽입할 위치 */
  midAt(p: Pt, tol: number) {
    for (const o of this.roads())
      for (let i = 0; i < o.pts.length; i++) {
        const a = o.pts[i], b = o.pts[(i + 1) % o.pts.length];
        if (Math.hypot((a[0] + b[0]) / 2 - p[0], (a[1] + b[1]) / 2 - p[1]) <= tol) return { item: o, i: i + 1 };
      }
    return null;
  }

  roadAt(p: Pt) {
    const r = this.roads();
    for (let i = r.length - 1; i >= 0; i--) if (inside(p, r[i].pts)) return r[i];
    return null;
  }

  /** 화면 1px 이 캔버스 몇 px 인지 */
  unit() {
    const r = this.canvas.getBoundingClientRect();
    return W / Math.max(1, Math.min(r.width, (r.height * W) / H));
  }

  /** 축척 막대 (오른쪽 아래) */
  private scaleBar() {
    if (!this.mpp || !this.base) return;
    const target = 160 * this.mpp;
    const nice = [5, 10, 20, 25, 50, 100].find((v) => v >= target * 0.6) ?? 100;
    const px = nice / this.mpp;
    const c = this.ctx;
    const x = W - px - 70, y = H - 22;
    c.save();
    c.fillStyle = "rgba(255,255,255,.9)";
    c.fillRect(x - 12, y - 28, px + 76, 40);
    c.strokeStyle = c.fillStyle = "#3e3a39";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, y - 8);
    c.lineTo(x, y);
    c.lineTo(x + px, y);
    c.lineTo(x + px, y - 8);
    c.stroke();
    c.font = "600 14px Pretendard, sans-serif";
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillText(`${nice}m`, x + px + 8, y + 1);
    c.fillText("0", x - 3, y - 13);
    c.restore();
  }

  /** 화면 좌표 → 캔버스 좌표 */
  point(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    const s = Math.min(r.width / W, r.height / H);
    return [(e.clientX - r.left - (r.width - W * s) / 2) / s, (e.clientY - r.top - (r.height - H * s) / 2) / s];
  }
}

/** 각도 θ(도)로 기울어진 사각형: 대각선 두 점 → 꼭짓점 4개 */
export function rotatedRect(a: Pt, b: Pt, deg: number): Pt[] {
  const t = (deg * Math.PI) / 180;
  const u: Pt = [Math.cos(t), Math.sin(t)], v: Pt = [-Math.sin(t), Math.cos(t)];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const pu = dx * u[0] + dy * u[1], pv = dx * v[0] + dy * v[1];
  return [a, [a[0] + u[0] * pu, a[1] + u[1] * pu], b, [a[0] + v[0] * pv, a[1] + v[1] * pv]];
}

/** 다각형의 가장 긴 변 방향(도, -90~90) — 본건 방향 맞추기용 */
export function mainAngle(r: Pt[]): number {
  let best = 0, len = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > len) (len = d), (best = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI);
  }
  while (best > 90) best -= 180;
  while (best <= -90) best += 180;
  return Math.round(best);
}

export function inside(p: Pt, r: Pt[]) {
  let b = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], z = r[j];
    if (a[1] > p[1] !== z[1] > p[1] && p[0] < ((z[0] - a[0]) * (p[1] - a[1])) / (z[1] - a[1]) + a[0]) b = !b;
  }
  return b;
}

/** 다각형 내부의 라벨 위치 (무게중심) */
export function labelPoint(r: Pt[]): Pt {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    a += f;
    cx += (r[j][0] + r[i][0]) * f;
    cy += (r[j][1] + r[i][1]) * f;
  }
  if (Math.abs(a) < 1e-6) return r[0];
  return [cx / (3 * a), cy / (3 * a)];
}

export function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
    im.src = src;
  });
}
