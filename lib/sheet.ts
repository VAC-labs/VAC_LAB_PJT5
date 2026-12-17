import { H, W } from "./geo";
import { KIND_LABEL, STYLE, serial } from "./sketch";
import type { Item } from "./types";

export type LegendKey = "parcel" | "building" | "extra" | "road" | "bline" | "plan";

/** A4 세로 150dpi */
export const SHEET_W = 1240;
export const SHEET_H = 1754;
/** 방위 10 / 지적도 50 / 텍스트 25 / 범례 10 (합계 기준 비율) */
const ROWS = [10, 50, 25, 10];
/** 화면 px → 내보내기 px (화면 시트 폭 약 794px 기준) */
const S = SHEET_W / 794;
const PAD = 5 * S;
const TEXT_PAD_Y = 10 * S;
const TEXT_PAD_X = 50 * S;
const LINE = "#d1d5db";
/** 진한 회색 (범례 외곽선, 지적도 행 위아래 구분선) */
const DARK = "#4b5563";
const INK = "#3e3a39";
const FONT = "Pretendard, sans-serif";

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

/** 범례 견본 그리기 */
function swatch(g: CanvasRenderingContext2D, k: LegendKey, x: number, my: number, sw: number, sh: number) {
  if (k === "road") {
    g.fillStyle = "#ffff00";
    g.fillRect(x, my - sh / 2, sw, sh);
  }
  g.strokeStyle = "#cfcfcf";
  g.lineWidth = 2;
  g.setLineDash([]);
  g.strokeRect(x, my - sh / 2, sw, sh);
  if (k === "road") return;
  const st = STYLE[k];
  g.strokeStyle = st.color;
  g.lineWidth = k === "bline" || k === "plan" ? 2.5 : 4;
  g.setLineDash(st.dash ? st.dash.map((d) => d * 1.6) : []);
  g.beginPath();
  g.moveTo(x + 3, my);
  g.lineTo(x + sw - 3, my);
  g.stroke();
  g.setLineDash([]);
}

/** 화면의 A4 시트와 같은 구성으로 PNG 생성 (map 은 도면 범위만 그린 캔버스) */
export function renderSheet(map: HTMLCanvasElement, summary: string[], memo: string, legend: LegendKey[]) {
  const cv = document.createElement("canvas");
  cv.width = SHEET_W;
  cv.height = SHEET_H;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, SHEET_W, SHEET_H);
  const sum = ROWS.reduce((a, b) => a + b, 0);
  const ys = [0];
  for (const r of ROWS) ys.push(ys[ys.length - 1] + (r / sum) * SHEET_H);

  // 1행: 방위 (좌측)
  const cx = 70, top = (ys[0] + ys[1]) / 2 - 58;
  g.fillStyle = INK;
  g.font = `700 30px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.fillText("N", cx, top + 28);
  g.lineJoin = "round";
  g.lineWidth = 3;
  g.strokeStyle = INK;
  g.beginPath();
  g.moveTo(cx, top + 42);
  g.lineTo(cx + 22, top + 116);
  g.lineTo(cx, top + 100);
  g.lineTo(cx - 22, top + 116);
  g.closePath();
  g.fillStyle = "#fff";
  g.fill();
  g.stroke();
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(cx, top + 42);
  g.lineTo(cx, top + 100);
  g.lineTo(cx - 22, top + 116);
  g.closePath();
  g.fill();

  // 2행: 지적도 (여백 안에 비율 유지)
  {
    const bw = SHEET_W - PAD * 2, bh = ys[2] - ys[1] - PAD * 2;
    const sc = Math.min(bw / W, bh / H);
    g.drawImage(map, (SHEET_W - W * sc) / 2, ys[1] + PAD + (bh - H * sc) / 2, W * sc, H * sc);
  }

  // 3행: 텍스트 박스 (상하 10px · 좌우 50px 여백, 좌측 상단 정렬)
  {
    const x = TEXT_PAD_X, y = ys[2] + TEXT_PAD_Y, w = SHEET_W - TEXT_PAD_X * 2, h = ys[3] - ys[2] - TEXT_PAD_Y * 2;
    g.fillStyle = INK;
    g.font = `400 22px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "top";
    const lh = 34;
    // 텍스트박스 안쪽 여백: 상하 18px · 좌우 22px (화면 기준), 테두리 없음
    const px = 22 * S, py = 18 * S;
    const lines = [...summary.flatMap((l) => wrap(g, l, w - px * 2)), ...(memo ? wrap(g, memo, w - px * 2) : [])];
    const max = Math.floor((h - py * 2) / lh);
    lines.slice(0, max).forEach((l, i) => g.fillText(l, x + px, y + py + i * lh));
  }

  // 4행: 범례
  {
    const x = PAD, y = ys[3] + PAD, w = SHEET_W - PAD * 2, h = ys[4] - ys[3] - PAD * 2;
    const headW = w * 0.13;
    g.fillStyle = "#f2f2f2";
    g.fillRect(x, y, headW, h);
    // 범례 외곽선: 진한 회색 2px (화면 기준)
    g.strokeStyle = DARK;
    g.lineWidth = 2 * S;
    g.strokeRect(x + S, y + S, w - 2 * S, h - 2 * S);
    g.strokeStyle = LINE;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + headW, y);
    g.lineTo(x + headW, y + h);
    g.stroke();
    g.fillStyle = "#666";
    g.font = `500 24px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("범례", x + headW / 2, y + h / 2);
    // 4개 이하는 한 줄, 그 이상은 3개씩 두 줄
    const cols = legend.length > 4 ? 3 : Math.max(1, legend.length);
    const rows = Math.ceil(legend.length / cols);
    const cw = (w - headW - 40) / cols;
    const sw = 96, sh = 28;
    legend.forEach((k, i) => {
      const col = i % cols, rw = Math.floor(i / cols);
      const sx = x + headW + 30 + col * cw;
      const my = y + (h * (rw + 0.5)) / rows;
      swatch(g, k, sx, my, sw, sh);
      g.fillStyle = "#111";
      g.font = `500 22px ${FONT}`;
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(KIND_LABEL[k], sx + sw + 12, my + 1);
    });
  }

  // 지적도 행 위아래 구분선: 진한 회색 2px
  g.strokeStyle = DARK;
  g.lineWidth = 2 * S;
  for (const y of [ys[1], ys[2]]) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(SHEET_W, y);
    g.stroke();
  }

  // 바깥 테두리
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  g.strokeRect(1, 1, SHEET_W - 2, SHEET_H - 2);
  return cv;
}
