import { H, W } from "./geo";
import { KIND_LABEL, STYLE, serial } from "./sketch";
import type { Item } from "./types";

export type LegendKey = "parcel" | "building" | "extra" | "road" | "bline" | "plan";

/** 화면 양식은 페이지 폭 794 단위(u)로 배치 — PNG 는 가운데 박스만 같은 숫자로 그림 */
const FONT = "Pretendard, sans-serif";
const GRAY = "#808080";
/** 지적도 위아래 구분선·범례 외곽선 */
const LIGHT = "#dddddd";

/** 가운데 박스와 그 안의 행 (단위 u) */
const BOX = { x: 77, y: 258, w: 638, h: 720 };
const ROWS = [10, 50, 25, 10];
/** 세 번째 행 글씨 (13 + 1pt) */
const TEXT_PX = 14.33;

/** 세 번째 행에 자동으로 들어가는 줄: 토지·건물·제시외건물 */
export function summaryLines(items: Item[]) {
  const out: string[] = [];
  const parcels = items.filter((o) => o.kind === "parcel");
  if (parcels.length) out.push(`토지 : ${parcels.map((o, i) => `${serial("parcel", i)} ${o.label ?? ""}`.trim()).join(", ")}`);
  for (const kind of ["building", "extra"] as const) {
    const list = items.filter((o) => o.kind === kind && o.pts.length > 2);
    if (list.length) out.push(`${KIND_LABEL[kind]} : ${list.map((_, i) => serial(kind, i)).join(", ")}`);
  }
  return out;
}

function wrap(g: CanvasRenderingContext2D, text: string, max: number) {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const ch of para) {
      if (g.measureText(line + ch).width > max && line) (out.push(line), (line = ch));
      else line += ch;
    }
    out.push(line);
  }
  return out;
}

/** 범례 견본 (px 단위) */
function swatch(g: CanvasRenderingContext2D, k: LegendKey, x: number, my: number, sw: number, sh: number) {
  if (k === "road") {
    g.fillStyle = "#ffff00";
    g.fillRect(x, my - sh / 2, sw, sh);
  }
  g.strokeStyle = "#cfcfcf";
  g.lineWidth = 1.5;
  g.setLineDash([]);
  g.strokeRect(x, my - sh / 2, sw, sh);
  if (k === "road") return;
  const st = STYLE[k];
  g.strokeStyle = st.color;
  g.lineWidth = k === "bline" || k === "plan" ? 2.4 : 3.2;
  g.setLineDash(st.dash ? st.dash.map((d) => d * 1.4) : []);
  g.beginPath();
  g.moveTo(x + 2, my);
  g.lineTo(x + sw - 2, my);
  g.stroke();
  g.setLineDash([]);
}

