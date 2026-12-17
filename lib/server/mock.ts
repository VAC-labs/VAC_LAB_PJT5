import type { ParcelResponse } from "@/lib/types";

/** API 키가 없을 때 화면 확인용 예시 필지 (실제 지적자료 아님) */
export function mockParcels(query: string): ParcelResponse {
  const lon0 = 126.9868, lat0 = 37.4818;
  const dLon = 0.00028, dLat = 0.00022; // 약 25m × 24m
  const parcels: ParcelResponse["parcels"] = [];
  let n = 900;
  for (let i = -6; i <= 6; i++) {
    for (let j = -5; j <= 5; j++) {
      const road = j === 0 || i === 3;
      const x0 = lon0 + i * dLon, y0 = lat0 + j * dLat;
      const w = road ? dLon : dLon * 0.97, h = road ? dLat : dLat * 0.97;
      parcels.push({
        pnu: `DEMO${i}_${j}`,
        jibun: road ? `${n++}-${Math.abs(i)}도` : `${n++}대`,
        rings: [[[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h], [x0, y0]]],
      });
    }
  }
  // 주소의 지번(예: 972)과 같은 예시 필지, 없으면 가운데 필지
  const no = query.match(/(\d+)(?:-\d+)?\s*$/)?.[1];
  const target = parcels.find((p) => no && p.jibun.startsWith(no) && /대$/.test(p.jibun)) ?? parcels.find((p) => p.pnu === "DEMO0_1")!;
  return {
    address: query || "예시 주소",
    roadAddress: "",
    short: `방배동 ${target.jibun.replace(/\D+$/, "")}`,
    lon: lon0 + dLon / 2,
    lat: lat0 + dLat * 1.5,
    target,
    parcels,
    demo: true,
  };
}
