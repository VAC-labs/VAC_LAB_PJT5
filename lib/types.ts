/** /api/parcels 응답 */
export interface ParcelResponse {
  address: string;
  roadAddress: string;
  lon: number;
  lat: number;
  target: { pnu: string; jibun: string; rings: [number, number][][] };
  parcels: { pnu: string; jibun: string; rings: [number, number][][] }[];
  demo?: boolean;
}

export type Kind = "parcel" | "road" | "building" | "extra" | "text";
export type Shape = "poly" | "rect" | "line" | "mask";
export type Pt = [number, number];

/** 도면 위의 편집 객체 (원본 VAAS 작업 파일과 같은 구조) */
export interface Item {
  kind: Kind;
  shape: Shape;
  color: string;
  width: number;
  alpha: number;
  pts: Pt[];
  text?: string;
  font?: number;
  /** 건물·제시외 내부: 비우기 / 빗금 */
  fill?: "none" | "hatch";
  /** 위성사진 색상 추출 영역 (x, y, w, h) */
  runs?: [number, number, number, number][];
  source?: string;
  preview?: boolean;
}

/** /api/ai-buildings 응답 */
export interface AiBuildings {
  buildings: { label: string; points: Pt[] }[];
  note: string;
  demo?: boolean;
}
