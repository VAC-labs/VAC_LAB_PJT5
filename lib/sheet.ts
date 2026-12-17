import { H, W } from "./geo";

/** A4 세로 150dpi */
export const SHEET_W = 1240;
export const SHEET_H = 1754;
const ROWS = [0.15, 0.4, 0.3, 0.15];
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

/**
 * 화면의 A4 시트와 같은 구성으로 PNG 생성
 * 15% 방위 / 40% 지적도 / 30% 텍스트 / 15% 범례
 */
export function renderSheet(map: HTMLCanvasElement, memo: string, hasExtra: boolean) {
  const cv = document.createElement("canvas");
  cv.width = SHEET_W;
  cv.height = SHEET_H;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, SHEET_W, SHEET_H);
  const ys = [0];
  for (const r of ROWS) ys.push(ys[ys.length - 1] + r * SHEET_H);

  // 1행: 방위 (좌측)
  const cx = 70, top = ys[0] + (ys[1] - ys[0]) / 2 - 62;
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

  // 2행: 지적도 (행 비율 = 캔버스 비율)
  const mh = ys[2] - ys[1];
  const mw = (mh * W) / H;
  g.drawImage(map, (SHEET_W - mw) / 2, ys[1], mw, mh);

  // 3행: 텍스트
  g.fillStyle = INK;
  g.font = `400 26px ${FONT}`;
  g.textAlign = "left";
  g.textBaseline = "top";
  const lines = wrap(g, memo, SHEET_W - 96);
  const maxLines = Math.floor((ys[3] - ys[2] - 72) / 40);
  lines.slice(0, maxLines).forEach((l, i) => g.fillText(l, 48, ys[2] + 36 + i * 40));

  // 4행: 범례
  const lh = ys[4] - ys[3];
  const headW = 150;
  g.fillStyle = "#f2f2f2";
  g.fillRect(0, ys[3], headW, lh);
  g.fillStyle = "#666";
  g.font = `500 30px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const my = ys[3] + lh / 2;
  g.fillText("범례", headW / 2, my);
  const items: [string, (x: number) => void][] = [
    ["본건", (x) => line(x, "#ed2224")],
    ["건물", (x) => line(x, "#1362fb")],
    ...(hasExtra ? ([["제시외", (x: number) => line(x, "#1362fb", true)]] as [string, (x: number) => void][]) : []),
    ["도로", (x) => box(x)],
  ];
  function frame(x: number) {
    g.strokeStyle = "#cfcfcf";
    g.lineWidth = 2;
    g.setLineDash([]);
    g.strokeRect(x, my - 20, 130, 40);
  }
  function line(x: number, c: string, dash = false) {
    g.fillStyle = "#fff";
    g.fillRect(x, my - 20, 130, 40);
    frame(x);
    g.strokeStyle = c;
    g.lineWidth = 4;
    g.setLineDash(dash ? [12, 8] : []);
    g.beginPath();
    g.moveTo(x + 2, my);
    g.lineTo(x + 128, my);
    g.stroke();
    g.setLineDash([]);
  }
  function box(x: number) {
    g.fillStyle = "#ffff00";
    g.fillRect(x, my - 20, 130, 40);
    frame(x);
  }
  const step = (SHEET_W - headW - 60) / items.length;
  items.forEach(([t, draw], i) => {
    const x = headW + 50 + i * step;
    draw(x);
    g.fillStyle = "#111";
    g.font = `500 30px ${FONT}`;
    g.textAlign = "left";
    g.fillText(t, x + 148, my + 1);
  });

  // 행 구분선과 테두리
  g.strokeStyle = LINE;
  g.lineWidth = 2;
  g.setLineDash([]);
  for (const y of ys.slice(1, -1)) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(SHEET_W, y);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(headW, ys[3]);
  g.lineTo(headW, ys[4]);
  g.stroke();
  g.strokeRect(1, 1, SHEET_W - 2, SHEET_H - 2);
  return cv;
}
