/**
 * 지적 및 건물개황도 캔버스 편집기
 * - 도형 좌표는 "도면 좌표"(W×H, 문서 시트의 지적도 칸 = 내보내기 범위)
 * - 화면 캔버스는 크기가 자유롭고, 도면 좌표를 가운데 맞춤(contain)으로 그림.
 *   범위 밖 주변 필지도 그려서 지적도만 보기에서 화면이 꽉 차 보임.
 */
import { H, W } from "./geo";
import type { Item, Kind, Pt } from "./types";

export interface BaseParcel {
  jibun: string;
  rings: Pt[][];
}

type StyleKind = Exclude<Kind, "text">;
/** 항목별 고정 스타일 */
export const STYLE: Record<StyleKind, { color: string; width: number; alpha: number; dash?: number[] }> = {
  parcel: { color: "#ed2224", width: 2, alpha: 1 },
  road: { color: "#ffff00", width: 2, alpha: 0.8 },
  building: { color: "#1362fb", width: 2, alpha: 1 },
  extra: { color: "#1362fb", width: 2, alpha: 1, dash: [8, 5] },
  bline: { color: "#8c8c8c", width: 1, alpha: 1, dash: [6, 4] },
  plan: { color: "#ed2224", width: 1, alpha: 1, dash: [6, 4] },
};
export const TEXT_COLOR = "#3e3a39";
export const KIND_LABEL: Record<Kind, string> = {
  parcel: "토지",
  road: "도로",
  building: "건물",
  extra: "제시외건물",
  bline: "건축선",
  plan: "도시계획시설",
  text: "텍스트",
};

const GA = "가나다라마바사아자차카타파하";
const GIYEOK = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ";
/** 일련번호: 토지 (1)(2) / 건물 (가)(나) / 제시외 (ㄱ)(ㄴ) */
export function serial(kind: Kind, i: number) {
  if (kind === "parcel") return `(${i + 1})`;
  const set = kind === "building" ? GA : kind === "extra" ? GIYEOK : "";
  return set ? `(${set[i] ?? i + 1})` : "";
}

export class Sketch {
  ctx: CanvasRenderingContext2D;
  items: Item[] = [];
  pts: Pt[] = [];
  cursor: Pt | null = null;
  base: BaseParcel[] | null = null;
  /** 도면 1px 당 m (축척 막대) */
  mpp: number | null = null;
  roadCandidates: Item[] = [];
  /** 목록에서 고른 도형 (도면에 강조) */
  selected: Item | null = null;
  /** 도로 수정 모드 */
  editRoads = false;
  activeRoad: Item | null = null;
  /** 도면 좌표 → 캔버스 픽셀 */
  private cam = { k: 1, ox: 0, oy: 0 };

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
    const dash = o.kind !== "text" ? STYLE[o.kind]?.dash : undefined;
    if (dash) c.setLineDash(dash);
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

  /** 그리기. target 을 주면 그 캔버스(W×H 등)에 같은 도면을 그림 (내보내기용) */
  render(preview?: (pts: Pt[]) => Item | null, target?: HTMLCanvasElement, opts: { clean?: boolean } = {}) {
    const cv = target ?? this.canvas;
    const prev = this.ctx;
    this.ctx = cv.getContext("2d")!;
    const c = this.ctx;
    const k = Math.min(cv.width / W, cv.height / H);
    const cam = { k, ox: (cv.width - W * k) / 2, oy: (cv.height - H * k) / 2 };
    if (!target) this.cam = cam;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = "#fff";
    c.fillRect(0, 0, cv.width, cv.height);
    c.setTransform(k, 0, 0, k, cam.ox, cam.oy);
    if (this.base) this.cadLines();
    for (const o of this.items) {
      if (!opts.clean && o === this.selected) this.highlight(o);
      this.draw(o);
    }
    this.serials();
    if (!opts.clean && this.editRoads) this.handles(k);
    if (!opts.clean && this.pts.length && preview) {
      const p = this.cursor ? [...this.pts, this.cursor] : this.pts;
      const item = p.length > 1 ? preview(p) : null;
      if (item) this.draw({ ...item, preview: true });
      c.fillStyle = "#1362fb";
      this.pts.forEach((v) => c.fillRect(v[0] - 4, v[1] - 4, 8, 8));
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    this.scaleBar(cv.width, cv.height, k);
    this.ctx = prev;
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
      if (o.shape !== "line") c.fill();
      c.stroke();
    }
    c.restore();
  }

