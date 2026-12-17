import { H, W } from "./geo";
import { KIND_LABEL, STYLE, serial } from "./sketch";
import type { Item } from "./types";

export type LegendKey = "parcel" | "building" | "extra" | "road" | "bline" | "plan";

/**
 * A4 양식 PNG — 화면(.page)과 같은 배치. 화면 CSS 는 페이지 폭 794 단위(u)로 배치하므로
 * 여기서도 같은 숫자를 쓰고 S 배로 키움 (A4 150dpi = 1240 × 1754)
 */
export const SHEET_W = 1240;
export const SHEET_H = 1754;
const S = SHEET_W / 794;
const FONT = "Pretendard, sans-serif";
const GRAY = "#808080";
const NAVY = "#0b4a7a";
const DARK = "#4b5563";

/** 가운데 박스와 그 안의 행 (단위 u) */
const BOX = { x: 77, y: 258, w: 638, h: 720 };
const ROWS = [10, 50, 25, 10];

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

export function renderSheet(map: HTMLCanvasElement, o: { memo: string; legend: LegendKey[]; docNo: string; loc: string }) {
  const cv = document.createElement("canvas");
  cv.width = SHEET_W;
  cv.height = SHEET_H;
  const g = cv.getContext("2d")!;
  const u = (n: number) => n * S;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, SHEET_W, SHEET_H);

  // 문서번호 (좌측 상단)
  if (o.docNo.trim()) {
    g.fillStyle = "#333";
    g.font = `400 ${u(10)}px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.fillText(o.docNo, u(39), u(42));
  }

  // 제목 (고정)
  g.fillStyle = "#111";
  g.font = `800 ${u(34)}px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("지적 및 건물개황도", SHEET_W / 2, u(98 + 34 * 0.65));

  // 위 띠: 왼쪽 남색 + 회색
  g.fillStyle = GRAY;
  g.fillRect(u(39), u(154), u(714), u(5));
  g.fillStyle = NAVY;
  g.fillRect(u(39), u(154), u(130), u(5));

  // 소재지
  {
    const x = u(77), y = u(195), w = u(638), h = u(39), kw = u(112);
    g.strokeStyle = GRAY;
    g.lineWidth = 1.5;
    g.strokeRect(x, y, w, h);
    g.beginPath();
    g.moveTo(x + kw, y);
    g.lineTo(x + kw, y + h);
    g.stroke();
    g.fillStyle = "#111";
    g.textBaseline = "middle";
    g.textAlign = "center";
    g.font = `700 ${u(13)}px ${FONT}`;
    g.fillText("소   재   지", x + kw / 2, y + h / 2);
    g.font = `400 ${u(13)}px ${FONT}`;
    g.fillText(o.loc, x + kw + (w - kw) / 2, y + h / 2, w - kw - u(20));
  }

  // 가운데 박스
  const bx = u(BOX.x), by = u(BOX.y), bw = u(BOX.w), bh = u(BOX.h);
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

  // 3행: 텍스트 (테두리 없음, 좌측 상단)
  {
    const x = bx + u(40) + u(18), y = ys[2] + u(10) + u(14), w = bw - u(80) - u(36), h = ys[3] - ys[2] - u(20) - u(28);
    g.fillStyle = "#222";
    g.font = `400 ${u(13)}px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "top";
    const lh = u(13) * 1.6;
    const lines = o.memo ? wrap(g, o.memo, w) : [];
    lines.slice(0, Math.floor(h / lh)).forEach((l, i) => g.fillText(l, x, y + i * lh));
  }

  // 4행: 범례 (외곽선 진한 회색 2)
  {
    const p = u(5);
    const x = bx + p, y = ys[3] + p, w = bw - p * 2, h = ys[4] - ys[3] - p * 2;
    const headW = w * 0.13;
    g.fillStyle = "#f2f2f2";
    g.fillRect(x, y, headW, h);
    g.strokeStyle = "#d1d5db";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x + headW, y);
    g.lineTo(x + headW, y + h);
    g.stroke();
    g.strokeStyle = DARK;
    g.lineWidth = u(2);
    g.strokeRect(x + u(1), y + u(1), w - u(2), h - u(2));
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
      const my = y + (h * (rw + 0.5)) / rows;
      swatch(g, k, sx, my, sw, sh);
      g.fillStyle = "#111";
      g.textAlign = "left";
      g.fillText(KIND_LABEL[k], sx + sw + u(8), my + 1);
    });
  }

  // 박스 테두리와 지적도 행 위아래 구분선
  g.strokeStyle = GRAY;
  g.lineWidth = 1.5;
  g.strokeRect(bx, by, bw, bh);
  g.strokeStyle = DARK;
  g.lineWidth = 3;
  for (const y of [ys[1], ys[2]]) {
    g.beginPath();
    g.moveTo(bx, y);
    g.lineTo(bx + bw, y);
    g.stroke();
  }

  // 아래 띠
  g.fillStyle = GRAY;
  g.fillRect(u(39), u(1042), u(718), u(5));
  return cv;
}
