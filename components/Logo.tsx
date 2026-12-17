/* eslint-disable @next/next/no-img-element */
export default function Logo({ size = 34 }: { size?: number }) {
  return <img src="/logo.png" alt="밸류맵감정평가법인" height={size} width={Math.round(size * 0.945)} style={{ display: "block" }} />;
}
