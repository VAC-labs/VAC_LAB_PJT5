import { NextResponse } from "next/server";
import { ApiError, extractBuildings, hasKey } from "@/lib/server/claude";
import type { AiBuildings } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 120;

/** 위성사진 → Claude 비전으로 건물 외곽선 추출 */
export async function POST(req: Request) {
  let body: { image?: string; address?: string; parcel?: [number, number][] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }
  const image = (body.image || "").replace(/^data:image\/jpeg;base64,/, "");
  if (!image || image.length > 4_000_000) return NextResponse.json({ error: "위성사진 이미지가 없습니다." }, { status: 400 });

  if (!hasKey()) {
    // 키가 없으면 본건 경계 안쪽에 예시 사각형 하나
    const pts = body.parcel ?? [];
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const mx = (x1 - x0) * 0.22, my = (y1 - y0) * 0.22;
    const demo: AiBuildings = {
      buildings: pts.length
        ? [{ label: "건물(가)", points: [[x0 + mx, y0 + my], [x1 - mx, y0 + my], [x1 - mx, y1 - my], [x0 + mx, y1 - my]] }]
        : [],
      note: "ANTHROPIC_API_KEY가 없어 예시 도형을 표시했습니다.",
      demo: true,
    };
    return NextResponse.json(demo);
  }

  try {
    return NextResponse.json(await extractBuildings(image, body.address || ""));
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 500;
    return NextResponse.json({ error: e instanceof Error ? e.message : "추출 실패" }, { status });
  }
}