/** PNG: 가운데 박스(방위·지적도·텍스트·범례)만. 화면 단위 u × S */
export function renderBox(map: HTMLCanvasElement, o: { memo: string; legend: LegendKey[] }) {
  const S2 = 2;
  const u = (n: number) => n * S2;
  const cv = document.createElement("canvas");
  cv.width = Math.round(u(BOX.w));
  cv.height = Math.round(u(BOX.h));
  const g = cv.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, cv.width, cv.height);
  const bx = 0, by = 0, bw = cv.width, bh = cv.height;
  const sum = ROWS.reduce((a, b) => a + b, 0);
  const ys = [by];
  for (const r of ROWS) ys.push(ys[ys.length - 1] + (r / sum) * bh);

  // 1행: 방위 (좌측)
  {
    const rh = ys[1] - ys[0];
    const hh = rh * 0.62, cx = bx + u(24) + hh * 0.3, top = ys[0] + (rh - hh) / 2;
    const k = hh / 64;
    g.fillStyle = "#3e3a39";
    g.font = `700 ${15 * k}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillText("N", cx, top + 15 * k);
    g.lineJoin = "round";
    g.lineWidth = 1.6 * k;
    g.strokeStyle = "#3e3a39";
    g.beginPath();
    g.moveTo(cx, top + 21 * k);
    g.lineTo(cx + 11 * k, top + 58 * k);
    g.lineTo(cx, top + 50 * k);
    g.lineTo(cx - 11 * k, top + 58 * k);
    g.closePath();
    g.fillStyle = "#fff";
    g.fill();
    g.stroke();
    g.fillStyle = "#3e3a39";
    g.beginPath();
    g.moveTo(cx, top + 21 * k);
    g.lineTo(cx, top + 50 * k);
    g.lineTo(cx - 11 * k, top + 58 * k);
    g.closePath();
    g.fill();
  }

  // 2행: 지적도 (여백 5 안에 비율 유지)
  {
    const p = u(5);
    const iw = bw - p * 2, ih = ys[2] - ys[1] - p * 2;
    const sc = Math.min(iw / W, ih / H);
    g.drawImage(map, bx + (bw - W * sc) / 2, ys[1] + p + (ih - H * sc) / 2, W * sc, H * sc);
  }

  // 3행: 텍스트 (좌측 상단)
  {
    // 행 여백 25·65 + 글상자 안쪽 14·8 (화면과 같음)
    const x = bx + u(65) + u(8), y = ys[2] + u(25) + u(14), w = bw - u(130) - u(16), h = ys[3] - ys[2] - u(50) - u(28);
    g.fillStyle = "#222";
    g.font = `400 ${u(TEXT_PX)}px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "top";
    const lh = u(TEXT_PX) * 1.6;
    const lines = o.memo ? wrap(g, o.memo, w) : [];
    lines.slice(0, Math.floor(h / lh)).forEach((l, i) => g.fillText(l, x, y + i * lh));
  }

  // 4행: 범례 (외곽선 진한 회색 1)
  {
    const p = u(5);
    const x = bx + p, y = ys[3] + p, w = bw - p * 2, h = ys[4] - ys[3] - p * 2;
    const headW = w * 0.13;
    g.fillStyle = "#f2f2f2";
    g.fillRect(x, y, headW, h);
    g.strokeStyle = "#d1d5db";
    g.lineWidth = u(1);
    g.beginPath();
    g.moveTo(x + headW, y);
    g.lineTo(x + headW, y + h);
    g.stroke();
    g.strokeStyle = LIGHT;
    g.lineWidth = u(1);
    g.strokeRect(x + u(0.5), y + u(0.5), w - u(1), h - u(1));
    g.fillStyle = "#555";
    g.font = `400 ${u(13)}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("범례", x + headW / 2, y + h / 2);
    const cols = o.legend.length > 4 ? 3 : Math.max(1, o.legend.length);
    const rows = Math.ceil(o.legend.length / cols);
    const cw = (w - headW) / cols;
    const sw = u(48), sh = u(15);
    o.legend.forEach((k, i) => {
      const col = i % cols, rw = Math.floor(i / cols);
      g.font = `400 ${u(12)}px ${FONT}`;
      const tw = sw + u(8) + g.measureText(KIND_LABEL[k]).width;
      const sx = x + headW + col * cw + (cw - tw) / 2;
      // 화면과 같이 두 줄이면 줄 간격 10 (견본 높이 15 + 10)
      const my = y + h / 2 + (rw - (rows - 1) / 2) * (sh + u(10));
      swatch(g, k, sx, my, sw, sh);
      g.fillStyle = "#111";
      g.textAlign = "left";
      g.fillText(KIND_LABEL[k], sx + sw + u(8), my + 1);
    });
  }

  // 박스 테두리와 지적도 행 위아래 구분선 (1)
  g.strokeStyle = GRAY;
  g.lineWidth = u(1);
  g.strokeRect(u(0.5), u(0.5), bw - u(1), bh - u(1));
  g.strokeStyle = LIGHT;
  for (const y of [ys[1], ys[2]]) {
    g.beginPath();
    g.moveTo(bx, y);
    g.lineTo(bx + bw, y);
    g.stroke();
  }
  return cv;
}
