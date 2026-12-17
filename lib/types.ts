/** /api/parcels 응답 */
export interface ParcelResponse {
  address: string;
  roadAddress: string;
  short: string;
  lon: number;
  lat: number;
  target: { pnu: string; jibun: string; rings: [number, number][][] };
  parcels: { pnu: string; jibun: string; rings: [number, number][][] }[];
  demo?: boolean;
}

export type Kind = "parcel" | "road" | "building" | "extra" | "bline" | "plan" | "text";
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
  /** 본건: 경위도 경계 (여러 필지 추가 시 축척 재계산용), 표시 주소 */
  geo?: [number, number][][];
  label?: string;
  /** 본건: 전체 지번 주소 (소재지 칸 자동 입력용) */
  full?: string;
  /** 건물·제시외: 그릴 때 고른 옵션 (목록 표시용) */
  form?: "rect" | "poly";
  angle?: number;
  /** 사각형: 처음 클릭한 대각선 두 점 (각도 수정 시 다시 계산) */
  src?: Pt[];
}
