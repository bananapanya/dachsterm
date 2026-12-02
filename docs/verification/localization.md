# 한국어·영어 전환 검증

2026-12-01 Windows x64에서 작업 브랜치의 미커밋 소스로 검증했다.

## I18N.1 SSH 로그인 구현 범위

- `src/lib/i18n/ko.json`과 `en.json`이 같은 번역 키를 제공한다. TypeScript가 키를 검사하고 Rust 빌드는 한국어 목록에서 키 상수를 생성한다. 단위 테스트는 언어별 키와 치환 인자 일치를 확인한다.
- `src/app/SettingsDialog.tsx`에서 고른 언어는 `dachsterm.locale`에 저장된다. 기본값은 한국어다. 같은 창은 직접 구독하고 다른 창은 저장소 변경을 구독한다. 문서 언어도 함께 바뀐다.
- 시작 화면, 연결 트리, 검색, 로그인 대화상자, 최초 호스트키, 인증 거부와 재접속을 옮겼다. `src-tauri/src/ui_text.rs`와 `ssh/event.rs`는 앱 메시지의 키·인자 또는 원문을 전달한다. 서버의 인증 질문, 호스트 지문, 사용자 프로필 이름과 터미널 출력은 원문을 유지한다.

## 확인한 동작

- `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npm test` 125파일 1438개 통과.
- `npx playwright test tests/ui/language.spec.ts tests/ui/navigation.spec.ts tests/ui/workspace.spec.ts tests/ui/session-form.spec.ts --workers=3` Chromium 24개 통과. 설정에서 영어 선택, 다른 열린 창에 반영, 새로고침 후 영어 유지, 한국어 복귀와 기존 탐색·세션 폼을 확인했다.
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked --quiet` 통과. Rust 라이브러리 767개와 다른 워크스페이스 테스트 1개 통과, 명시적으로 제외된 테스트 8개.
- `npm run tauri -- build --debug --no-bundle`로 프런트엔드를 내장한 Windows 앱을 만들었다. `npm run test:native -- --language-only --reuse-build`는 별도 앱 데이터로 시작해 Docker의 실제 OpenSSH 서버를 사용한다. 영어 세션 검색 → 로그인 → 서버 지문과 대조 → 잘못된 암호 거부 → 같은 오류 카드에서 한국어로 전환 → 영어로 재접속 → 원격 터미널의 한글 출력까지 확인했다.

## 이어갈 위치

- I18N.1 Mac 실기기 확인 대기. MacBook에서 같은 소스를 빌드하고 설정에서 영어를 선택한 뒤 위 SSH 흐름을 확인한다.
- I18N.1에서 남겼던 세션 폼, SFTP·터널·모니터링, 설정 세부 패널과 네이티브 진단은 아래 I18N.2에서 다뤘다.

## I18N.2 앱 전체 영어화

- 기능별 번역은 `src/lib/i18n/catalogs/`에 있다. 일반 UI와 게임·캔버스는 현재 언어로 렌더링한다. Rust는 같은 목록의 네이티브 오류 키를 사용한다. 문자열 IPC는 오류가 발생한 시점의 언어로 반환한다. 기존 이력에 저장된 메시지는 기록 당시의 언어로 표시한다.
- 로컬에서 번역 초안을 만든 뒤 게임 규칙·조작, 파일 작업 안내, 기술 식별자와 숫자를 확인했다. 명령 예제의 실행 구문은 코드에 두고 교체할 변수 이름만 번역한다.
- Windows WebView2와 Docker OpenSSH로 지문 대조, 인증 실패, 재접속, 원격 PTY의 한글 출력 보존을 확인했다. 스니펫의 충돌 오류도 영어와 한국어로 각각 확인했다.
- 통합 브랜치의 클래식 게임 개선과 체스·장기·오셀로를 반영했다. 장기 차림과 이동 계산에 사용하는 기물 표기는 보존하고 영어 차림·상대·난이도·좌표·기물명·규칙을 제공한다. 초·한 진영은 Cho·Han으로 표시한다.
- 영어와 한국어는 각각 4,651개 키를 사용한다. 치환 인자 검사와 함께 양쪽 명령 예제에서 따옴표, 옵션, 스니펫 변수 보존을 검사한다. macOS 앱 메뉴는 앱 언어를 따르고, 로컬 네트워크 권한 요청용 영어·한국어 문자열은 macOS 번들에 포함한다.

### Windows 검증 (2026-12-02)

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` 통과. Vitest 128개 파일에서 1,460개 통과. 통합 시 클래식 게임 CSS가 기존 테마 검사에서 벗어난 부분을 게임 모양 변수와 테마 토큰으로 정리했다.
- `cargo fmt --all --check`, `cargo clippy -j1 --workspace --all-targets --locked -- -D warnings`, `cargo test -j1 --workspace --locked` 통과. Rust 테스트 768개 통과, 실환경 전용 등 8개 제외.
- `npm run tauri -- build --debug --no-bundle` 및 `npm run test:native -- --language-only --reuse-build` 통과. 결과 실행 파일은 `target/debug/dachsterm.exe`다.
- `npx playwright test tests/ui/language.spec.ts --workers=1` Chromium 3개 통과. 다른 창에 열린 세션 폼의 한글 입력과 진행 중인 게임을 보존하면서 언어를 바꿨다. 영어로 체스 기물 이동, 장기 차림 변경, 오셀로 차례 안내를 확인했다.
- `npm run test:ui -- --workers=2 --retries=1` 전체 Chromium 623개에서 622개는 첫 실행에 통과했다. 세션 설정 가져오기 미리보기 1개는 그룹을 찾는 5초 대기에서 시간 초과 후 재시도에 통과했다. 이어 해당 시나리오만 단독으로 3회 반복해 모두 통과했다.
- Mac 실기기 확인 대기. MacBook에서 빌드한 뒤 메뉴 막대의 Edit/편집 전환, 로컬 네트워크 권한 문구, 실제 SSH 접속과 분리한 터미널 창을 확인한다.