  /** 일련번호: 토지 (1) 빨강, 건물 (가)·제시외 (ㄱ) 파랑 — 도형 가운데 */
  private serials() {
    const c = this.ctx;
    c.save();
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineJoin = "round";
    for (const kind of ["parcel", "building", "extra"] as const) {
      c.font = kind === "parcel" ? "700 32px Pretendard, sans-serif" : "700 24px Pretendard, sans-serif";
      this.items
        .filter((o) => o.kind === kind && o.pts.length > 2)
        .forEach((o, i) => {
          const [x, y] = labelPoint(o.pts);
          const t = serial(kind, i);
          c.lineWidth = 5;
          c.strokeStyle = "#fff";
          c.strokeText(t, x, y);
          c.fillStyle = STYLE[kind].color;
          c.fillText(t, x, y);
        });
    }
    c.restore();
  }

  roads() {
    return this.items.filter((o) => o.kind === "road" && o.shape === "poly");
  }

  /** 도로 수정 손잡이: 꼭짓점(■), 변 가운데(●) — 화면에서 같은 크기 */
  private handles(k: number) {
    const c = this.ctx;
    const r = this.canvas.getBoundingClientRect();
    const u = this.canvas.width / Math.max(1, r.width) / k;
    c.save();
    for (const o of this.roads()) {
      const active = o === this.activeRoad;
      c.lineWidth = (active ? 2.5 : 1.5) * u;
      c.strokeStyle = active ? "#e67700" : "#8a6d00";
      this.path(o);
      c.stroke();
      o.pts.forEach((a, i) => {
        const b = o.pts[(i + 1) % o.pts.length];
        c.fillStyle = "#fff";
        c.beginPath();
        c.arc((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 3.5 * u, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      });
      for (const v of o.pts) {
        c.fillStyle = active ? "#e67700" : "#fff";
        c.fillRect(v[0] - 4.5 * u, v[1] - 4.5 * u, 9 * u, 9 * u);
        c.strokeRect(v[0] - 4.5 * u, v[1] - 4.5 * u, 9 * u, 9 * u);
      }
    }
    c.restore();
  }

  vertexAt(p: Pt, tol: number) {
    let best: { item: Item; i: number; d: number } | null = null;
    for (const o of this.roads())
      o.pts.forEach((v, i) => {
        const d = Math.hypot(v[0] - p[0], v[1] - p[1]);
        if (d <= tol && (!best || d < best.d)) best = { item: o, i, d };
      });
    return best as { item: Item; i: number; d: number } | null;
  }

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

  /** 텍스트가 차지하는 영역 (도면 좌표) */
  textBox(o: Item) {
    const c = this.ctx;
    c.save();
    c.font = `600 ${o.font}px Pretendard, sans-serif`;
    const w = c.measureText(o.text || "").width;
    c.restore();
    const f = o.font || 22;
    return { x: o.pts[0][0], y: o.pts[0][1] - f, w, h: f * 1.25 };
  }

  /** 끌어서 옮길 수 있는 항목(건물·제시외·선·텍스트) 중 맨 위 */
  hitItem(p: Pt, tol: number): Item | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const o = this.items[i];
      if (o.kind === "text") {
        const b = this.textBox(o);
        if (p[0] >= b.x - tol && p[0] <= b.x + b.w + tol && p[1] >= b.y - tol && p[1] <= b.y + b.h + tol) return o;
      } else if ((o.kind === "building" || o.kind === "extra") && o.pts.length > 2) {
        if (inside(p, o.pts) || nearPath(p, o.pts, tol, true)) return o;
      } else if (o.kind === "bline" || o.kind === "plan") {
        if (nearPath(p, o.pts, tol, false)) return o;
      }
    }
    return null;
  }

  /** 항목 옮기기 */
  translate(o: Item, dx: number, dy: number) {
    o.pts = o.pts.map(([x, y]) => [x + dx, y + dy] as Pt);
    if (o.src) o.src = o.src.map(([x, y]) => [x + dx, y + dy] as Pt);
  }

