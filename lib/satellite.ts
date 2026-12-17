import { H, W, tileZoom, type View } from "./geo";
import { loadImage } from "./sketch";

/** 지적 경계와 같은 범위·축척의 위성사진을 브이월드 타일로 합성 */
export async function buildSatellite(v: View): Promise<{ image: HTMLImageElement; missing: number; total: number }> {
  const z = tileZoom(v);
  const n = 2 ** z;
  const tilePx = v.ppu / n; // 화면에서 타일 한 장의 크기(px)
  const x0 = Math.floor((v.cx - W / 2 / v.ppu) * n), x1 = Math.floor((v.cx + W / 2 / v.ppu) * n);
  const y0 = Math.floor((v.cy - H / 2 / v.ppu) * n), y1 = Math.floor((v.cy + H / 2 / v.ppu) * n);
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  g.fillStyle = "#3b3f45";
  g.fillRect(0, 0, W, H);
  g.imageSmoothingQuality = "high";
  const jobs: Promise<boolean>[] = [];
  for (let tx = x0; tx <= x1; tx++) {
    for (let ty = y0; ty <= y1; ty++) {
      jobs.push(
        loadImage(`/api/tile/${z}/${tx}/${ty}`)
          .then((im) => {
            const px = W / 2 + (tx / n - v.cx) * v.ppu;
            const py = H / 2 + (ty / n - v.cy) * v.ppu;
            // 이음새가 보이지 않도록 0.5px 겹침
            g.drawImage(im, px - 0.25, py - 0.25, tilePx + 0.5, tilePx + 0.5);
            return true;
          })
          .catch(() => false)
      );
    }
  }
  const ok = await Promise.all(jobs);
  const missing = ok.filter((x) => !x).length;
  if (missing === ok.length) throw new Error("위성영상 타일을 받지 못했습니다 · 브이월드 인증키·서비스 URL 확인 필요");
  return { image: await loadImage(cv.toDataURL("image/jpeg", 0.92)), missing, total: ok.length };
}
