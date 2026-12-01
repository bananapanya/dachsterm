# I18N.1 한국어·영어 SSH 로그인 검증

2026-12-01 Windows x64에서 작업 브랜치의 미커밋 소스로 검증했다.

## 구현 범위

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
- 세션 생성·편집 폼, SFTP·터널·모니터링과 설정 세부 패널 등은 후속 번역 범위다. 일부 기존 IPC·인증서·프록시 진단은 아직 한국어 원문을 표시한다.

## I18N.2 앱 전체 영어화

- 기능별 번역은 `src/lib/i18n/catalogs/`에 있다. 일반 UI와 게임·캔버스는 현재 언어로 렌더링한다. Rust는 같은 목록의 네이티브 오류 키를 사용한다. 문자열 IPC는 오류가 발생한 시점의 언어로 반환한다. 기존 이력에 저장된 메시지는 기록 당시의 언어로 표시한다.
- 로컬에서 번역 초안을 만든 뒤 게임 규칙·조작, 파일 작업 안내, 기술 식별자와 숫자를 확인했다. 명령 예제의 실행 구문은 코드에 두고 교체할 변수 이름만 번역한다.
- Windows WebView2와 Docker OpenSSH로 지문 대조, 인증 실패, 재접속, 원격 PTY의 한글 출력 보존을 확인했다. 스니펫의 충돌 오류도 영어와 한국어로 각각 확인했다.
