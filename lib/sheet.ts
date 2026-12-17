import { H, W } from "./geo";

/** A4 세로 150dpi */
export const SHEET_W = 1240;
export const SHEET_H = 1754;
/** 방위 15 / 지적도 50 / 텍스트 20 / 범례 10 (합계 기준 비율) */
const ROWS = [15, 50, 20, 10];
/** 화면의 행 안쪽 여백 5px 을 이 크기로 환산 */
const PAD = 8;
const LINE = "#d1d5db";
const INK = "#3e3a39";
const FONT = "Pretendard, sans-serif";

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

/** 화면의 A4 시트와 같은 구성으로 PNG 생성 */
export function renderSheet(map: HTMLCanvasElement, memo: string, hasExtra: boolean) {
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
  const cx = 70, top = (ys[0] + ys[1]) / 2 - 62;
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

  // 3행: 텍스트 박스
  {
    const x = PAD, y = ys[2] + PAD, w = SHEET_W - PAD * 2, h = ys[3] - ys[2] - PAD * 2;
    g.strokeStyle = LINE;
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
    g.fillStyle = INK;
    g.font = `400 24px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "top";
    const lines = wrap(g, memo, w - 40);
    const max = Math.floor((h - 32) / 38);
    lines.slice(0, max).forEach((l, i) => g.fillText(l, x + 20, y + 18 + i * 38));
  }

  // 4행: 범례
  {
    const x = PAD, y = ys[3] + PAD, w = SHEET_W - PAD * 2, h = ys[4] - ys[3] - PAD * 2;
    const headW = w * 0.13;
    g.fillStyle = "#f2f2f2";
    g.fillRect(x, y, headW, h);
    g.strokeStyle = LINE;
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
    g.beginPath();
    g.moveTo(x + headW, y);
    g.lineTo(x + headW, y + h);
    g.stroke();
    const my = y + h / 2;
    g.fillStyle = "#666";
    g.font = `500 26px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("범례", x + headW / 2, my);
    const sw = 110, sh = 34;
    const frame = (sx: number) => {
      g.strokeStyle = "#cfcfcf";
      g.lineWidth = 2;
      g.setLineDash([]);
      g.strokeRect(sx, my - sh / 2, sw, sh);
    };
    const line = (sx: number, c: string, dash = false) => {
      frame(sx);
      g.strokeStyle = c;
      g.lineWidth = 4;
      g.setLineDash(dash ? [12, 8] : []);
      g.beginPath();
      g.moveTo(sx + 2, my);
      g.lineTo(sx + sw - 2, my);
      g.stroke();
      g.setLineDash([]);
    };
    const box = (sx: number) => {
      g.fillStyle = "#ffff00";
      g.fillRect(sx, my - sh / 2, sw, sh);
      frame(sx);
    };
    const items: [string, (sx: number) => void][] = [
      ["토지", (sx) => line(sx, "#ed2224")],
      ["건물", (sx) => line(sx, "#1362fb")],
      ...(hasExtra ? ([["제시외", (sx: number) => line(sx, "#1362fb", true)]] as [string, (sx: number) => void][]) : []),
      ["도로", box],
    ];
    const step = (w - headW - 40) / items.length;
    items.forEach(([t, draw], i) => {
      const sx = x + headW + 40 + i * step;
      draw(sx);
      g.fillStyle = "#111";
      g.font = `500 26px ${FONT}`;
      g.textAlign = "left";
      g.fillText(t, sx + sw + 14, my + 1);
    });
  }

  // 행 구분선과 바깥 테두리
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  for (const y of ys.slice(1, -1)) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(SHEET_W, y);
    g.stroke();
  }
  g.strokeRect(1, 1, SHEET_W - 2, SHEET_H - 2);
  return cv;
}
