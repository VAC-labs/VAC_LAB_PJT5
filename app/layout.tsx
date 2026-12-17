import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "지적 및 건물개황도 | 밸류맵감정평가법인",
  description: "주소로 지적 경계를 불러와 본건·도로·건물을 표시하고 지적 및 건물개황도를 작성",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <head>
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