  /** 화면(CSS) 1px 이 도면 좌표 몇 px 인지 */
  unit() {
    const r = this.canvas.getBoundingClientRect();
    return this.canvas.width / Math.max(1, r.width) / this.cam.k;
  }

  /** 축척 막대 (캔버스 오른쪽 아래) */
  private scaleBar(cw: number, ch: number, k: number) {
    if (!this.mpp || !this.base) return;
    const c = this.ctx;
    const f = Math.max(0.6, Math.min(2.5, k)); // 글씨 배율
    const mppScreen = this.mpp / k;
    const target = 160 * f * mppScreen;
    const nice = [5, 10, 20, 25, 50, 100, 200].find((v) => v >= target * 0.6) ?? 200;
    const px = nice / mppScreen;
    const x = cw - px - 70 * f, y = ch - 22 * f;
    c.save();
    c.fillStyle = "rgba(255,255,255,.9)";
    c.fillRect(x - 12 * f, y - 28 * f, px + 76 * f, 40 * f);
    c.strokeStyle = c.fillStyle = "#3e3a39";
    c.lineWidth = 2 * f;
    c.beginPath();
    c.moveTo(x, y - 8 * f);
    c.lineTo(x, y);
    c.lineTo(x + px, y);
    c.lineTo(x + px, y - 8 * f);
    c.stroke();
    c.font = `600 ${14 * f}px Pretendard, sans-serif`;
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.fillText(`${nice}m`, x + px + 8 * f, y + 1);
    c.fillText("0", x - 3 * f, y - 13 * f);
    c.restore();
  }

  /** 화면 좌표 → 도면 좌표 */
  point(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    const sx = this.canvas.width / Math.max(1, r.width), sy = this.canvas.height / Math.max(1, r.height);
    const { k, ox, oy } = this.cam;
    return [((e.clientX - r.left) * sx - ox) / k, ((e.clientY - r.top) * sy - oy) / k];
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

/**
 * 사각형 각도만 바꾸기: 가로·세로 길이는 그대로 두고 가운데를 중심으로 회전
 * (pts 는 rotatedRect 순서: 0→1 이 가로, 1→2 가 세로)
 */
export function rerotate(pts: Pt[], from: number, to: number): Pt[] {
  const t0 = (from * Math.PI) / 180, t1 = (to * Math.PI) / 180;
  const u0: Pt = [Math.cos(t0), Math.sin(t0)], v0: Pt = [-Math.sin(t0), Math.cos(t0)];
  const w = (pts[1][0] - pts[0][0]) * u0[0] + (pts[1][1] - pts[0][1]) * u0[1];
  const h = (pts[2][0] - pts[1][0]) * v0[0] + (pts[2][1] - pts[1][1]) * v0[1];
  const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2;
  const u: Pt = [Math.cos(t1), Math.sin(t1)], v: Pt = [-Math.sin(t1), Math.cos(t1)];
  const at = (a: number, b: number): Pt => [cx + u[0] * a + v[0] * b, cy + u[1] * a + v[1] * b];
  return [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)];
}

/** 다각형의 가장 긴 변 방향(도, -90~90) */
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

/** 점이 선(또는 닫힌 경계)에서 tol 이내인지 */
export function nearPath(p: Pt, pts: Pt[], tol: number, closed: boolean) {
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)) <= tol) return true;
  }
  return false;
}

/** 각도 θ 기준으로 도형을 감싸는 사각형의 대각선 두 점 (다각형 → 사각형 변환용) */
export function orientedBox(pts: Pt[], deg: number): [Pt, Pt] {
  const t = (deg * Math.PI) / 180;
  const u: Pt = [Math.cos(t), Math.sin(t)], v: Pt = [-Math.sin(t), Math.cos(t)];
  const us = pts.map((p) => p[0] * u[0] + p[1] * u[1]), vs = pts.map((p) => p[0] * v[0] + p[1] * v[1]);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  return [
    [u[0] * u0 + v[0] * v0, u[1] * u0 + v[1] * v0],
    [u[0] * u1 + v[0] * v1, u[1] * u1 + v[1] * v1],
  ];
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
