/**
 * 지적 및 건물개황도 캔버스 편집기 (원본 VAAS index.html 의 그리기 로직을 옮김)
 * 좌표는 모두 캔버스 픽셀(1200×850)
 */
import { H, W } from "./geo";
import type { Item, Pt } from "./types";

export type ViewMode = "cad" | "sat" | "mix";
export interface BaseParcel {
  jibun: string;
  rings: Pt[][];
  target?: boolean;
}

export const COLORS = { parcel: "#ed2224", road: "#ffff00", building: "#1362fb", text: "#3e3a39" } as const;
export const KIND_LABEL = { parcel: "본건", road: "도로", building: "건물", text: "텍스트" } as const;

export class Sketch {
  ctx: CanvasRenderingContext2D;
  items: Item[] = [];
  pts: Pt[] = [];
  cursor: Pt | null = null;
  view: ViewMode = "cad";
  /** cad: 불러온 지적도 이미지, sat: 위성사진 */
  imgs: { cad?: HTMLImageElement; sat?: HTMLImageElement } = {};
  /** 브이월드에서 받은 지적 경계(벡터) */
  base: BaseParcel[] | null = null;
  /** 1px 당 m (축척 막대) */
  mpp: number | null = null;
  roadCandidates: Item[] = [];

  constructor(public canvas: HTMLCanvasElement, public onChange: () => void) {
    this.ctx = canvas.getContext("2d", { willReadFrequently: false })!;
  }

  hasCad() {
    return !!(this.base || this.imgs.cad);
  }

  /** 원본 resetLayerState */
  resetLayers(clearRoads = true) {
    if (clearRoads) this.roadCandidates = [];
    this.pts = [];
    this.cursor = null;
  }

  private image(im: HTMLImageElement, alpha = 1, gray = false) {
    const c = this.ctx;
    c.save();
    c.globalAlpha = alpha;
    if (gray) c.filter = "grayscale(1)";
    const s = Math.min(W / im.width, H / im.height);
    c.drawImage(im, (W - im.width * s) / 2, (H - im.height * s) / 2, im.width * s, im.height * s);
    c.restore();
  }

