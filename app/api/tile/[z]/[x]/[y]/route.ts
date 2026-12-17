import { satelliteTile } from "@/lib/server/vworld";

export const runtime = "nodejs";

/** 브이월드 위성영상 타일 프록시 — 같은 출처로 받아야 캔버스에서 색상 추출·저장 가능 */
export async function GET(_req: Request, ctx: { params: Promise<{ z: string; x: string; y: string }> }) {
  const p = await ctx.params;
  const z = Number(p.z), x = Number(p.x), y = Number(String(p.y).replace(/\.\w+$/, ""));
  const n = 2 ** z;
  if (![z, x, y].every(Number.isInteger) || z < 6 || z > 19 || x < 0 || y < 0 || x >= n || y >= n) {
    return new Response("bad tile", { status: 400 });
  }
  if (!process.env.VWORLD_KEY) return new Response("no key", { status: 404 });
  try {
    const { body, type } = await satelliteTile(z, x, y);
    return new Response(body, {
      headers: { "content-type": type, "cache-control": "public, max-age=604800, s-maxage=2592000, immutable" },
    });
  } catch (e) {
    return new Response(e instanceof Error ? e.message : "tile error", { status: 502 });
  }
}
