import { NextResponse } from "next/server";
import { geocode } from "@/lib/server/kakao";
import { parcelAt, parcelsIn } from "@/lib/server/vworld";
import { mockParcels } from "@/lib/server/mock";
import { FETCH_PAD, extent, fitView } from "@/lib/geo";
import type { ParcelResponse } from "@/lib/types";

export const runtime = "nodejs";

const demo = () => process.env.MOCK === "1" || !process.env.KAKAO_REST_KEY || !process.env.VWORLD_KEY;

/**
 * ?address=  주소 → 좌표 → 본건 필지 + 그 필지를 맞춘 화면 범위의 주변 필지
 * ?bbox=minLon,minLat,maxLon,maxLat  범위 안의 필지만 (본건을 여러 개 추가해 화면 범위가 바뀔 때)
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const bbox = sp.get("bbox")?.split(",").map(Number);
  if (bbox) {
    if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) return NextResponse.json({ error: "범위가 올바르지 않습니다." }, { status: 400 });
    if (demo()) return NextResponse.json({ parcels: mockParcels("").parcels });
    try {
      return NextResponse.json({ parcels: await parcelsIn(bbox[0], bbox[1], bbox[2], bbox[3]) });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "조회 실패" }, { status: 502 });
    }
  }

  const query = sp.get("address")?.trim() || "";
  if (!query) return NextResponse.json({ error: "주소를 입력해주세요." }, { status: 400 });
  if (demo()) return NextResponse.json(mockParcels(query));

  try {
    const geo = await geocode(query);
    const target = await parcelAt(geo.x, geo.y);
    if (!target) return NextResponse.json({ error: "주소 좌표에 해당하는 필지가 없습니다." }, { status: 404 });
    const view = fitView(target.rings);
    // 지적도만 보기에서 화면을 꽉 채우도록 도면 범위보다 넓게
    const [minX, minY, maxX, maxY] = extent(view, FETCH_PAD);
    const parcels = await parcelsIn(minX, minY, maxX, maxY);
    if (!parcels.some((p) => p.pnu === target.pnu)) parcels.push(target);
    const body: ParcelResponse = {
      address: geo.address,
      roadAddress: geo.roadAddress,
      short: geo.short,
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
