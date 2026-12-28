# macOS 준비 상태

Mac 빌드와 동작의 현재 상태, 남은 작업 ID, Windows와의 알려진 차이의 정본이다. 확인 절차는 [macos-checklist](macos-checklist.md)에 있다.

- **실기기 결과와 CI 결과를 구분한다.** macOS CI(`macos.yml`)는 빌드와 자동 테스트만 확인한다. 앱을 띄우지 않으므로 Keychain, IME, 파일 대화상자, 실제 SSH 접속, 권한 창은 CI 통과로 기록하지 않는다.
- Mac 실기기 결과는 대부분 에이전트의 **자동 조작**(System Events·CGEvent 입력, 창 캡처·디스크 내용·서버 기록으로 판정)이다. 사람이 직접 확인한 항목은 따로 표시한다.
- 실행 환경은 Apple Silicon Mac이다. macOS 버전은 각 검사 기록에 따르며, 별도 표기가 없는 초기 검사는 26.5에서 했다.

## 자동 게이트와 실제 SSH 엔진

| 범위 | 마지막 기록 |
|---|---|
| AP.0 API 작업대 | macOS 26.7.2 arm64 CI에서 후보 8개를 release 빌드하고 기능 검사·감사를 통과했다. GPU 속성 조회의 앱 종료(RM.2)를 고친 디버그 앱에서 10MB JSON 첫 화면 두 프레임 중앙값은 표시 창 51ms, 투명 창 79ms였다. 두 모드 모두 1초 주기 12회 갱신을 기한 안에 마쳤다. [검증 명령·원본 CI](api-workbench.md). MacBook에서 제품 화면을 확인하는 단계는 AP.14다. |
| T.8 창 모양과 Studio 테마 | `0f1c611`의 Chromium·WebKit에서 두 창의 독립 설정, 저장 복원, 터미널 배경 픽셀 검사가 통과했다. [전체 CI](https://github.com/splatoon-git/dachsterm-workspace/actions/runs/47517634354)는 브라우저 검사 905개 중 902개 통과. Chromium의 에이전트 훅 안내·세션 메뉴·Git 줄 작성자 3건이 실패해 다음 단계로 넘어가지 않았다. [동일 앱 소스의 별도 검사](https://github.com/splatoon-git/dachsterm-workspace/actions/runs/47519552903)에서 Apple Silicon용 DachsTerm.app 빌드, Vitest 2,197개, 테마·투명도 UI 31개와 Clippy가 통과했다. 후속 Rust 테스트는 Git 이름 변경 이력의 임시 경로 비교 한 건이 실패했다(동일 경로의 /private/var와 /var 표기 차이). Mac에서 실제 SSH 창의 유리 재질과 가독성 확인은 M.48에 남겨뒀다. |
| macOS CI | [실행 49239772893](https://github.com/bananapanya/dachsterm/actions/runs/49239772893) (`ac46b661`) 성공. 빌드와 자동 테스트만 실행했다. |
| T 버튼 대비 | macOS 27.2.1 arm64, `8d462f1`. `npx vitest run src/themes` 56건 통과. Playwright에서 16개 테마의 전송·삭제 버튼 기본·호버·누름 대비가 모두 4.5:1 이상. 시작·설정·연결·채팅 등 18개 화면의 활성 버튼 호버·누름 상태도 Chromium·WebKit 각각 3,552회 측정해 기준 미달 0건. `npm run tauri -- build --debug --bundles app`으로 만든 앱을 격리 데이터로 열어 Classic 시작 화면의 연결 버튼과 선택 탭을 창 캡처로 확인. 나머지 테마의 패키지 앱 조작과 Windows 실기기는 대기 |
| N.2 앱 아이콘 | macOS 27.2.1 arm64, `aeaeba22` 위 미커밋 변경. `npm run icons`와 `npm run tauri -- build --debug --bundles app` 통과. [번들·표시 검사](#n2-앱-아이콘)에서 WKWebView 제목 표시줄과 시스템 아이콘을 확인했다. Dock 실표시는 미확인 |
| UI 닥스 포즈 (§2.4) | macOS 27.2.1 arm64, `2c6476f` 위 미커밋 변경. `Welcome.tsx`·`SettingsDialog.tsx`에서 투명 WebP 두 장을 사용한다. typecheck·build·변경 코드 ESLint·Prettier, 토큰 테스트 4건, Playwright layout·updates 7건 통과. Chromium·WebKit에서 크림·GitHub Dark 테마, 창 너비 350~1280px의 시작 화면 표시·숨김, 업데이트 탭 전환과 이미지 디코딩 확인. 이번 확인은 프런트엔드 범위이며 패키지 앱 표시는 대기 |
| Mac에서 `bash scripts/verify-macos.sh --package`의 각 단계 | 2026-12-14, `ac46b661`. 웹·UI·Rust·디버그 앱 번들 통과. [결과와 범위](#v0514-검증) |
| Mac에서 `npm run probe`, `probe:engine`, `probe:ftp` | 2026-12-14, `0e55cc34` 위 변경. 모두 종료 0, PASS 15·75·26 |
| Mac에서 `probe:connect`, `probe:telnet`, `probe:serial`, `probe:inband` | `probe:serial`은 2026-12-14 가상 포트로 통과. `probe:connect`는 2026-12-08 PASS 10. 나머지는 CG 각 브랜치 병합 전 통과 |
| 에이전트 탭 이름·탭 폭(WKWebView) | 2026-12-11, macOS 27.2.1 arm64, Node 26.0.0, rustc 1.99.1, `c36b81f`. `npm run tauri -- build --debug --bundles app` 종료 0. 디버그 앱을 보이지 않는 창으로 띄워(`launchNativeApp`, 임시 스크립트, 대역 `claude`가 OSC 7501 `working`을 보냄) 로컬 셸 탭 메뉴 `같은 경로에서 Claude Code…`로 `workspace-mobile`에서 시작했다. 1280px 창에서 탭 이름 `workspace-mobile`(112/112px)과 `작업 중` 배지(35/35px)가 잘리지 않았고 탭 폭은 195px였다. 툴팁은 `zsh · 기본 셸 · <전체 경로>`였다. 900px 창을 세 칸으로 나누면(에이전트 칸 약 165px) 배지가 먼저 0px이 되고 이름이 89/112px로 잘렸다. 칸 폭이 이름·닫기 칸·탭 메뉴 단추의 합보다 좁기 때문이다. 사람이 직접 보지는 않았다 |
| Git 받기·보내기 표시(WKWebView) | 2026-12-11, 같은 `c36b81f` 디버그 앱, 자동 조작. 이 저장소를 임시 폴더에 복제해 `git reset --hard HEAD~2`(병합 커밋에서 두 단계라 git 기준 3개 뒤처짐) 뒤 로컬 셸 탭에서 그 폴더로 이동했다. 헤더 `↓3 받기`, 그래프 `받을 커밋 3개 · origin/dev` 띠와 세 행의 받기 표시·왼쪽 띠(청록 `rgb(40,111,109)`)가 나왔다. 빈 커밋 하나를 만들자 `↑1 ↓3 동기화`로 바뀌고 `보낼 커밋 1개` 띠(파랑 `rgb(49,95,131)`)가 생겼다. 사람이 직접 보지는 않았다 |

Playwright는 Mac에서도 대부분 Chromium으로 실행된다. macOS에서는 WebKit으로 `*.webkit.spec.ts`와 창 모양 설정 검사(`window-appearance.spec.ts`)도 실행한다. WKWebView 앱 결과는 실기기에서 따로 기록한다.

### 새 OS 대비

2026-12-28, `chore/os-readiness`(`d2ab38a5`의 앱 코드. 그 뒤 커밋은 Windows 테스트 링크와 검사 코드만 바꿨다). macOS 27.2.1 arm64, Command Line Tools(SDK 27.2), Node 26.15.0, rustc 1.99.1, Docker 29.8.0(검사 전부터 실행 중).

- 자동 게이트: typecheck·lint·format, Vitest 2,563, Playwright 1,184(395+395+394, 세 샤드), `cargo test --workspace`(1,289+105+1, 17건 기본 제외), clippy·fmt, npm·cargo 감사 0건(예외 0건), 고지 622개 통과.
- 실제 앱(보이지 않는 창): `verify-macos.sh --native`의 항목을 나란히 돌려 `test:native`와 `test:local-close`를 뺀 전부가 첫 실행에 통과했다.
  - `test:local-close`는 셸이 fork한 직후 `ps`를 읽어 한 번 실패했다. 단독 4회 통과, 검사가 기다리도록 고쳤다.
  - `test:native`는 다른 검사와 겹친 5회 중 2회가 서로 다른 단계(창 분리, 선택 입력)에서 실패하고 3회 통과했다. 같은 부하에서 Tauri 갱신 전 앱도 2회 중 1회 실패했다(분할선). 부하 때 불안정한 검사로 보이며 원인은 조사하지 않았다.
- 유리: `test:mac-page`가 유리를 켠 채 다시 읽기와 크기 변경을 3번 반복한다. 디버그 실행 파일 1회와 `.app`(SDK 27.2) 3회 통과, 충돌 기록 없음. macOS 27에서 유리를 켠 Tauri 앱이 창 크기를 바꿀 때 종료된다는 보고([window-vibrancy #229](https://github.com/tauri-apps/window-vibrancy/issues/229))는 재현되지 않았다. 창 가장자리를 손으로 끄는 경로와 SDK 26으로 링크한 배포 앱은 확인하지 않았다(M.48).

### v0.5.14 검증

2026-12-14, `ac46b661`, macOS 27.2.1 arm64, Command Line Tools, Node 26.0.0, rustc 1.99.1. `main`의 [Windows](https://github.com/bananapanya/dachsterm/actions/runs/49239772995)와 [macOS](https://github.com/bananapanya/dachsterm/actions/runs/49239772893) CI가 모두 성공했다. 아래는 이 Mac에서 실행한 결과다.

- `git archive`로 꺼낸 커밋에서 `npm ci --offline --no-audit --no-fund`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`(265개 파일 2,449건), `npm run build`, `node scripts/audit-npm.mjs` 통과. Vite가 500kB를 넘는 번들을 경고했다.
- `bash scripts/verify-macos.sh --only ui` 1,138건 통과. 채팅 시험 중 Vite가 `fileDrop.ts`에서 `unregisterListener`를 찾지 못한 오류를 한 번 기록했다. 브라우저 시험용 `fixtures/chat.tsx`는 Tauri의 이벤트 해제 함수를 제공하지 않는다. 앱에서 같은 오류가 나는지는 확인하지 않았다. 업데이트 보류, 파일 저장, 독립 창, 터미널 표시를 임시 Playwright 설정으로 WebKit에서 별도 검사해 15건이 통과했다.
- `bash scripts/verify-macos.sh --only rust --package` 통과. Rust 1,223 + 105 + 1건 통과, 16건 무시. 감사에서 등록된 예외 1건, 고지 624개 구성 요소 확인. `codesign --verify --deep --strict`와 `plutil`로 디버그 앱의 서명, 앱 ID, 버전 0.5.14 확인.
- `npm run test:install-location`으로 임시 응용 프로그램 폴더의 0.0.1을 0.5.14 디버그 앱으로 교체하고 재시작했다. `npm run test:file-tab`은 로컬 파일의 저장·충돌·이름·권한 등 11건 통과, WSL은 Mac에서 제외했다.
- 5.3·CG.6에서 [릴리스 초안](https://github.com/bananapanya/dachsterm/actions/runs/49242764586)의 파일 4개를 `gh release download`로 받았다. GitHub의 SHA-256과 일치했고, 0.5.13의 공개 키로 Windows NSIS 설치 파일과 Mac 업데이트 파일의 minisign 서명과 서명된 버전 0.5.14를 검증했다(Node `crypto`).
- DMG를 읽기 전용으로 연결해 `ditto`로 임시 폴더에 설치했다. DMG, 복사한 앱, 업데이트 압축을 푼 앱 모두 `codesign --verify --strict`, `spctl`의 `source=Notarized Developer ID`, `xcrun stapler validate`를 확인했다. 두 앱은 `com.bananapanya.dachsterm` 0.5.14, arm64이며 `cmp`로 실행 파일이 같음을 확인했다. 공개 뒤 `curl`로 신·구 주소의 `latest.json`이 검증한 명세와 같고 세 패키지의 응답이 HTTP 200임을 확인했다. Windows 설치 환경이 없고 이 Mac의 기존 앱과 데이터를 보존하기 위해 Windows 설치, 서명된 앱의 실제 실행과 앱 내 업데이트는 확인하지 않았다.

### 터미널 출력과 실패한 명령

2026-12-14, `0e55cc34` 위 미커밋 변경. macOS 27.2.1 arm64, Xcode Command Line Tools, Node 26.0.0, rustc 1.99.1, Docker 29.8.0. 검사 전에 Docker가 실행 중이었다.

- **CG.7** — `highlighter.ts`와 `highlightScan.ts`가 규칙 변경, 검사 일시 중지, 재접속 때 이전 검사 결과와 전송 대기 중인 입력을 버린다. `session.ts`가 분리 창의 재생이 끝나는 시점에 xterm의 내용을 구분한다. 재생 기록은 색만 입히고 새 출력과 따로 검사한다. `npx vitest run src/features/terminal/{highlighter,session}.test.ts`에서 검사 중 규칙 수정·끄기, 동시 입력 확인 중 삭제·탭 닫기, 과거 오류와 새 오류가 한꺼번에 도착하는 상황, 8MiB 출력 직후 멈춤을 재현하고 수정했다. 재생 기록에 일치 항목 2,100개가 있어도 새 오류에만 알림이 한 번 떴다.
- **CG.7 성능** — `highlightBuffer.ts`에서 ASCII 행은 문자마다 셀을 저장하지 않는다. `highlightBuffer.test.ts`에서 한글·이모지·결합문자와 여러 행에 걸친 일치 위치를 확인했다. 한 번에 검사할 1,000행의 앞에서 잘린 줄은 생략한다. `highlightMatch.ts`는 일치 항목 2,000개를 모으면 이후 규칙을 실행하지 않는다. 표시할 위치는 뒤에서부터 200곳만 모은다.
- **DX.9·IX.5** — `commandMarks.ts`에서 출력 없이 실패한 명령 다음의 명령과 출력을 초안에 포함하던 문제를 단위 테스트로 재현했다. `FailedCommandMarks.tsx`는 메뉴를 열 때 선택한 명령을 마커 ID로 추적하고 보이는 실패만 측정한다. `TerminalPane.tsx`는 숨긴 탭에서 표시 갱신을 멈춘다. 수정 전 Chromium에서 `ask-agent.spec.ts`와 `terminal-visibility.spec.ts`의 새 검사 두 건이 실패했고, 수정 후 같은 행에 다른 실패가 와도 초안을 잘못 넘기지 않으며 같은 크기로 탭을 다시 열 때 실패 표시가 보였다.

**대량 출력 측정**

`node scripts/measure-highlight.mjs`를 수정 전과 최종 소스에서 각각 한 번 실행했다. 32KiB씩 xterm 그리기 콜백을 기다려 32MiB를 연속 출력한 뒤 5초 동안 초당 3MiB로 보냈다. 아래 지연은 두 번째 구간의 프레임 시간이다. 브라우저 측정이므로 SSH 네트워크와 Tauri IPC 시간은 빠져 있다.

| 브라우저 | 규칙 수 | 연속 출력 MiB/s 전 → 후 | 지연 중앙값 ms 전 → 후 | 지연 95백분위 ms 전 → 후 |
|---|---:|---:|---:|---:|
| Chromium | 0 | 6.0 → 5.7 | 5.2 → 5.6 | 6.2 → 7.2 |
| Chromium | 10 | 3.8 → 5.1 | 8.3 → 8.3 | 10.7 → 9.8 |
| WebKit | 0 | 3.8 → 3.9 | 8.0 → 8.0 | 10.0 → 11.0 |
| WebKit | 10 | 2.9 → 3.6 | 10.0 → 9.0 | 14.0 → 13.0 |

Chromium에서 규칙 10개로 연속 출력한 수정본만 초당 4MiB를 넘어 강조 검사가 잠시 멈췄다. 속도를 제한한 구간에서는 전부 검사했고, 규칙이 없을 때의 지연은 개선되지 않았다.

별도 Node 측정에서는 xterm 120열 × 1,000행을 채우고 `logicalLines`와 행마다 `worker` 한 곳의 `matchSpans`만 비교했다. 수정 전과 후를 번갈아 10회씩 예열한 뒤 51회씩 측정한 중앙값은 ASCII 3.30 → 0.91ms, 절반이 한글을 포함한 경우 3.68 → 1.66ms였다. 같은 위치와 폭을 반환하는지 합계도 비교했다.

**실제 서버와 Rust 검사**

- `bash scripts/verify-macos.sh --only rust`에서 fmt, clippy, cargo test(1,223 + 105 + 1건 통과, 16건 무시), 의존성 감사(등록된 예외 1건), 라이선스 고지 검사가 통과했다.
- `npm run probe`, `npm run probe:engine`, `npm run probe:ftp`가 모두 종료 코드 0으로 끝났다. 실제 OpenSSH와 FTP·FTPS에서 각각 PASS 15·75·26줄을 확인했다.

**웹과 앱 검사**

- Git에서 제외한 외부 도구가 린트에 섞이지 않게 추적 파일과 변경 파일을 임시 폴더로 복사했다. `npm ci --offline --no-audit --no-fund`와 `bash scripts/verify-macos.sh --only web`으로 최종 앱 소스의 타입 검사·린트·포맷·Vitest 265파일 2,449건·빌드·npm 감사 통과. Vite의 500kB 초과 번들 경고가 있다.
- `DACHSTERM_UI_SHARD`를 1/3, 2/3, 3/3으로 나눠 `bash scripts/verify-macos.sh --only ui`를 실행했다. 1,138건 중 1,136건이 첫 실행에 통과했다. HTML 서식 표시와 새 파일의 Git 줄 표시가 5초를 넘겼다. `npx playwright test tests/ui/api-response.spec.ts:148 tests/ui/git-lines.spec.ts:140 --workers=1 --repeat-each=2`에서 4건 모두 통과했다. 원인은 확인하지 못했다.
- 전체 UI 검사 이후 화면 지우기로 xterm 마커가 사라져도 스크롤 기록의 옛 명령에 응답하지 않게 고쳤다. 추가 WebKit 검사에서 시험 페이지가 준비되기 전에 접근한 `ask-agent.spec.ts`도 준비 상태를 기다리게 바꿨다. 최종 소스에서 `npx playwright test`의 임시 설정으로 `ask-agent.spec.ts`의 실패 메뉴, `terminal-visibility.spec.ts`의 숨김·복원·크기 변경, `highlight.spec.ts`의 실제 워커·테마 검사를 Chromium과 WebKit에서 각각 두 번 실행해 40건 통과했다.
- `npm run tauri -- build --debug --bundles app`과 `codesign --verify --deep --strict target/debug/bundle/macos/DachsTerm.app` 통과. 디버그용 ad hoc 서명이다. 빌드에 사용한 JS 진입 파일이 최종 웹 게이트 빌드와 바이트 단위로 같았다.
- `npm run connect:fixture -- up` 뒤 `npm run test:connect`로 WKWebView에서 실제 SSH 출력의 색을 확인했다. Telnet의 동일한 출력에 대한 자동 입력은 분리 전과 후의 실시간 출력에만 도착했다. 재생 중에는 도착하지 않았다. 검사를 마치고 `npm run connect:fixture -- down`으로 정리했다.
- `node scripts/run-engine-probe.mjs --native --appearance-only --reuse-build`에서 실제 SSH 분리 창에 이전 출력이 보이고 입력과 테마 변경 뒤 연결이 유지됐다. 첫 실행은 분리 창을 남겨 마무리 중 앱을 강제 종료했다. `scripts/test-native.mjs`의 단독 검사에서도 분리 창을 닫고 연결 해제를 확인하게 했다. 해당 파일의 ESLint·Prettier·`node --check` 및 같은 명령 재실행이 통과했고 앱이 정상 종료됐다. 실행 중인 DachsTerm 검사 컨테이너는 없었다.
- 임시 Node 스크립트에서 `launchNativeApp`과 `cleanShell`로 격리한 로컬 zsh에 `false` 뒤 다른 명령을 입력했다. 실패 표시를 눌러 질문 메뉴와 채팅 열기 창까지 확인하고 취소했다. 실제 채팅을 시작하거나 메시지를 보내지 않았다. Windows·WSL, Mac에서 사람이 확인할 Bash 3.2 명령 경계(M.15)와 초안·IME(M.42)는 대기 중이다.

### 파일 탭과 분리 창

2026-12-14, `f5e9250c` 위 미커밋 변경을 검사하고 `725a876c`까지 반영했다. macOS 27.2.1 arm64, Node 26.0.0, rustc 1.99.1, Xcode Command Line Tools, Docker 29.8.0. 수정 전 Chromium과 WebKit에서 저장 중 마지막 입력 누락, 한글 원격 경로 혼동, Telnet·시리얼 분리 창의 빈 화면을 재현했다.

- `npx playwright test`로 `file-tab.spec.ts`, `detached-terminal.spec.ts`, `updates.spec.ts`의 새 검사 10건을 임시 설정으로 Chromium과 WebKit에서 각각 실행해 20건 통과했다. 이 검사는 시험용 IPC 응답을 쓴다.
- **GE.6** — 첫 쓰기 응답을 늦추고 한 글자를 추가한 뒤 탭 또는 창 닫기에서 저장을 선택했다. 첫 응답의 해시로 최신 내용까지 저장했다. 첫 쓰기가 충돌하면 재시도하지 않고 편집 탭을 남겼다.
- **GE.5** — SSH에서 한글 표기가 같은 NFC·NFD 경로 두 개를 각각 열고, 편집한 파일의 경로로만 저장했다.
- **CG.4·CG.5** — Telnet과 시리얼을 분리하면 터미널만 보이고, SSH를 분리하면 파일 패널과 메뉴도 보였다.
- **CG.6** — 작업이 남으면 다운로드를 막았다. 다운로드 중 미저장 상태로 바뀌거나 설정을 닫으면 설치를 보류했다. 미저장 작업이 없으면 한 번 눌러 설치를 요청했으며 실패 뒤 설정을 닫을 수 있었다. 실제 패키지 교체와 재시작은 [별도 확인](app-updates.md)이 필요하다.

임시 Playwright 검사도 같은 두 브라우저에서 통과했다. 느린 저장 중 실행 취소, 다른 이름으로 저장, 같은 버전의 중복 저장을 각각 확인했다(6건). `App`에서 파일을 미저장으로 등록하거나 API 탭에 URL을 입력하면 업데이트 명령을 보내지 않았다(4건, 업데이트 응답 대역).

**자동 게이트**

- 이 Mac의 Git 제외 폴더 `.github/modernize/.runtime`에 있는 외부 도구를 검사에서 빼려고, 추적 파일과 새 파일을 임시 폴더에 복사해 `npm ci --no-audit --no-fund` 뒤 실행했다. `bash scripts/verify-macos.sh --only web`의 타입 검사·린트·포맷·Vitest 264파일 2,428건·빌드·npm 감사 통과. `DACHSTERM_UI_SHARD=1/2`, `2/2`로 각각 `bash scripts/verify-macos.sh --only ui` 통과(568건씩). 분할 실행 뒤 `App.tsx`의 미저장 조회를 게임 종료 처리와 분리한 최종 코드로 `npm run test:ui -- --workers=5 --reporter=dot`을 다시 실행해 1,136건 전부 통과했다. 이때 검사한 소스·테스트 변경 파일 34개는 `725a876c`와 일치한다.
- 원래 트리에서 `bash scripts/verify-macos.sh --only rust` 통과. fmt·clippy·cargo test(1,223 + 105 + 1건 통과, 16건 무시)·감사·고지문 검사를 실행했다. `npm run tauri -- build --debug --bundles app`과 `codesign --verify --deep --strict target/debug/bundle/macos/DachsTerm.app` 통과. 디버그용 ad hoc 서명이다.

**Mac 디버그 앱 자동 조작과 서버 확인**

- `npm run test:native:edit`에서 실제 OpenSSH·SFTP로 한글 NFC·NFD 파일을 별도 탭에 열었다. NFD 파일을 편집해 저장한 뒤 Linux 쪽에서 두 파일을 읽어 해당 파일만 바뀐 것을 확인했다. 충돌, 덮어쓰기, 탭 닫기, 외부 편집도 통과했다. `npm run test:git-diff`와 `npm run test:git-diff:ssh`에서 로컬과 SSH의 비교 탭 저장 통과.
- `npm run test:file-tab` 첫 실행은 마지막 **저장 안 함** 클릭에서 검사 통로 응답을 받지 못했다. `scripts/test-local-native.mjs`가 창 종료를 함께 기다리고 종료 코드 0과 파일 원문을 확인하도록 보완했다. 이후 두 번 통과했다. 로컬 한글 이름과 파일 권한도 유지됐다. 검사 스크립트 변경 뒤 `npx eslint`와 `npx prettier --check`로 해당 파일을 다시 검사했다.
- `node scripts/run-engine-probe.mjs --native --appearance-only --reuse-build`에서 실제 SSH 분리 창의 출력 재생·새 명령 입력·파일 패널과 테마 변경을 확인했다.
- `npm run connect:fixture -- up` 뒤 `npm run test:connect`에서 Telnet을 분리하고 이전 출력, 파일 패널 없음, 새 명령의 출력까지 확인했다. `npm run probe:serial`에서 가상 포트 송수신·분리 통과. `npm run connect:fixture -- down` 뒤 실행 중인 DachsTerm 컨테이너는 없다.
- `node --input-type=module`에서 `launchNativeApp`으로 격리한 앱의 `update_download`와 `update_install`이 모두 디버그 빌드 안내와 함께 거절되고 상태가 유지되는지 확인했다. `testFirstRequest`의 로컬 HTTP 요청도 통과했다.
- `npm run test:api-native`에서 32건 통과. OS 파일 창과 개인 Keychain이 필요한 항목은 제외했다.
- 이번 변경에서 Windows·WSL, 실제 USB 시리얼 장치, 릴리스 설치·재시작은 확인하지 않았다. Mac 디버그 빌드에서는 업데이트가 꺼져 있다. Mac과 Windows에서 서명된 시험 버전으로 미저장 상태, 설치와 세션 정리를 확인한다.

### N.2 앱 아이콘

2026-12-14, `aeaeba22` 위 아이콘 변경. macOS 27.2.1 arm64, Node 26.0.0, Rust 1.99.1, Xcode Command Line Tools에서 확인했다.

- 작업 트리의 `bash scripts/verify-macos.sh --only web --package`는 Git에서 제외된 `.github/modernize/.runtime/`의 외부 도구 파일에서 ESLint 오류 4건으로 멈췄다. 변경 사항을 포함한 Git 추적 파일만 임시 폴더에 복사해 `npm ci --no-audit --no-fund`와 `bash scripts/verify-macos.sh --only web`을 실행했다. 타입 검사·린트·포맷·Vitest 2,428건·빌드·npm 감사가 통과했다. 앱 번들은 원래 트리에서 별도로 빌드했다.
- `npm run icons` 후 `npx vitest run src/assets/brand/appIcon.test.mjs` 3건 통과. Node와 sharp로 PNG 3개와 ICO 7개 크기(16~256px)를 원화 축소본과, ICNS 10개 이미지를 Mac 격자에 맞춘 1024px 이미지의 축소본과 비교해 저장 픽셀 일치를 확인했다. `iconutil -c iconset`은 16·32px ARGB의 반투명 경계 색을 바꿔 내보내므로 이 두 크기는 ARGB를 직접 풀어 비교했다. 같은 PNG로 `iconutil -c icns`가 만든 ARGB와 채널값 차이는 최대 1이었다.
- `npx playwright test tests/ui/layout.spec.ts tests/ui/window-appearance.spec.ts --workers=2` 8건 통과(Chromium 7, WebKit 1). `npm run tauri -- build --debug --bundles app` 후 `codesign --verify --deep --strict` 통과. Info.plist가 지정하는 `Resources/icon.icns`는 생성본과 `cmp` 결과가 일치했다.
- 격리한 디버그 번들을 `launchNativeApp`으로 실행했다. WKWebView의 `.title-brand img`가 새 32px PNG와 바이트 단위로 일치하며 18×18px로 보임을 확인했다. `NSWorkspace.icon(forFile:)`으로 16~256px에서 확인한 16·32px의 밝은 테두리는 설치된 0.5.13과 DachsHouse에도 있었다. 직접 설치하지 않아 Dock과 Windows 작업 표시줄은 다음 패키지에서 확인한다.

### 실제 앱 자동 검사

2026-12-08, macOS 27.2.1 arm64, Node 26.0.0, rustc 1.99.1, `fix/mac-leftovers`(`740d7ef`와 그 위의 문서·`test-api-ssh.mjs` 키 수정). 디버그 빌드의 실제 앱을 보이지 않는 창으로 띄웠다(M.9). 모두 종료 0이고 괄호는 `PASS` 줄 수다. 사람의 조작이나 화면 모양은 확인하지 않았다.

- **실제 OpenSSH·FTP(Docker)**: `test:native`(로그인·터널·첨부·tmux·agent·Git·분할·일괄 입력·독립 창·SFTP·재시작·마스터 암호·호스트키 변경), `test:native:edit`(12), `test:native:language`(9), `test:named-workspace:ssh`(10), `test:git-diff:ssh`(7), `test:git-write:ssh`(21), `test:git-conflict:ssh`(6), `test:git-remote:ssh`(4), `test:api-ssh`(9), `test:agent-monitor:ssh`(7), `test:agent-channel:ssh`(4), `test:ssh-key`(9), `test:network-base`(12), `test:port-tools`(45), `test:connect`(5), `test:session-log`, 세션 이관(2), 경유지(2), FTP·FTPS(6), 전송 큐(1)
- **이 Mac만**: `test-local-native`(13), `test:api-native`(32), `test-agent-monitor-native`(16), `test:git-diff`(15), `test:file-tab`(11), `test:agent-channel`(10), `test:mac-page`(10), `test:local-agent`(9), `test:app-resources`(7), `test:folder-favorites`(6), `test:file-preview`(6), `test:agent-hooks`(6), `test:import-detect`(6), `test:git-settings`(5), `test:last-work`(5), `test:git-lines`(4), `test:document-editor`(4), `test:named-workspace`(3), `test:git-start`(2), `test:limit-alert`(1), `test-workspace-native`(1), `test-maintenance-native`(1), 게임 2종(각 1)
- **엔진**: `probe`(15), `probe:engine`(75), `probe:ftp`(26), `probe:connect`(10)
- **Mac에서 건너뛰는 단계**: 시스템 클립보드(`DACHSTERM_TEST_CLIPBOARD=1`일 때만), 일부 키체인 저장(`DACHSTERM_TEST_KEYCHAIN=1`일 때만), F11 전체 화면, OS 파일 대화상자, 기본 프로그램 확인 창, 실제 모델 턴, WSL

이 검사로 찾아 고친 결함: 입력란의 따옴표·대시가 자동으로 바뀌어 JSON·명령이 깨짐(`macos_text.rs`), 터미널 검색을 `Esc`로 닫으면 셸에도 `Esc`가 감, 상태 줄 목록이 `Esc`로 닫히지 않음, 일괄 입력 대상 체크박스가 보이지 않음, 링크를 거친 `CODEX_HOME`의 Codex 배지가 안 뜸, API 컬렉션을 읽는 중 파일이 옮겨지면 전체가 오류로 보임(두 OS 공통).

### G.5 간식 타임

macOS 27.2.1 arm64, Node 26.0.0, `143f4ba` 위 G.5 미커밋 변경에서 확인했다. `dachsEngines.ts`는 한 프레임의 물리 계산에 상태 복사본 하나를 쓰고, `SnackScene.tsx`는 너비가 같은 동안 배경 SVG를 재사용한다.

- **엔진** — 너비 600, 입력 없음, 난수 0.5 고정으로 `newSnack`부터 종료까지 `stepSnack`을 1/60초씩 호출했다. 변경 전후 각각 200판(540,000프레임)에서 동시 낙하물 최대 4개, 효과 최대 2개였다. `node --max-semi-space-size=4 --trace-gc`로 집계한 V8의 Scavenge는 578회에서 328회로 줄었다.
- **브라우저 메모리** — 빌드한 프런트엔드를 Chromium에서 열고, 메뉴에서 게임을 시작해 낙하물이 생기면 탭을 닫는 과정을 100회 반복했다. 5·30·60·100회 뒤 강제 GC 직후 JS 힙은 각각 7.25·7.64·7.76·7.87 MiB였다. 네 시점 모두 DOM 노드 353개, 리스너 234개였고, 닫힌 게임판과 낙하물의 약한 참조는 전부 해제됐다. 각 시점에서 닫은 뒤 250ms 동안 실행된 애니메이션 프레임 콜백은 0개였다.
- **Mac 실제 앱** — `npm run tauri -- build --debug --no-bundle`로 빌드한 실행 파일을 격리 데이터로 띄웠다. WKWebView에서 간식 3개를 받아 50점, 일시정지 중 300ms 동안 프레임 콜백 0개, 재시작 후 0점을 확인했다. 게임을 30회 열고 닫아 5·15·30회째에 측정한 웹 콘텐츠 프로세스 RSS는 각각 131.4·109.6·111.4 MiB, 앱 본체 RSS는 111.2·107.6·57.3 MiB였다. 세 시점 모두 탭 종료 뒤 250ms 동안 프레임 콜백 0개였고 앱 종료 뒤 해당 웹 콘텐츠 프로세스도 끝났다. Windows 실제 앱 확인은 대기다.
- **회귀 검사** — `npm run typecheck`·`npm run lint`·`npm run format:check` 통과. `npx vitest run src/features/games/dachsEngines.test.ts src/themes/tokens.test.mjs src/lib/i18n` 19건, `npx playwright test tests/ui/snack.spec.ts tests/ui/dachs-games.spec.ts` Chromium 14건 통과. 360·560·1280px, 연속 보상과 초기화, 45초 종료, 탭 복귀를 확인했다. GC 회귀만 다시 보려면 `npx playwright test tests/ui/snack.spec.ts -g 'releases the board'`를 실행한다.

### G.7·G.8·G.10 닥스게임 프레임 측정

2026-12-04 macOS 27.2.1 arm64에서 `143f4ba`와 `bfbcc4f`를 비교했다. 두 브라우저는 같은 Mac에서 실행했다. DPR 2는 Playwright가 설정한 배율이다.

| 장면과 조건 | 변경 전 | 변경 후 |
|---|---:|---:|
| 모험, 시드 42·1280×820·오른쪽 이동 120프레임. 게임판 안의 DOM 속성 변경 횟수 (WebKit / Chromium) | 7,304 / 7,311 | 1,819 / 1,829 |
| 서바이버, 실제 게임 컴포넌트·게임판 1,118 CSS px·DPR 2. 시드 42, 7구간, 적 180마리, 오른쪽 이동. 캔버스 내부 크기 | 2,236×1,258 | 1,920×1,080 |
| 같은 서바이버 장면, 120개 프레임 간격의 p95. 각 버전 두 번 (Chromium / WebKit) | 16.8ms / 17~18ms | 16.8ms / 17~18ms |

모험의 프로덕션 번들을 Chromium 4배 CPU 제한으로도 세 번씩 번갈아 실행했다. 같은 120프레임 동안 프레임당 스크립트 시간의 중앙값은 2.27ms에서 2.05ms로 줄었고 두 버전 모두 프레임 간격 p95는 16.7~16.8ms였다.

모험에서는 화면 밖의 적과 수집품을 제외하고 지형·장애물의 SVG를 재사용한다. 날씨 입자는 묶어서 이동한다. 간식 골목은 고양이가 이미 탐색한 목적지의 거리표를 미로별로 재사용한다. 서바이버는 시뮬레이션 틱이 없는 프레임의 재그리기와 전체 바탕색 덧칠을 생략한다. 넓은 고밀도 화면의 전투 캔버스에 1080p 상한을 둔다. 560 CSS px·DPR 2에서는 1,120×630으로 그린다.

서바이버 이동 측정은 적·플레이어가 죽지 않게 설정해 같은 밀도를 유지했고, 각 판에서 실제 엔진이 오른쪽으로 약 424 논리 픽셀 이동했다. 별도 렌더러 부하 장면(`survivor-quality.html`, 1,280 CSS px·DPR 2, 움직이는 적 그림 180개)에서는 Chromium p95가 첫 측정에서 33.4ms에서 16.7~16.8ms로 줄었고, 반복 측정에서는 두 버전 모두 16.7~16.8ms였다. 전 구간 60FPS와 장시간 메모리는 미검증이다.

`bfbcc4f`에서 `npm run typecheck`, ESLint, `npm run format:check`, `npx vitest run src/features/games` 247개, `npx playwright test tests/ui/{adventure-random,dachs-games,games,scent-game,survivor,survivor-profile,survivor-quality}.spec.ts --workers=2` 50개 통과. 최종 UI 검사는 360·1280px 키보드 수호자전 완주, 프레임 정지·재개, Retina 크기 전환과 타일 경계도 포함한다. `npm run tauri -- build --debug --bundles app`으로 빌드한 앱을 격리 데이터로 열어 WKWebView에서 모험 이동·점프·일시정지, 간식 골목 점수 증가·방향 입력·일시정지, 서바이버 전투 틱·회피·일시정지·재개를 확인했다. 동시에 진행되던 G.5가 합쳐진 `48d2442`에서도 앱을 다시 빌드하고 같은 조작을 확인했다. 다음은 Windows WebView2에서 같은 장면의 프레임 간격과 장시간 플레이를 확인하는 것이다.

## 작업 ID 상태

상태 표기: **대기** = Mac 앱에서 미실행 / **일부 확인** = Mac에서 일부만 실행 / **확인** = Mac에서 실행해 통과. 항목별 확인 방법은 [macos-checklist](macos-checklist.md)의 같은 ID를 본다.

### 빌드와 검증 도구

| ID | 영향 | 상태 | 내용 | 남은 것 |
|---|---|---|---|---|
| M.1 | 높음 | 알려진 제약 | `crates/ssh-probe`의 `ssh2`가 Unix에서 `openssl-sys`를 끌어와, OpenSSL이 없는 Mac에서는 `--workspace` 명령이 실패한다. 앱 빌드는 이 크레이트를 포함하지 않는다. CI 러너에는 OpenSSL이 있어 드러나지 않는다 | `brew install openssl@3`를 전제로 한다. `ssh2` 비교 실증을 유지할지 결정 |
| M.9 | 중간 | 확인 | `*-native.mjs`가 Mac에서 실제 앱(WKWebView)을 투명 창으로 검사한다. 디버그 빌드 전용 검사 통로(`test_channel.rs`)와 Playwright 모양의 페이지(`scripts/lib/mac-*.mjs`)를 쓴다. 전체는 `bash scripts/verify-macos.sh --native`([설계·실측](mac-test-channel.md)) | 실제 휠 이벤트. 입력기 조합·파일 대화상자·Finder 끌어 놓기·패키지 앱은 통로 밖이라 사람이 확인한다 |
| M.10 | 중간 | 확인(CI) | `audit-dependencies.mjs`와 `generate-notices.mjs`가 Windows·macOS 의존성 그래프를 합쳐 본다. `verify-macos.sh`와 `macos.yml`에 연결됨. Mac에서 감사 0건 | 없음 |
| M.11 | 낮음 | 일부 도입 | `playwright.config.ts`에 macOS 전용 WebKit 프로젝트가 있고 `*.webkit.spec.ts`만 실행한다 | 필요한 화면에 WebKit 시험 추가. WKWebView 결과를 대신하지 않는다 |

### 동작

| ID | 영향 | 상태 | 내용 | Mac에서 확인한 것 | 남은 것 |
|---|---|---|---|---|---|
| M.2 | 높음 | 일부 확인 | `/tmp`, `/var`, `/etc`가 시스템 심볼릭 링크라 전송 경로 검사가 막히던 문제. 이 세 링크만 허용하고 사용자 링크는 거부한다(`local_links.rs`) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH·FTP 탭의 파일 전송, 전송 큐 재시작. `probe:engine` 전송 | 앱 화면의 전송 |
| M.3 | 높음 | 대기 | Finder로 실행한 앱의 `PATH`에 Homebrew가 없다. 시작 시 로그인 셸의 `PATH`를 적용한다(`login_path.rs`, 3초 제한, 실패하면 Homebrew 경로) | 없음(M.3 항목으로는). M.24·CG.10에서 최소 `PATH` 앱이 `kubectl`·exec 플러그인 대역·`socat`을 찾은 기록이 있다 | Finder 실행 앱의 `kubectl` 탐지와 편집기 실행, 앱 시작 지연 |
| M.4 | 높음 | 대기 | 외부 편집기를 `.app` 번들 안의 CLI 경로로 찾는다(`editor_location.rs`) | 없음 | Finder 실행 앱에서 VS Code·Cursor·Sublime 열기. GE.1 저장 확인 카드와 OS 알림 |
| M.5 | 중간 | 일부 확인 | 업로드할 때 서버 쪽 이름만 NFC로 만든다(`remote_name.rs`) | `probe:ftp`의 `NFD local name arrives as NFC`, 실제 FTP/FTPS·OpenSSH 큐 | 파일 대화상자·Finder 드롭으로 받은 한글 이름 |
| M.6 | 중간 | 일부 확인 | `NSLocalNetworkUsageDescription`, 최소 macOS 13.1, ad hoc 서명 | `plutil`, `codesign --verify --deep --strict`(`Signature=adhoc`) | 로컬 네트워크 권한 창과 LAN 접속. 배포 빌드(Developer ID 서명·공증, 5.3)는 `v0.5.2` 릴리스 CI와 공개 전 초안 파일에서 앱·DMG의 `spctl`·`stapler` 통과(2026-11-30). 실제 브라우저로 받은 DMG의 첫 실행 확인 창은 대기 |
| M.7 | 낮음 | 대기 | 터미널 글꼴 스택에 `ui-monospace`, `Menlo`, 한글 대체 글꼴 추가 | Playwright WebKit에서 표시(앱 아님) | 실제 앱 글꼴 |
| M.8 | 낮음 | 대기 | **Option 키를 Meta로 사용**(기본 꺼짐), 파일 메뉴의 `⌘C` 표기 | 없음 | Option 조합, Command 복사·붙여넣기 |
| M.12 | 중간 | 일부 확인 | 로컬 탭의 파일 트리와 경로 따라가기 | Zsh 로컬 탭의 `cd` 따라가기, 파일 트리, 입력 잔상 없음 | 복사·삭제, `/bin/bash` 3.2 |
| M.13 | 중간 | 일부 확인 | AT.5·AT.6·DX.3: `arboard` 이미지 클립보드, `Cmd+V` 붙여넣기, 드롭 좌표, 첨부, 임시 터널 뒤 브라우저 열기 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): 드롭 좌표와 첨부(합성 드롭 이벤트), 로컬 탭 드롭 경로, 서버 포트 임시 터널 | 클립보드 이미지, Finder에서 실제로 끌어 놓기, 터널 뒤 브라우저 열기 |
| M.14 | 중간 | 일부 확인 | `titleBarStyle: Overlay`, 왼쪽 78px 비움. TW.4~TW.8의 Mac 조작 | 신호등 세로 위치, 앱 이름과 겹치지 않음, Control+클릭·우클릭 메뉴 | 빈 곳 끌기·더블클릭 확대, 전체화면, 독립 창, `Cmd+Option+방향키`, 탭 드래그, 상태바 입력 범위·단축키, 조작표 훅(Zsh, Bash 3.2) |
| M.15 | 높음 | 일부 확인 | DX.2~DX.13: Finder 실행 앱의 `SSH_AUTH_SOCK`, agent 중계(Unix 소켓), tmux, 단축키, 검토 탭, Bash 3.2 명령 경계, 앱 내장 agent, 로컬 탭 키 제공 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH 탭의 agent 전달·서명 카드·Passphrase 카드, 앱 내장 agent, tmux 시작·재접속, 검토 탭, 명령 실패 표시, 로컬 탭 키 제공. 없음(`probe:engine`의 agent 전달은 엔진 결과) | Finder 실행 앱의 `SSH_AUTH_SOCK`, Bash 3.2 명령 경계 |
| M.16 | 높음 | 일부 확인 | GE.4 편집기(Monaco) 한글 입력. 조합에서 글자를 잃거나 중복하면 CodeMirror 6로 바꾼다 | 시험 앱에서 실제 한글 입력기를 거친 자동 키 이벤트 통과. Monaco 유지 | 사람의 직접 타이핑, 일본어·중국어 입력기, 10만 줄 스크롤, 테마, diff, 웹 워커·CSP, 아이콘 글꼴 |
| M.17 | 중간 | 대기 | GE.2·GE.3 Finder와의 끌어 놓기, **Finder에서 보기**. `drag` 크레이트가 폴더도 파일 URL로 넘긴다 | 없음 | 전부 |
| M.18 | 높음 | 일부 확인 | GE.5·GE.6·GE.8 실제 앱의 파일 탭 한글 입력과 저장 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): 파일 탭 저장·충돌 카드·다른 이름·읽기 전용(로컬·SFTP), 문서 편집기. 파일 탭 한글 2벌식(2회 중 1회 온전, 1회는 다른 사람의 입력이 섞여 판정 제외), 조합 중 `Cmd+S`가 조합 글자까지 저장, diff 좌우 표시 | 한글 조합(커밋 메시지 포함), 2MiB 초과 크게 열기, NFD 이름, `Cmd+Q`, FTP 저장 |
| M.19 | 중간 | 일부 확인 | GE.7~GE.15 Git 화면. Finder 실행 앱의 git 탐색, 명령줄 도구 없는 Mac의 `/usr/bin/git` 설치 창 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH·로컬 탭의 stage·커밋·amend·버리기·브랜치·태그·stash·fetch·push·force push, **설정 → Git**. 로컬 Git 보기, 변경 목록, 그래프, diff 탭, Control+클릭 메뉴, 스테이지, `Cmd+Enter` 커밋 | 명령줄 도구 없는 Mac, 커밋 훅, GE.15 화면 |
| M.20 | 중간 | 일부 확인 | GE.11 터미널 안 브랜치 배지. Docker의 Bash·Zsh 훅과 Windows 앱에서만 확인 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH 탭(Bash)의 배지 전부 | Mac 로컬 탭의 `/bin/bash` 3.2·Zsh |
| M.21 | 중간 | 확인 | TL.3 SSH 키 만들기의 Mac 분기(`0600`, `~/.ssh` `0700`, `/bin/hostname`) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:ssh-key` PASS 9: 실제 `ssh-keygen`·`ssh`로 두 키 확인, `0600`, 남에게 열린 사본은 시스템 `ssh`가 거부, 앱 로그인 | 실제 `~/.ssh`에 만들기 |
| M.22 | 중간 | 확인 | TL.6~TL.9 네트워크 도구의 Mac 분기(`/usr/sbin/lsof`, `/usr/sbin/traceroute` TCP 뒤 UDP, Keychain 인증서) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:port-tools` PASS 45, `test:network-base` PASS 12: `lsof` 목록, `traceroute` UDP 경로, 서비스 확인, SSH 경유 | Keychain 인증서, TCP `traceroute`(권한이 없어 UDP로 넘어감) |
| M.23 | 중간 | 일부 확인 | KV.13 실시간 로그·요청 흐름·서버 `kubectl` 정리, KV.9 런타임 탭 | 패키지 앱(`e56215c`, 검사 스크립트를 주입한 임시 빌드)과 실제 OpenSSH·kind. 합성 이벤트, 화면 모양은 보지 않음. 이때 찾은 스트림 재개 중복 표시는 수정 후 앱 재실행 안 함 | 대시보드 판정, 권한 없는 계정, 프로브 단독 감시, 중복 표시 수정 확인 |
| M.24 | 중간 | 일부 확인 | KV.11 로컬 클러스터 | 패키지 앱(`c2198f5` 위 미커밋, 임시 빌드)과 kind. 탐지한 절대 경로의 `kubectl`, 로그인 셸 `PATH`로 찾는 exec 인증 플러그인(대역) | 실제 인증 플러그인, 사람의 직접 조작 |
| M.25 | 중간 | 일부 확인 | KV.12 파드 터미널(`kube/terminal.rs`)과 보이는 트리 복사 | 패키지 앱(`ed799a4` 위 미커밋, 임시 빌드)과 실제 OpenSSH·kind·로컬 클러스터. 합성 이벤트, 화면 모양은 보지 않음 | 사람의 직접 조작 |
| M.26 | 높음 | 확인(사람) | macOS 입력 예측이 xterm 보조 입력칸 전체를 조합 영역으로 잡아 글자가 사라지고 줄이 다시 입력되던 문제. `TerminalPane.tsx`의 `writingsuggestions="false"`로 수정 | 사람이 패키지 앱 터미널에 영어 문장을 직접 쳐서 그대로 출력됨 | 없음. 회귀 시험은 속성만 본다(`terminal-visibility.spec.ts`) |
| M.27 | 높음 | 일부 확인(사람) | `Cmd+W`가 앱 전체를 확인 없이 종료하던 문제. macOS 메뉴에서 창 닫기만 뺐다(`macos_menu.rs`). `Cmd+W`는 포커스된 탭을 닫고, 탭이 없으면 창 닫기 확인을 거친다. `Ctrl+W`는 셸로 간다 | 사람이 탭 닫기와 탭이 없을 때의 창 닫기 확인 | 분리 창의 `Cmd+W` |
| M.28 | 낮음 | 수정 | 연결 트리의 로컬 셸 항목을 더블클릭하면 탭이 2개 열린다. SSH 세션은 1개 | 연결 트리의 로컬 셸을 더블클릭해도 탭이 하나만 열린다(`ConnectionTree.tsx`, 회귀 시험 `connection-enter.spec.ts`) | 없음 |
| M.29 | 중간 | 알려진 제약 | ad hoc 서명 앱은 다시 빌드·업데이트하면 이전 빌드가 만든 Keychain 항목에 접근할 때 로그인 암호 창을 띄운다 | 세션 삭제에서 창 발생 | Developer ID 서명 앱에서 재확인(5.3). ad hoc 빌드가 만든 항목은 서명 앱으로 바꿀 때 한 번 더 창이 뜰 수 있다 |
| M.30 | 중간 | 확인(사람) | IX.2 명령 팔레트 `Cmd+Shift+P`: 키가 페이지에 오는지, 터미널 포커스에서 열리고 `Esc`로 원래 터미널에 포커스가 돌아가는지, 한글 조합 중 동작, 저장된 연결·로컬 셸·스니펫 항목과 최근 묶음 | `dev` `3df0726`을 `npm run tauri -- dev`로 띄워 사람이 확인(2026-11-30): 열기·포커스 복귀, 팔레트 검색창의 조합 중 `Enter`가 실행하지 않음, 터미널 한글 조합 중 `Cmd+Shift+P`에 글자가 남거나 깨지지 않음, 연결 접속·로컬 셸 열기·스니펫 선택된 명령 창, `최근` 묶음 모두 정상 | 패키지 앱(`.app`)에서는 보지 않음. 같은 WKWebView라 차이를 예상하지 않는다 |
| M.31 | 중간 | 일부 확인 | IX.3 활동 목록: 상태바 `활동 n` 표시, 항목을 눌러 탭·독립 창·파일 보기·터널·업데이트 설정으로 가기, 팔레트 `활동 보기`. 바뀐 알림 경로(터미널 상태·하이라이트·쿠버네티스 문제·채팅·전송·터널)의 OS 알림. OS 알림을 눌렀을 때 일어나는 일(IX.0(1), 패키지 앱에서만 확인 가능) | 패키지 앱(debug `.app`, Finder와 같은 최소 `PATH`, 격리 데이터 폴더)을 에이전트가 자동 조작(2026-12-01). `dev` `c3bd9de`: 다른 탭의 OSC 9 알림이 `활동 1`로 뜨고 항목을 누르면 그 탭으로 가며 읽음 처리, 앱을 보거나 Finder를 볼 때 모두 기록, 팔레트 `활동 보기`로 빈 목록 열기, 독립 창의 알림이 주 창 목록에 오고 누르면 그 창이 앞으로 옴, 실제 SFTP 업로드의 `전송 완료`, 터널 시작 실패(쓰는 포트)와 서버 쪽 연결 끊김의 `터널 끊김`, 터널 항목으로 터널 창 열기, `모두 읽음`·`비우기`·`Esc`. 이때 독립 창으로 옮긴 탭의 이전 항목이 "그 탭은 이미 닫혔습니다", 그 세션의 전송 항목이 "탭이 열려 있지 않아…"를 띄워 연결 ID로 독립 창을 찾도록 고쳤고, `3c4fcfa` 위 수정 트리의 `.app`에서 두 항목 모두 독립 창이 앞으로 오는 것을 확인 | OS 알림 표시와 클릭(M.36에 막힘), 하이라이트 규칙·쿠버네티스 문제·채팅·업데이트 출처, 전송 실패, 사람의 직접 조작 |
| M.32 | 높음 | 확인(사람) | 터미널에 한글이 전혀 입력되지 않던 문제. 이 Mac(macOS 27)의 WKWebView에서 한글 입력기는 조합 이벤트 없이 각 키의 글자를 keydown(keyCode 229)보다 먼저 `insertText`로 넣고, 이어지는 키에 따라 `insertReplacementText`로 같은 음절을 고쳐 쓴다. xterm.js 6.0.0(6.1 베타도 같음)은 이 순서를 처리하지 않아 셸로 아무것도 보내지 않았다. `hangulInput.ts`가 쓰는 중인 음절을 잡아 두고 다음 음절, 입력기 밖의 키, 실제 조합 시작, 포커스 이탈 때 보낸다. 조합 이벤트를 쓰는 입력기와 다른 입력은 xterm에 그대로 간다 | `npm run tauri -- dev`(`fix/m32-hangul-input` 미커밋)의 로컬 탭에서 사람이 `가나다`·`갔다`(Shift 쌍자음)·`한글`+Backspace를 치고 Enter, 쓰는 중인 음절이 커서에 보임. 입력 이벤트 로그로 확정된 음절만 차례로 셸에 간 것을 확인(Backspace 구간은 로그에 남지 않아 화면 확인만). 회귀 시험은 기록한 이벤트 순서를 재생한다(`terminal-hangul.spec.ts`, Chromium·WebKit) | SSH 탭 직접 확인, 패키지 앱(`.app`), vim 입력 모드, 일본어·중국어 입력기, Windows 물리 IME에서 조합 동작이 그대로인지 |
| M.33 | 중간 | 일부 확인 | IX.7 SSH 키를 세션에 등록: 키 만들기 결과의 `세션에 등록…`, 확인 창, 실행 중 호스트키·서버 질문 카드, 결과와 인증 전환. Passphrase가 있는 키의 시험 접속 | debug `.app`(빈 환경 `open`, 격리 데이터 폴더)을 손쉬운 사용으로 조작, 2026-12-01: 확인 창 → 저장 안 된 비밀번호 카드 → 호스트키 카드 → 추가·Passphrase 키 시험 접속 성공 → 인증 전환 → 더블클릭·Passphrase 입력으로 터미널 로그인. 키 인증 세션에 두 번째 키 등록(등록용 로그인이 Passphrase 카드). 이때 찾은 결함 3건(암호화 키의 주석 누락, 카드 가로 넘침, 세션 행 `Enter`가 인증 창을 빈 값으로 제출)을 고치고 다시 확인([검증 기록](integration.md#ix7-검증)) | IX.10 회귀에서: 사람의 직접 조작(이번은 손쉬운 사용 대행), Passphrase를 Keychain에 저장하는 전환, 경유지·OTP 서버 |
| M.34 | 중간 | 대기 | IX.4 쿠버네티스 포트 포워딩: 트리 메뉴 `포트 포워딩…` → 확인 창 → 머리 `포트 포워딩 n` 목록의 주소 복사·브라우저로 열기·닫기. 이 PC 클러스터(KV.11)는 Finder로 실행한 패키지 앱에서 kubectl이 실행되는지(`PATH`), 탭을 닫거나 앱을 끝낼 때 로컬 kubectl이 남지 않는지 | 자동 검사만: Playwright(chromium) 화면 흐름, 실제 OpenSSH와 제품 russh 경로(대역 kubectl `probe:kube-forward`, kind의 실제 kubectl `test:kube-forward`). 앱 화면은 아님 | 사람이 `tauri dev`와 `.app`에서 확인 |
| M.35 | 중간 | 대기 | FX.1 파일 패널 주소줄(`AddressBar.tsx`): 한글 조합 중 `Enter`·`Tab`(`isComposing`과 keyCode 229로 막는다. 이 Mac의 입력기는 터미널에서 조합 이벤트 없이 글자를 넣었다(M.32)), `Cmd+L`, 팔레트 `경로로 이동…`, Finder에서 만든 NFD 한글 폴더의 완성과 이동, 경로 복사 | Playwright WebKit(엔진만, 앱 아님)에서 주소줄 시험 12개를 임시로 돌려 통과. NFD 이름 완성은 대역 목록으로만 확인 | 사람이 `tauri dev`나 `.app`에서 FX.0(8)의 네 가지(조합 중 `Enter`가 이동하지 않음, 조합 중 `Tab`이 후보를 채우지 않음, 조합 직후 `Enter` 한 번에 이동, `↑↓`로 후보 고르기)와 SSH·로컬 탭의 주소줄 |
| M.36 | 높음 | 원인 미확정, 상태 표시 추가 | 오전(2026-12-01)에 debug `.app`(`app.dachsterm.desktop`)의 OS 알림이 앱 앞·뒤 모두 뜨지 않았고, 시스템 설정 → 알림 목록에 DachsTerm이 없었다. `tauri-plugin-notification` 2.8.0은 macOS에서 `mac-notification-sys`(`NSUserNotificationCenter`)로 보내고, `show()`는 결과를 버리므로 실패해도 앱은 알 수 없다. 같은 크레이트로 그 ID를 쓰는 시험 프로그램이 알림을 보내자 macOS가 허용 요청을 띄웠고, 사람이 허용한 뒤로는 앱의 알림이 정상으로 뜬다 | 원인 후보를 지운 시험(같은 날, 에이전트): 새 ID로 빌드한 앱은 첫 알림에 허용 요청을 띄움(앱 코드 경로는 정상). 같은 ID에 버전이 더 높은 사본을 등록해도 허용 요청이 뜸. 허용 요청(몇 초 뒤 사라지는 배너)에 답하지 않아도 다음 알림은 배너로 뜸. `app.dachsterm.desktop`은 LaunchServices에 11개 경로로 등록돼 있었다(Developer ID 서명 `/Applications` 0.5.3, 지금 없는 DMG 볼륨·작업 트리 경로 포함) | `notification_permission.rs`가 `UNUserNotificationCenter`로 허용 상태를 읽어 설정 → 터미널 → 알림에 거부·미응답일 때만 안내와 `알림 허용 요청`·`시스템 설정 열기`를 보인다(창에 포커스가 돌아오면 다시 읽음). 시험용 ID로 빌드한 debug `.app`에서 미응답 안내 → 요청 버튼으로 macOS 허용 요청 표시, 허용 뒤 안내 사라짐, 시스템 설정에서 끈 뒤 거부 안내와 버튼으로 그 앱의 알림 설정 화면 열림, 번들 밖 실행(`target/debug/dachsterm`)에서 안내 없이 정상을 확인(2026-12-01, 에이전트 자동 조작). 오전 증상의 원인은 여전히 미확정. Windows 빌드·실행 미확인 |
| M.37 | 낮음 | 수정 | Mac 화면에 Windows 문구: 새 연결의 개인키 경로 자리표시자 `C:\Users\...\.ssh\id_ed25519`, 로컬 터미널 열기 창의 "WSL은 배포판의 기본 사용자로 열립니다" | Mac 문구로 바꿨다(`LoginKeyField.tsx`, `LocalPicker.tsx`) | 없음 |
| M.38 | 중간 | 대기 | IX.6 넘겨주기: 포트 개통 결과 행의 `경로 추적으로 보기`·`이 포트를 내 PC로 열기`, 연결 트리 SSH 세션의 `포트 개통 확인…`, 쿠버네티스 인그레스 호스트 행의 `서비스 연결로 보기`. 받은 쪽은 값만 채우고 `점검`·`터널 열기`·`실행`을 눌러야 시작한다 | 자동 검사만: Playwright(Chromium)와 vitest([기록](integration.md#ix6-검증)) | 사람이 `tauri dev`나 `.app`에서: 터미널로 연결한 세션을 출발지로 점검 → 열림 행 `이 포트를 내 PC로 열기` → 창에 `호스트:포트`만 채워져 있고 `터널 열기` 뒤 `127.0.0.1:<포트>`로 접속·`중지`. 터미널 탭이 없으면 이유와 함께 비활성. 닫힘 행 `경로 추적으로 보기`는 `실행` 전에 시작하지 않음. `포트 개통 확인…`은 호스트만 채우고 포커스가 포트 칸(한글 조합 중 `Enter`). 인그레스 호스트와 포트 개통 행의 `서비스 연결로 보기`가 바로 점검하지 않음 |
| M.39 | 중간 | 대기 | FX.2 폴더에서 넘어가기: 폴더·빈 곳·주소줄 우클릭의 `여기서 터미널 열기`, `터미널에 경로 넣기`, `외부 편집기로 폴더 열기`, 팔레트 `현재 폴더에서 터미널 열기`·`현재 폴더 경로를 터미널에 넣기` | 자동 검사와 실제 셸: Rust 실제 PTY 시험(시작 폴더, 링크 폴더의 `PWD`), 이 Mac의 bash 3.2·zsh 5.9와 Docker의 Alpine·Debian bash·zsh·fish에서 `cd` 줄 인용([기록](file-explorer.md#fx2-폴더에서-넘어가기)). 앱은 띄우지 않음 | 사람이 `.app`에서: 이 PC 셸 폴더에서 열면 사용자 설정을 읽는 `zsh -l`이 그 폴더에서 시작하고 `/tmp/…`가 `/private/tmp/…`로 바뀌지 않음. 밖에서 지운 폴더는 탭 없이 오류 줄만. SSH 폴더에서 열면 새 탭 첫 프롬프트에 `cd` 한 줄이 한 번 들어가고 재접속 때 다시 넣지 않음, 테마 프롬프트 계정은 안내 창. `터미널에 경로 넣기`는 공백·한글(NFD) 이름이 인용되고 Enter 없음. Finder로 실행한 패키지 앱에서 `외부 편집기로 폴더 열기`(편집기가 꺼져 있을 때 포함) |
| M.40 | 중간 | 대기 | FX.6 압축 파일 탐색: `.zip`·`.jar`·`.war`·`.tar`·`.tar.gz`·`.tgz`를 누르면 탭에 항목 트리, 항목을 눌러 같은 탭에서 미리보기, 행 우클릭 `내보내기…`·`경로 복사` | 자동 검사와 실제 OpenSSH: Rust 시험(`archive_view` 50개), 이 Mac `python3`으로 서버 도우미를 Rust 쪽과 견줌, Docker의 OpenSSH 서버에서 목록·항목 읽기·내보내기·중지 뒤 프로세스 정리 4건([기록](file-explorer.md#fx6-압축-파일-탐색)). 앱은 띄우지 않음 | 사람이 `.app`에서: 이 PC와 SSH 서버의 압축 파일 목록·항목(글·그림·PDF)·`목록으로`, `내보내기…`의 저장 대화상자와 결과, `경로 복사`(WKWebView 클립보드), 수백 MB `tar.gz`의 진행 숫자와 `중지`, Finder로 만든 한글 이름 ZIP과 Windows에서 만든 CP949 이름 ZIP의 이름 표시 |
| M.41 | 중간 | 대기 | FX.3 파일 목록 키보드와 가독성: `↑↓`·`Home`·`End` 이동, `→`·`←` 펼치기·접기, `Enter`·`Space` 열기, `Option+↑`·`Cmd+↑` 상위 폴더, `Option+←/→`·`Cmd+[`·`Cmd+]`·마우스 옆 버튼의 뒤로·앞으로, 글자 입력으로 이동, `Cmd+Backspace` 삭제, 긴 이름의 줄임과 넓은 패널의 수정 시각 칸 | 자동 검사만: vitest와 Playwright(Chromium, 새 spec은 WebKit 엔진에서도 15개 통과)([기록](file-explorer.md#fx3-목록-가독성과-키보드-이동)). 앱은 띄우지 않음 | 사람이 `tauri dev`나 `.app`에서: 행을 누른 뒤 `↑↓`가 동작하는지(WKWebView는 누른 버튼에 포커스를 주지 않을 수 있다), `Cmd+↑`·`Cmd+[`·`Cmd+]`·`Cmd+Backspace`, 주소줄 편집·이름 바꾸기·`파일 찾기…` 입력 칸에서는 `Option+←/→`가 낱말 이동만 하는지, 마우스 옆 버튼이 오는지, 한글 입력 상태의 글자 이동(`ㅎ`로 `한글…`)과 Finder가 만든 NFD 이름, 긴 이름이 확장자를 남기고 줄어드는 모양, 사이드바를 넓혔을 때 수정 시각 칸 |
| M.42 | 중간 | 일부 확인 | IX.5 에이전트에게 묻기: 쿠버네티스 문제 행·문제 파드·원인 보기·파드 로그·로그 검색 결과의 `에이전트에게 묻기…`, 터미널 실패 표시 막대의 메뉴, 탭 헤더의 `선택 영역을 채팅에 넣기`. 초안은 입력창에 들어가고 전송은 사용자가 한다 | Vitest와 Playwright([기록](integration.md#ix5-검증)), [Mac 디버그 앱 자동 조작](#터미널-출력과-실패한-명령)으로 로컬 zsh에서 실패 막대 클릭과 채팅 열기 창 확인. 실제 채팅은 시작하지 않음 | 사람이 로그인된 CLI 에이전트가 있는 서버로: 문제 파드 행에서 고르면 열린 채팅 고르기 창이 뜨고 입력창에 초안이 들어가며 전송되지 않는지, 쓰던 글 뒤에 붙는지, 한글 조합 중 입력창. 로그 줄 우클릭(WKWebView는 우클릭이 낱말을 선택한다)에서 그 줄이 잡히는지, 6px 실패 표시 막대를 누르기 쉬운지, zsh·bash 3.2에서 실패한 명령의 출력이 맞게 잡히는지, 새 SSH 채팅이 열린 터미널의 연결을 함께 써서 다시 로그인하지 않는지 |
| M.43 | 중간 | 대기 | FX.4 찾기 탭과 이름 찾기: 폴더·빈 곳·주소줄 우클릭의 `이 폴더에서 찾기…`, 팔레트 `파일 이름으로 찾기…`, 중앙 탭 `찾기`(찾을 폴더, 낱말, 옵션, 결과의 한 번·두 번 누르기와 `폴더에서 보기`·`경로 복사`·`터미널에 경로 넣기`) | 자동 검사와 실제 OpenSSH: Rust 시험(`file_search` 32개), Playwright(Chromium), Docker의 OpenSSH 서버에서 이름 검색·상한·출력 없는 `find`의 중지 뒤 프로세스 정리 3건([기록](file-explorer.md#fx4-찾기-탭과-이름-찾기)). 앱은 띄우지 않음 | 사람이 `.app`에서: 이 PC와 SSH 폴더에서 찾기 → 결과 열기, `폴더에서 보기`가 사이드바를 그 폴더로 옮기고 파일을 선택하는지, `터미널에 경로 넣기`. 한글 조합 중 `Enter`가 검색하지 않고 조합이 끝난 뒤 300ms 쉬면 시작하는지(WKWebView의 `compositionend` 순서), `node_modules`가 있는 큰 저장소에서 `숨김·무시된 파일 포함`의 진행 표시와 `중지`, Finder가 만든 NFD 한글 이름이 키보드로 친 낱말로 찾아지는지 |
| M.44 | 중간 | 대기 | IX.8 서버 범위: 팔레트의 `이 서버 · <세션 이름>` 묶음(파일 보기, 파일 이름으로 찾기…, 채팅으로 열기…, 변경 검토, 서버 포트 열기…, 포트 개통 확인…, 쿠버네티스 화면 열기), 연결 트리 세션 행의 열린 탭·채팅·터널 수 표시, 채팅 `현재 탭 따라가기`와 네트워크 도구 출발지의 기본값 | 자동 검사만: vitest와 Playwright(Chromium, 트리 표시 한 장면은 WebKit 엔진)([기록](integration.md#ix8-검증)). 앱은 띄우지 않음 | 사람이 `tauri dev`나 `.app`에서: SSH 탭·그 파일 탭·채팅 탭에서 팔레트 맨 위에 묶음이 나오고 각 항목이 화면만 여는지, 탭·채팅·터널을 열고 닫을 때 트리 표시가 바뀌는지(터널은 2초 안), 누를 때마다 다음 탭으로 가는지, 터널 표시가 그 서버를 대상으로 터널 창을 여는지(자동 검사로는 확인하지 못함), SSH 탭에서 연 네트워크 도구가 로그인 없이 그 서버를 출발지로 고르고 점검은 시작하지 않는지, 파일·검토 탭에서 `Cmd+Shift+A`의 `새 채팅` 위치, 검토 탭을 보는 동안 사이드바 Git이 그 터미널을 가리키는지, 팔레트의 한글 입력 |
| M.45 | 중간 | 대기 | FX.5 파일 내용 찾기: 찾기 탭의 `이름 \| 내용` 전환과 `정규식` 옵션, 파일별로 묶은 줄 결과, 줄을 누르면 편집기가 그 줄에서 열림, 팔레트 `파일 내용 찾기…` | 자동 검사와 실제 OpenSSH: Rust 시험, Playwright(Chromium, 옵션 체크박스는 WebKit 엔진), 이 Mac의 `rg` 15.1.0으로 만든 명령 줄 실행, Docker의 OpenSSH 서버에서 GNU `grep` 방식의 내용 검색·상한·출력 없는 `grep`의 중지 뒤 프로세스 정리 3건([기록](file-explorer.md#fx5-파일-내용-찾기)). 앱은 띄우지 않음 | 사람이 `.app`에서: 내용 결과의 줄을 누르면 편집기가 그 줄로 스크롤하고 줄을 선택하는지(Markdown은 원문 보기로), 옵션 체크박스가 WKWebView에서 보이는지(WebKit에서 폭 0이던 결함을 고쳤다), 한글 조합 중 `Enter`가 검색을 시작하지 않는지, 큰 폴더에서 숨김·무시 파일을 포함한 내용 찾기(약 10초 규모)의 진행 표시와 `중지` |
| M.46 | 중간 | 일부 확인 | AM 에이전트 모니터: 도구 메뉴 `Claude Code 세션` 탭, 이 Mac의 세션을 `/bin/sh` 스크립트로 읽기(프로세스 생존은 `kill -0`), SSH 탭 서버의 세션, 세션 우클릭 메뉴(같은 기계의 탭으로 이동, 이 폴더에서 터미널 열기) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `test-agent-monitor-native.mjs`, `test:agent-monitor:ssh`: 대역 세션의 표시·종료·우클릭 메뉴. Windows에서만 확인: 크레이트 시험(`sh` 스크립트를 실제로 돌리는 `cfg(unix)` 시험은 Windows에서 컴파일되지 않음), WSL `dash`로 같은 스크립트, Playwright(Chromium), Windows 실제 앱 검사([기록](agent-monitor.md)). Mac 빌드 안 함 | Finder 실행 앱의 실제 세션, 캔버스 한글 폭, 움직임 줄이기 |
| M.47 | 중간 | 일부 확인 | RM 앱 리소스 표시: libproc으로 앱 프로세스 트리와 CPU(Mach 시간 단위 환산)·물리 사용량을 읽고, launchd가 띄운 WebKit 프로세스는 `responsibility_get_pid_responsible_for_pid`(실행 중 `dlsym`)로 앱에 귀속 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:app-resources`: CPU·메모리·셸 탭 값, `화면(WebView)` 3개. 터미널에서 띄우면 macOS가 책임 프로세스를 터미널로 잡아 0이 되므로, 검사는 앱이 스스로를 책임지도록 띄운다. Windows에서만 확인: 트리 분류·집계 단위 시험, Windows 실제 앱 검사. `process_macos.rs`는 Mac에서 컴파일·실행된 적 없음 | Finder 실행 앱의 값과 활성 상태 보기 비교 |
| M.48 | 중간 | 일부 확인 | T.8 모든 창의 글라스·배경 투명도, Studio 7종 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): 분리 창 글라스·투명도·테마 전달과 연결 유지(상태 값만, 모양은 보지 않음) | 밝은 바탕과 어두운 바탕에서 SSH 창을 분리하고 메인 창에서 글라스를 켜고 끈 뒤 투명도를 조절한다. 두 창의 글자·커서·ANSI 선택 영역, 창 이동·스크롤과 재시작 복원을 확인한다. macOS 26 이상은 Liquid Glass, 이전 지원 버전은 반투명 사이드바 재질을 확인한다. macOS 27에서는 유리를 켠 배포 앱의 창 가장자리를 끌어 크기를 바꾸고 앱이 종료되지 않는지 본다([새 OS 대비](#새-os-대비)). |
| M.49 | 높음 | 일부 확인 | AW.1 상태 훅: 앱이 시작하는 `claude`에 `--settings '<JSON 한 줄>'`을 붙이고(이 Mac은 앱 데이터 `agent-hooks/claude-status-hooks.json` 경로), 기계별 설치·해제(`settings.json`에 항목 추가, 표지 `#dachsterm-status-hook`, `settings.json.dachsterm-backup`), `SessionStart`의 세션 ID 신호. 입구는 탭 헤더 `에이전트 상태 표시 설정…`, 모니터 우클릭, 설정 → 터미널 → CLI 에이전트 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:agent-hooks`: zsh·`/bin/bash` 3.2에서 시작 줄 실행, 설치·해제, 공백 있는 경로. 실제 `claude`는 첫 화면까지만. Windows에서만 확인: `cargo test setup`, Playwright `agent-hooks.spec`, Windows 실제 앱 `npm run test:agent-hooks`(PowerShell·cmd·Git Bash·WSL의 실제 `claude`), 따옴표 왕복은 Windows의 bash·dash·BusyBox·zsh·fish. 이 Mac의 zsh 5.9·`/bin/bash` 3.2에서 실제로 입력한 시작 줄은 미실행. Mac 컴파일 미확인 | 실제 모델 턴의 배지, tmux |
| M.50 | 중간 | 일부 확인 | AW.2·AW.7 이 Mac 셸 탭의 설정 없는 상태 추정: Claude는 `~/.claude/sessions/<pid>.json`의 pid에서 부모를 따라 탭의 셸을 찾고(libproc), Codex는 잠금 파일을 쥔 프로세스를 `/usr/sbin/lsof`로 찾아 탭에 잇는다. 배지 설명 `에이전트 세션 파일로 추정` | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:local-agent`: 대역 `claude`·`codex`의 배지. 링크를 거친 `CODEX_HOME`에서 배지가 안 뜨던 결함을 고쳤다. Windows에서만 확인: `cargo test local_tab_agents`, 실제 앱 `npm run test:local-agent`. Mac 분기(`local_tab_agents/codex.rs`의 `lsof`)는 컴파일·실행된 적 없음 | Finder 실행 앱, 실제 로그인 세션 |
| M.51 | 중간 | 일부 확인 | AW.4·AW.7·AW.9 모니터 확장: 끝난 세션(`sh`로 앞 64KiB·`[ -d ]` 폴더 확인)과 `이 세션 이어서`, Codex 세션(`CODEX_HOME`, 실행 판정은 `/proc/locks` → `lsof` → 최근 기록과 프로세스), Codex 한도, 에이전트 간 메시지(받는 세션을 세션 파일의 `messagingSocketPath`로 맞춘다. Windows는 named pipe이고 Mac 값의 모양은 미확인) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `test-agent-monitor-native.mjs`: 끝난 세션, 이어 하기 줄, Codex 실행 판정. 이 Mac의 `messagingSocketPath`는 `/tmp/cc-socks/<pid>.sock` 모양. Windows에서만 확인: 크레이트 시험, `sh` 스크립트는 WSL dash·BusyBox·Git sh, Windows 실제 앱 `test-agent-monitor-native.mjs`. 이 Mac의 `/bin/sh`(BSD 도구)로는 미실행 | 실제 두 세션의 메시지, NFD 한글 폴더 |
| M.52 | 중간 | 일부 확인 | AW.8 한도 알림과 승인 모아 보기: 모니터가 닫혀 있을 때 이 Mac의 상태 줄 사본과 Codex 기록을 `/bin/sh`로 1분마다 읽는 가벼운 읽기(`agent_monitor_usage`), 활동 목록·OS 알림, 제목 줄 채팅 펼침의 `승인 대기`(허용·거부, 변경 보기) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:limit-alert`(활동 목록). Windows에서만 확인: `cargo test usage`, Playwright `chat-approvals`·`activity` | OS 알림, 승인 대기 행 |
| M.53 | 중간 | 일부 확인 | AW.5 검토 루프: 이 PC·WSL 탭에서 여는 리뷰 탭, 모니터 `이 세션의 변경 검토`, `이 세션이 바꾼 파일만`(Claude)·`세션 시작 커밋 … 부터`(Codex), 보내기가 그 세션의 탭 → 채팅 → 복사로 가는 것. **알려진 제약**: 이 Mac의 세션 기록에 NFD로 남은 경로와 Git이 준 경로를 맞추는 정규화가 없다 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH 탭의 검토와 보내기. 경로 비교를 NFC로 맞췄다(`comparablePath`, 단위 시험). Windows에서만 확인: `cargo test session_changes`·`git_diff`, Playwright `review`·`agent-monitor` | Finder가 만든 NFD 파일로 실제 세션 확인 |
| M.54 | 중간 | 일부 확인 | AW.6 작업 트리: Git 보기 `작업 트리` 묶음, 만들기·삭제 창, 삭제 막기. 폴더 링크를 끊고 지우는 처리는 Windows 이 PC 저장소만이고 macOS 이 PC 저장소는 링크를 끊지 않는다(`cfg`) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): SSH 탭의 작업 트리 만들기·삭제 막기·삭제. Windows에서만 확인: `cargo test worktree`·`git_`, WSL 실제 Git, Playwright `git-worktree` | 심볼릭 링크 폴더가 든 작업 트리, NFD 이름 |
| M.55 | 높음 | 일부 확인 | AW.12 재시작 뒤 지난 작업: 자동 저장, `시작할 때 지난 작업`·`에이전트 이어 하기`, 이어 하는 줄 입력, 독립 창 위치·크기 복원(화면 밖이면 크기만), 두 번 실패 뒤 묻기 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:last-work`: 로컬·SSH 탭과 독립 창의 폴더·크기 복원, 에이전트 이어 하기(대역). Windows에서만 확인: Playwright `last-work`, 실제 앱 `test-last-work-native.mjs`(강제 종료 뒤 복원), 실제 `claude`·`codex` 이어 하기 | 여러 모니터, Finder 실행 앱 |
| M.56 | 높음 | 일부 확인 | GV.1~GV.3 편집기 Git 표시: diff 탭 우클릭 줄·구간 stage·unstage·되돌리기, 파일 탭 여백의 변경 표시와 미리보기(overlay widget)·`이 변경 stage`·`이 변경 되돌리기…`, `Alt+F5`·`Shift+Alt+F5`, 줄별 작성자(줄 끝 글씨, 상태바, 커밋 카드, 한글 조합 중 숨김) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:git-lines`, SSH diff 탭의 줄 stage·되돌리기, 여백 표시의 미리보기. Windows에서만 확인: Rust 시험, Playwright `git-lines`·`git-changes`·`git-blame`(Chromium). WKWebView에서는 띄운 적 없음 | `Option+F5`, 한글 조합 |
| M.57 | 중간 | 확인 | GV.4·GV.5 파일 기록·비교와 Git 관리: `파일 기록` 패널(`⌘+클릭`으로 두 커밋), `현재 브랜치와 비교`, 브랜치 삭제·이름 바꾸기, 태그, stash 목록·적용·삭제, 마지막 커밋 취소, `.gitignore에 추가…`(이 Mac 저장소는 파일을 직접 씀) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `test:git-write:ssh`, `test:git-diff`: 파일 기록, 비교, 브랜치·원격 관리. Windows에서만 확인: `cargo test git_`, WSL 실제 Git, Playwright `file-history`·`git-manage`·`git-view` | `⌘+클릭` 사람 조작 |
| M.58 | 중간 | 일부 확인 | GV.6 병합·rebase·커밋 단위 동작: 브랜치 메뉴 `현재 브랜치(<이름>)에 병합…`·`… 이 위로 rebase…`, 그래프 행 메뉴 `cherry-pick…`·`되돌리는 커밋 만들기…`(메시지 입력창)·`이 커밋으로 checkout…`·`여기서 브랜치 만들기…`, Git 보기 맨 위 진행 중 줄(`계속`·`건너뛰기`·`중단`), 모든 Git 실행에 `GIT_EDITOR=:`·`GIT_SEQUENCE_EDITOR=:` | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:git-conflict:ssh`: 병합 중단·계속. Windows에서만 확인: `cargo test git_`, WSL 실제 Git, vitest `gitIntegrate`, Playwright `git-integrate`(Chromium). 실제 앱과 실제 SSH 단계는 미실행, Mac 컴파일 미확인 | rebase·cherry-pick·revert |
| M.59 | 높음 | 확인 | GV.8 충돌 해결: 파일 탭의 충돌 블록마다 Monaco view zone과 content widget으로 그린 버튼 줄(`현재 것`·`들어오는 것`·`둘 다`·`비교`), 한글 조합 중에는 다시 그리지 않음, 충돌 행 메뉴 `현재 것으로`·`들어오는 것으로`·표지가 남았을 때의 경고 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:git-conflict:ssh`: 충돌 블록 버튼·저장·해결. Windows에서만 확인: vitest `gitConflict`, Playwright `git-conflict-editor`(Chromium). WKWebView에서는 띄운 적 없음 | 한글 조합 |
| M.60 | 높음 | 일부 확인 | AW.10 에이전트 채널: Mac 빌드, 이 Mac 셸 탭 참여(셸을 띄울 때 환경 변수 `DACHSTERM_MCP_TOKEN`, Claude Code는 앱 데이터의 `agent-channel/mcp-<ID>.json`을 `--mcp-config`로), zsh·bash 3.2에서 입력되는 시작 줄(Codex는 `-c mcp_servers.dachsterm.*`), SSH 탭의 원격 포워드와 `~/.dachsterm/mcp-<ID>` 토큰 파일 | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:agent-channel`·`test:agent-channel:ssh`(대역 에이전트): 참여·전달·토큰이 기록에 남지 않음. Windows에서만 확인: `cargo test agent_channel`, vitest `agentLine`, Playwright `agent-here`·`agent-monitor`, 실제 앱 `test:agent-channel`·`test:agent-channel:ssh`, 실제 Claude Code·Codex 왕복. Mac 컴파일·실행 없음 | 실제 에이전트 |
| M.61 | 중간 | 확인 | GV.7 원격·저장소: Git 보기 `⋯`의 `원격 관리…`(목록·추가·이름 바꾸기·URL 바꾸기·삭제, 비밀번호·토큰이 든 URL 막기와 가려 보이기), 추적 브랜치 없는 push의 게시 `git push -u <원격> <브랜치>`와 `브랜치 게시` 창, `동기화 (pull 뒤 push)`의 `git pull && git push`, 저장소가 아닌 폴더의 `저장소 만들기`·`복제…`(터미널에 `git clone <URL> <폴더>` 입력, 끝나면 파일 보기 이동) | 자동(2026-12-08, 아래 [실제 앱 자동 검사](#실제-앱-자동-검사)): `npm run test:git-remote:ssh`: 원격 추가·비밀번호 URL 거부·게시·동기화. Windows에서만 확인: `cargo test git_apply::remote`, WSL 실제 Git, vitest `gitRemote`, Playwright `git-remote`(Chromium). Mac 컴파일·실행 없음 | 없음 |
| M.62 | 중간 | 일부 확인 | RM.2 앱 GPU와 에이전트 세션 자원: `gpu_macos.rs`(IOKit `IOAccelerator` 하위 사용자 클라이언트의 `IOUserClientCreator`·`AppUsage[].accumulatedGPUTime`), 이 Mac 에이전트 세션의 CPU·메모리(libproc 프로세스 트리, Codex는 `lsof -Fpn`으로 잠금을 쥔 프로세스), 에이전트 세션 모니터·사이드바·스크롤바의 배경 투명도 | Windows: `cargo test` `resources`·`gpu`·`trees`, 크레이트 `processes`·`protocol`, WSL 실제 스크립트, Playwright `agent-monitor`·`window-appearance`, 실제 앱 `test:app-resources`(GPU 포함). macOS 26.7.2 arm64 CI에서 IOKit 속성이 없을 때 앱 종료를 재현해 수정하고 GPU 모듈 회귀 검사를 통과했다([AP.0 실측](api-workbench.md#macos에서-발견한-앱-종료)) | `verify-macos.sh`로 컴파일과 `gpu_macos` 시험. 사람이 `.app`에서: 상태 줄 GPU가 나오고 터미널을 빠르게 스크롤할 때 오르는지(활성 상태 보기 GPU 열과 비슷한지), 상세의 GPU 메모리 문구가 없는지, 이 Mac에서 돌고 있는 `claude`·`codex` 세션의 CPU·메모리가 모니터 표에 나오는지, 배경 투명도를 올리면 모니터·사이드바 탭·검색 칸 뒤로 바탕 화면이 비치는지(WKWebView) |
| M.63 | 중간 | 일부 확인 | T.9 픽셀 테마(Pixel)와 시스템 밝기 따르기: 앱에 넣은 픽셀 글꼴(`src/themes/fonts.css`), 글꼴이 늦게 도착해도 터미널·편집기·에이전트 모니터가 칸을 다시 재는지(`themeFonts.ts`), **설정 → 테마**의 `시스템 밝기에 맞춰 바꾸기`와 밝을 때·어두울 때 테마 | Playwright WebKit `pixel-theme.spec.ts` 3개(저장된 픽셀 테마로 시작한 터미널의 칸 폭이 글자 크기의 절반, 테마를 바꾸고 되돌릴 때 다시 맞춤, 선·블록 문자는 한 칸 글꼴로 그림), Chromium `themes.spec.ts`의 밝기 전환(`emulateMedia`). 브라우저 엔진에서만 봤다 | 사람이 `.app`에서: 픽셀 테마에서 한글·영문이 또렷한지, 흰 바탕이 눈부시지 않은지(Retina와 외장 모니터), 터미널의 한글 폭과 `htop`·`vim` 같은 화면의 선이 맞는지, 패키지 앱에서 글꼴이 나오는지(오프라인), `시스템 밝기에 맞춰 바꾸기`를 켜고 시스템 설정 → 화면 모드를 바꾸면 메인·분리 창이 함께 바뀌는지 |

### Phase 기본 기능

| 범위 | 상태 | Mac에서 확인한 것 | 남은 것 |
|---|---|---|---|
| Phase 0 | 일부 확인 | 자동 게이트, `npm run probe` | 마스코트·포커스·좁은 창·한글 표시 |
| Phase 1 | 일부 확인 | 최초 지문 카드(서버 `ssh-keygen -lf`와 일치), `known_hosts` 저장, 변경된 호스트키 차단, 비밀번호 연결, 인증 거부 안내와 재접속 카드, Keychain 저장과 교체, 앱 데이터 폴더 평문 0건, SSH 연결 5개 동시, `stty size`, UTF-8 한글 출력, 세션 삭제 확인 창과 `credential_gc` 기록 | 지문 거부, 키 인증(RSA·Ed25519·암호화 키), 세션 삭제의 Keychain 정리(M.29 창에서 멈춤), 저장소 실패, 그룹·검색·즐겨찾기, 터미널 한글 IME(로컬 탭은 M.32에서 확인), vim·htop 화면, KeepAlive, 종료 뒤 정리 |
| Phase 2~5 | 대기(앱) | 엔진은 `probe:engine`, `probe:ftp` | 분할 배치, 파일 작업, 전송, 외부 편집, 터널, 모니터링, 금고, DMG 설치, 장시간·절전 |

### 기능별 Mac 확인

| 기능 | 상태 | Mac에서 확인한 것 | 남은 것 |
|---|---|---|---|
| CG.6 앱 업데이트 | 일부 확인(설치는 사람) | ad hoc 시험 앱 0.5.1 → 0.5.2 번들 교체, 자동 재시작, 격리 속성 없음, 서명 불일치 거부, 자동 확인 끄기. [기록](app-updates.md) | 열린 세션 정리와 세션 로그, DMG 첫 실행, 이전 Keychain 항목 접근, 관리자 권한 위치 |
| CG.1~CG.9 연결 확장 | 일부 확인 | 최소 `PATH`로 띄운 패키지 앱에서 ProxyCommand(Homebrew `socat` 이름만), 가져오기 명령 승인, HTTP 프록시 암호 카드, 하이라이트 색, Telnet 로그인·종료, 터미널 안 `sz`·`rz` 왕복(SHA-256 일치), 시리얼 포트 목록(`/dev/cu.*`) | 우클릭 붙여넣기(자동 조작에서 실패, 원인 미확인), XQuartz, 실제 USB 시리얼, 업데이트 뒤 Keychain, 앱 안 하이라이트 성능 |
| FV 그림·문서 미리보기 | 일부 확인 | 실제 앱 자동 검사 `test:file-preview`·`test:native:edit`: PDF·hwp·hwpx·docx·xlsx·bmp 열기, 기본 프로그램에 넘기기(대역), 서버 파일 복사본의 `com.apple.quarantine`, 저장하면 업로드 | pptx, 실제 문서의 화면 모양, 실제 오피스·한글 프로그램 왕복 |

### 알려졌지만 고치지 않은 문제

- `HIST_IGNORE_SPACE`가 없는 zsh에서는 터미널 경로 따라가기의 설치 줄이 셸 기록에 한 줄 남는다(`directoryHook.ts`는 앞에 공백만 붙인다).

## Windows와의 알려진 차이

- **실행 환경**: Finder로 실행한 앱의 `PATH`는 `/usr/bin:/bin:/usr/sbin:/sbin`뿐이다. 앱은 시작할 때 로그인 셸의 `PATH`를 얻어 적용한다. 터미널에서 그냥 `open`이나 `tauri dev`로 띄우면 셸 `PATH`를 물려받아 이 차이가 드러나지 않는다.
- **셸**: `/bin/bash`는 3.2다. 로컬 기본 셸은 Zsh다.
- **경로**: `/tmp`, `/var`, `/etc`는 시스템 심볼릭 링크다. 전송 경로 검사는 이 세 링크만 허용한다.
- **파일 이름**: 로컬 이름은 NFD 한글일 수 있다. 업로드할 때 서버 쪽 이름만 NFC로 만들며 두 OS에 똑같이 적용한다. 다운로드 이름은 바꾸지 않는다. 서버는 이름을 바이트로 비교하므로 NFD 충돌 비교는 하지 않고, 한 폴더의 두 항목이 같은 NFC 이름이 되면 업로드를 거부한다.
- **인증정보와 서명**: Keychain을 쓴다. ad hoc 서명은 빌드마다 달라 다시 빌드하거나 업데이트하면 Keychain 암호 창이 뜬다(M.29). 배포 빌드는 Developer ID로 서명하고 공증한다([개발 가이드](../development.md#macos-서명과-공증)). 평소 개발 빌드는 ad hoc이다.
- **권한**: LAN 대상 접속에 로컬 네트워크 권한이 필요하다(`NSLocalNetworkUsageDescription`).
- **지원 범위**: Apple Silicon만 지원한다. 최소 macOS는 13.1이다(`color-mix`에 Safari 16.2 필요).
- **웹뷰**: WKWebView다. 실제 앱 UI는 디버그 빌드의 검사 통로로 검사한다(M.9). 클릭한 버튼에 포커스를 주지 않고, 포커스를 옮긴 `Esc`의 keypress를 옮겨간 곳에 보낸다.
- **창과 키**: 제목 줄은 `titleBarStyle: Overlay`이고 왼쪽 78px를 신호등 버튼에 비워 둔다. `Cmd+W`는 앱 메뉴 대신 탭 닫기로 처리한다. 터미널의 `xterm`은 Mac에서 `Shift+드래그`로 강제 선택하지 않는다. Option을 Meta로 쓰는 설정은 기본 꺼짐이다.
- **입력**: macOS 입력 예측은 터미널 입력칸에서 끈다(`writingsuggestions="false"`). 따옴표·대시·낱말 자동 바꿈은 앱 전체에서 끈다(`macos_text.rs`).
- **OS 도구**: 포트 사용 여부는 `/usr/sbin/lsof`, 경로 추적은 `/usr/sbin/traceroute`(TCP 시도 후 UDP), 인증서 신뢰는 Keychain, Finder에서 보기는 `/usr/bin/open -R`, 받은 파일의 격리 표시는 `/usr/bin/xattr`을 쓴다. 시리얼 포트는 `/dev/cu.*`만 보인다.
- **빌드**: `--workspace` 명령에는 OpenSSL이 필요하다(M.1). OS 전용 Rust 시험이 있어 시험 수가 OS마다 다르다.

## 참고

- [TN3179: Understanding local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