  private cadLines(onPhoto: boolean) {
    const c = this.ctx;
    c.save();
    c.lineJoin = "round";
    for (const p of this.base!) {
      for (const r of p.rings) {
        c.beginPath();
        r.forEach((v, i) => (i ? c.lineTo(v[0], v[1]) : c.moveTo(v[0], v[1])));
        c.closePath();
        c.strokeStyle = onPhoto ? "rgba(255,255,255,.85)" : "#8a8f98";
        c.lineWidth = onPhoto ? 1.2 : 1.4;
        c.stroke();
      }
    }
    // 지번 — 필지 중심(경계 상자 중앙)에, 필지가 너무 작으면 생략
    c.font = "500 13px Pretendard, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const p of this.base!) {
      const r = p.rings[0];
      if (!r?.length || !p.jibun) continue;
      const xs = r.map((v) => v[0]), ys = r.map((v) => v[1]);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      if (w < 34 || h < 16) continue;
      const [x, y] = labelPoint(r);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      if (onPhoto) {
        c.lineWidth = 3;
        c.strokeStyle = "rgba(0,0,0,.6)";
        c.strokeText(p.jibun, x, y);
        c.fillStyle = "#fff";
      } else c.fillStyle = "#555b66";
      c.fillText(p.jibun, x, y);
    }
    c.restore();
  }

  private background() {
    const c = this.ctx;
    const { cad, sat } = this.imgs;
    if (this.view === "cad") {
      c.fillStyle = "#fff";
      c.fillRect(0, 0, W, H);
      if (cad) this.image(cad, 1, true);
      else if (this.base) this.cadLines(false);
      return !!(cad || this.base);
    }
    if (this.view === "sat") {
      if (sat) this.image(sat);
      return !!sat;
    }
    // 중첩
    let ok = false;
    if (sat) (this.image(sat), (ok = true));
    if (cad) (this.image(cad, 0.55, true), (ok = true));
    else if (this.base) (this.cadLines(!!sat), (ok = true));
    return ok;
  }

  draw(o: Item) {
    const c = this.ctx;
    c.save();
    c.strokeStyle = c.fillStyle = o.color;
    c.lineWidth = o.width;
    c.globalAlpha = o.alpha;
    c.lineJoin = "round";
    const p = o.pts;
    if (o.shape === "mask") {
      for (const r of o.runs || []) c.fillRect(...r);
    } else if (o.kind === "text") {
      c.font = `600 ${o.font}px Pretendard, sans-serif`;
      c.fillText(o.text || "", p[0][0], p[0][1]);
    } else {
      c.beginPath();
      if (o.shape === "rect") c.rect(p[0][0], p[0][1], p[1][0] - p[0][0], p[1][1] - p[0][1]);
      else {
        p.forEach((v, i) => (i ? c.lineTo(v[0], v[1]) : c.moveTo(v[0], v[1])));
        if (o.shape === "poly" && !o.preview) c.closePath();
      }
      if (o.kind === "road" && o.shape !== "line" && !o.preview) c.fill();
      else c.stroke();
    }
    c.restore();
  }

  render(preview?: (pts: Pt[]) => Item) {
    const c = this.ctx;
    c.fillStyle = "#e9ebee";
    c.fillRect(0, 0, W, H);
    if (!this.background()) {
      c.strokeStyle = "#cfd4db";
      c.lineWidth = 2;
      for (let i = 0; i < 8; i++) (c.beginPath(), c.moveTo(i * 190 - 200, 0), c.lineTo(i * 190 + 120, H), c.stroke());
      for (let i = 0; i < 5; i++) (c.beginPath(), c.moveTo(0, i * 220 + 40), c.lineTo(W, i * 220 - 140), c.stroke());
      c.fillStyle = "#8b919a";
      c.font = "22px Pretendard, sans-serif";
      c.textAlign = "left";
      c.fillText(
        this.view === "sat" ? "위성사진이 없습니다 · 주소 조회 또는 위성사진 불러오기" : "예시 배경 · 주소를 조회하거나 지적도 이미지를 불러오세요",
        35,
        48
      );
    }
    this.items.forEach((o) => this.draw(o));
    if (this.pts.length && preview) {
      const p = this.cursor ? [...this.pts, this.cursor] : this.pts;
      if (p.length > 1) this.draw({ ...preview(p), preview: true });
      c.fillStyle = "#1362fb";
      this.pts.forEach((v) => c.fillRect(v[0] - 4, v[1] - 4, 8, 8));
    }
    this.compass();
    this.scaleBar();
  }

  /** 방위 표시 (원본과 같은 위치) */
  /** 사진 위에 그릴 때만 흰색 */
  private onPhoto() {
    return this.view !== "cad" && !!this.imgs.sat;
  }

  private compass() {
    const c = this.ctx;
    const photo = this.onPhoto();
    c.save();
    c.fillStyle = photo ? "#fff" : "#3e3a39";
    c.strokeStyle = "rgba(0,0,0,.5)";
    c.font = "bold 22px Pretendard, sans-serif";
    c.textAlign = "center";
    if (photo) (c.lineWidth = 3, c.strokeText("N", 1148, 45));
    c.fillText("N", 1148, 45);
    c.beginPath();
    c.moveTo(1148, 55);
    c.lineTo(1136, 90);
    c.lineTo(1160, 90);
    c.closePath();
    if (photo) (c.lineWidth = 2, c.stroke());
    c.fill();
    c.restore();
  }

  /** 축척 막대 (브이월드 조회 시) */
  private scaleBar() {
    if (!this.mpp) return;
    const target = 160 * this.mpp;
    const nice = [5, 10, 20, 25, 50, 100].find((v) => v >= target * 0.6) ?? 100;
    const px = nice / this.mpp;
    const c = this.ctx;
    const x = 30, y = H - 30;
    const dark = !this.onPhoto();
    c.save();
    c.fillStyle = dark ? "rgba(255,255,255,.85)" : "rgba(0,0,0,.45)";
    c.fillRect(x - 10, y - 30, px + 70, 42);
    c.strokeStyle = c.fillStyle = dark ? "#3e3a39" : "#fff";
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x, y - 8);
    c.lineTo(x, y);
    c.lineTo(x + px, y);
    c.lineTo(x + px, y - 8);
    c.stroke();
    c.font = "600 14px Pretendard, sans-serif";
    c.textAlign = "left";
    c.fillText(`${nice}m`, x + px + 8, y + 1);
    c.fillText("0", x - 3, y - 14);
    c.restore();
  }

  /** 화면 좌표 → 캔버스 좌표 */
  point(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    const s = Math.min(r.width / W, r.height / H);
    return [(e.clientX - r.left - (r.width - W * s) / 2) / s, (e.clientY - r.top - (r.height - H * s) / 2) / s];
  }

  /**
   * 위성사진 색상 기반 도로 추출 (원본과 같은 알고리즘: 1/2 해상도 플러드필)
   * 반환: 오류 문구 또는 null
   */
  floodRoad(p: Pt, tol: number): string | null {
    const im = this.imgs.sat;
    if (!im) return "위성사진이 없습니다.";
    const w = W / 2, h = H / 2;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const g = cv.getContext("2d", { willReadFrequently: true })!;
    const scale = Math.min(w / im.width, h / im.height), ox = (w - im.width * scale) / 2, oy = (h - im.height * scale) / 2;
    g.drawImage(im, ox, oy, im.width * scale, im.height * scale);
    const x = Math.floor(p[0] / 2), y = Math.floor(p[1] / 2);
    if (x < ox || y < oy || x >= ox + im.width * scale || y >= oy + im.height * scale) return "위성사진 범위 밖입니다.";
    const d = g.getImageData(0, 0, w, h).data;
    const seed = y * w + x, seen = new Uint8Array(w * h), q = new Int32Array(w * h);
    let head = 0, tail = 1;
    q[0] = seed;
    seen[seed] = 1;
    const rgb = [d[seed * 4], d[seed * 4 + 1], d[seed * 4 + 2]];
    while (head < tail) {
      const i = q[head++], a = i % w, b = Math.floor(i / w);
      for (const j of [a > 0 ? i - 1 : -1, a < w - 1 ? i + 1 : -1, b > 0 ? i - w : -1, b < h - 1 ? i + w : -1]) {
        if (j < 0 || seen[j]) continue;
        seen[j] = 1;
        const k = j * 4;
        if (d[k + 3] && Math.hypot(d[k] - rgb[0], d[k + 1] - rgb[1], d[k + 2] - rgb[2]) <= tol) q[tail++] = j;
      }
    }
    if (tail < 8 || tail > w * h * 0.2) return "추출 영역이 너무 작거나 넓습니다. 허용 범위를 조정해 다시 선택하세요.";
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < tail; i++) mask[q[i]] = 1;
    const runs: [number, number, number, number][] = [];
    for (let b = 0; b < h; b++) {
      for (let a = 0; a < w; ) {
        if (!mask[b * w + a]) {
          a++;
          continue;
        }
        const start = a;
        while (a < w && mask[b * w + a]) a++;
        runs.push([start * 2, b * 2, (a - start) * 2, 2]);
      }
    }
    this.items.push({ kind: "road", shape: "mask", color: COLORS.road, width: 4, alpha: 0.5, pts: [], runs, source: "위성사진 색상 추출" });
    return null;
  }
}

/** 다각형 내부의 라벨 위치 (무게중심, 밖이면 경계 상자 중앙) */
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
