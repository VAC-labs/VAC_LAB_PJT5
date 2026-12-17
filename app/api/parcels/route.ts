import { NextResponse } from "next/server";
import { geocode } from "@/lib/server/kakao";
import { parcelAt, parcelsIn } from "@/lib/server/vworld";
import { mockParcels } from "@/lib/server/mock";
import { extent, fitView } from "@/lib/geo";
import type { ParcelResponse } from "@/lib/types";

export const runtime = "nodejs";

/** 주소 → 좌표 → 본건 필지 → 화면 범위의 주변 필지 */
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams.get("address")?.trim() || "";
  if (!query) return NextResponse.json({ error: "주소를 입력해주세요." }, { status: 400 });

  if (process.env.MOCK === "1" || !process.env.KAKAO_REST_KEY || !process.env.VWORLD_KEY) {
    return NextResponse.json(mockParcels(query));
  }

  try {
    const geo = await geocode(query);
    const target = await parcelAt(geo.x, geo.y);
    if (!target) return NextResponse.json({ error: "주소 좌표에 해당하는 필지가 없습니다." }, { status: 404 });
    const view = fitView(target.rings);
    const [minX, minY, maxX, maxY] = extent(view, 40);
    const parcels = await parcelsIn(minX, minY, maxX, maxY);
    if (!parcels.some((p) => p.pnu === target.pnu)) parcels.push(target);
    const body: ParcelResponse = {
      address: geo.address,
      roadAddress: geo.roadAddress,
      lon: geo.x,
      lat: geo.y,
      target,
      parcels,
    };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "조회 실패" }, { status: 502 });
  }
}
