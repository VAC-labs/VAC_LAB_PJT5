# 지적 및 건물개황도 (VAC_LAB_PJT5)

주소를 입력하면 브이월드 연속지적도와 **같은 범위·축척의 위성사진**을 불러와,
본건·건물·도로·텍스트를 표시하고 「지적 및 건물개황도」를 PNG로 내려받는 Next.js 웹앱입니다.
ChatGPT로 만든 `VAAS_지적및건물개황도`의 화면·기능을 옮겼고, 화면 스타일·상단 바·메뉴 드로워는
[가치형성요인 비교](https://vac-lab-pjt-1.vercel.app)와 같습니다.

## 기능

- 주소 조회 → 카카오 로컬로 좌표 → 브이월드 `LP_PA_CBND_BUBUN`에서 본건 필지 + 화면 범위의 주변 필지(지번 표시)
- 위성사진 자동 합성: 브이월드 위성영상 WMTS 타일을 `/api/tile`로 받아 지적 경계와 정확히 같은 Web Mercator 좌표로 합성
  (원본처럼 지적도·위성사진 이미지를 직접 불러올 수도 있음)
- 배경 전환: 지적도 / 위성사진 / 중첩, 방위·축척 막대
- 도로 영역 추출: 공부상 도로(지목 '도') 표시, 위성사진 색상 기반 플러드필(허용 범위 조절)
- **AI 건물 추출 (Claude)**: 위성사진에 본건 경계를 그려 Claude 비전에 보내고, 건물 지붕 외곽선을 [건물] 다각형 + "건물(가)" 라벨로 추가
- 도면 편집: 본건·도로·건물·텍스트, 다각형·사각형·선, 색·굵기·투명도, 실행 취소(Ctrl+Z), 도형 완료(Enter)
- 작업 저장/불러오기(JSON, 원본 VAAS 저장 파일 호환), 도면 PNG, 개황도(A4 비율 보고서) PNG

## 환경변수 (Vercel → Settings → Environment Variables)

| 이름 | 설명 |
|---|---|
| `KAKAO_REST_KEY` | 카카오 REST API 키 (주소 → 좌표) |
| `VWORLD_KEY` | 브이월드 인증키 (연속지적도 + 위성영상) |
| `VWORLD_DOMAIN` | 브이월드 인증키에 등록한 서비스 URL (이 사이트 도메인) |
| `ANTHROPIC_API_KEY` | Claude API 키. 비우면 AI 건물 추출이 예시 도형으로 동작 |
| `ANTHROPIC_MODEL` | 선택. 기본 `claude-sonnet-5-5` |
| `LOGIN_URL` | 선택. 공통 로그인 사이트 주소 (없으면 공통 메뉴의 "login") |
| `MOCK` | `1`이면 키 없이 예시 필지로 화면 확인 |

카카오·브이월드 키가 없으면 자동으로 예시 필지(데모 데이터)를 보여 줍니다.

## 로컬 실행

```bash
npm install
cp .env.example .env.local   # 키 입력
npm run dev
```

## 공통 메뉴

로고를 누르면 `https://vac-lab-pjt-1.vercel.app/menu.json` 메뉴가 열립니다.
이 사이트는 제목 "지적 개황도" 항목이 항상 "현재"로 표시됩니다(`lib/menu.ts` `SITE_TITLE`).
다른 사이트에서 이동하려면 VAC_LAB_PJT1 `public/menu.json`의 "지적 개황도" `href`에 배포 주소를 넣으세요.

## 접속 보호 (공통 로그인)

`middleware.ts`가 모든 페이지와 `/api/*`를 보호합니다. 쿠키가 없으면 공통 로그인 사이트(VAC_LAB_LOGIN)로 보내고,
PIN 확인 후 `/api/auth/callback`으로 입장권을 받아 `vac_sso` 쿠키에 저장합니다. 이 사이트에는 비밀값이 필요 없습니다.
