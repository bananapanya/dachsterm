# G.9 체스·장기·오델로 검증

2026-12-01 Windows에서 `23c5086` 위 G.9 작업 트리로 실행했다. 게임 규칙·컴퓨터 착수·화면은 `src/features/games/boards/`에 있고, `catalog.ts`와 `GamePane.tsx`가 도구 메뉴와 작업 탭에 연결한다.

| 명령 또는 환경 | 결과 |
|---|---|
| `npm run typecheck`, 변경한 TS·TSX 파일 ESLint, 변경한 프런트엔드와 UI 테스트 Prettier 검사 | 종료 0 |
| `npx vitest run src/features/games/boards src/themes/tokens.test.mjs` | 18/18. 체스 첫 3반수의 8,902개 진행, 캐슬링·앙파상·승격·종국·반복, 장기 차림·멱·포·궁성·빅장·한 수 쉼, 오델로 8방향 뒤집기·패스·조기 종료와 테마 토큰 검사 |
| `npx playwright test tests/ui/board-games.spec.ts tests/ui/games.spec.ts --workers=2` | Chromium 10/10. 메뉴 열기, 360·1280px에서 2인 착수·차례·키보드·탭 복귀·재시작·돌 크기, 세 컴퓨터 상대의 응수, 기존 게임 회귀 |
| `npm run tauri -- build --debug --no-bundle` | 프런트엔드를 내장한 Windows 실행 파일 빌드 성공 |
| 내장 앱에서 `scripts/lib/native-app.mjs`와 `scripts/native-workspace.mjs`로 격리된 데이터 폴더를 사용한 WebView2 검사 | Edge 158.0.4370.45. 도구 메뉴에서 3종을 열고 체스 e2–e4, 장기 왼쪽 졸 전진, 오델로 d3 뒤 컴퓨터 응수 확인. 오델로는 흑·백 각 3돌. 화면 캡처로 장기 궁성·말과 오델로 흑백 돌 크기 확인 |

### 기존 미니게임 개선을 포함한 최종 검사

`e783e3c`의 기존 게임 개선 위에 G.9를 합친 트리에서 다시 실행했다.

- `npx vitest run src/features/games --testTimeout=60000` 216/216. 테마 검사도 포함하면 219/220이다. 실패 1건은 `e783e3c`에 들어간 `classicGames.css`의 고정 치수 등 23곳이다. 해당 파일은 기준 커밋과 동일하다.
- `npx playwright test tests/ui/board-games.spec.ts tests/ui/games.spec.ts tests/ui/dachs-games.spec.ts --workers=2` 19/19. 타입 검사, 변경 파일 ESLint·Prettier도 통과했다.
- `npm run tauri -- build --debug --no-bundle` 성공 후 위의 WebView2 3종 착수·응수를 다시 확인했다. 실행 파일은 기본 작업 트리의 `target/verification/g9-board-games/DachsTerm.exe`에 복사했고 빌드 원본과 SHA-256이 일치했다.

남은 항목은 G.9 Mac 실기기 검증이다. MacBook에서 앱의 도구 메뉴로 세 판을 열고 WKWebView의 글꼴·돌 표시, 방향키와 Enter 착수, 탭 전환 뒤 응수를 확인한다. 전체 OS 게이트와 설치 패키지는 이번 검증 범위에서 실행하지 않았다.

### G.9 난이도 추가

2026-12-01 Windows, `2d14202` 위 난이도 변경 트리. `boards/difficulty.ts`와 `royal.ts`·`othello.ts`에서 착수를 고르고 `Board.tsx`·`BoardGames.tsx`에서 각 대국의 난이도를 유지한다.

- `npx vitest run src/features/games --testTimeout=60000` 220/220. 무작위 합법 수, 보통과 어려움의 메이트 선택·차 보호·모서리 방어 차이를 확인했다.
- `npx playwright test tests/ui/board-games.spec.ts --workers=2` 5/5. 세 게임의 보통 기본값, 어려움 응수, 대국 중 쉬움으로 변경 후 판 유지, 2인 모드 전환과 난이도 복귀를 확인했다.
- `npm run typecheck`, `npx eslint src/features/games/boards tests/ui/board-games.spec.ts`, 같은 경로의 `prettier --check`, `npm run tauri -- build --debug --no-bundle` 종료 0.
- Windows 내장 앱 WebView2 158.0.4370.45에서 세 게임 모두 보통 → 어려움 선택 뒤 첫 응수, 쉬움으로 바꾼 뒤 판 유지 확인. 기본 작업 트리의 `target/verification/g9-board-games/DachsTerm-difficulty.exe`와 빌드 원본의 SHA-256 일치. macOS 실기기와 전체 OS 게이트는 이번에 실행하지 않았다.
