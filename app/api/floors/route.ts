import { NextResponse } from "next/server";
import { floors, mockFloors } from "@/lib/server/building";

export const runtime = "nodejs";

/** ?pnu= → 건축물대장 층별개요 */
export async function GET(req: Request) {
  const pnu = new URL(req.url).searchParams.get("pnu")?.trim() || "";
  if (!pnu) return NextResponse.json({ error: "필지 고유번호가 없습니다." }, { status: 400 });
  if (pnu.startsWith("DEMO") || process.env.MOCK === "1" || !process.env.DATA_GO_KR_KEY) {
    return NextResponse.json({ floors: mockFloors(), demo: true });
  }
  try {
    return NextResponse.json({ floors: await floors(pnu) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "조회 실패" }, { status: 502 });
  }
}
