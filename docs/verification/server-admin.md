# SM.1 SSH 서버 관리 검증

2026-12-01 Windows에서 작업 브랜치의 미커밋 소스를 검사했다. 제품 진입점은 연결된 SSH 탭의 **서버 관리**와 SFTP 폴더의 **폴더 용량 분석**이다.

| 검사 | 결과 |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run format:check`, `cargo fmt --all --check` | 통과 |
| `npm test` | 124개 파일, 1,436개 테스트 통과 |
| `npx playwright test tests/ui/tools.spec.ts tests/ui/port-tools.spec.ts tests/ui/service-tool.spec.ts` | 기존 도구 탭 Chromium 회귀 28개 통과 |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Windows 통과 |
| `cargo test --workspace --locked` | 앱 라이브러리 767개 통과, 환경 지정 테스트 8개 제외. 프로브 1개 통과 |
| `npm run tauri -- build --debug --no-bundle` | 프런트엔드를 내장한 Windows 실행 파일 생성 |
| `npm run test:network-base` | Docker의 실제 Debian OpenSSH 서버에 접속했다. 단축키, systemd·Docker가 없는 서버의 오류, 한글·따옴표가 있는 폴더와 하위·상위 폴더 탐색, SFTP 우클릭 진입, 원래 SSH 로그인·셸 유지 통과 |
| Windows 앱에서 WSL Ubuntu의 실제 systemd·Docker 조회 | 루프백의 임시 OpenSSH 서버에 테스트 키로 접속했다. SSH 탭 우클릭으로 관리 탭 열기, 서비스 이름 검색, Enter로 journald 로그 열기, 시험 컨테이너 검색·로그 조회, 새 출력의 자동 갱신, 원래 터미널 종료 뒤 관리 탭의 연결 종료 표시까지 확인했다. 임시 SSH 서버와 시험 컨테이너를 종료했다. |

- 백엔드 조회와 결과 해석은 `src-tauri/src/server_admin.rs`에 있다. 별도 exec 채널마다 시간 제한(디스크 60초, 나머지 12초)과 출력 상한(2 MiB)을 적용한다. 디스크 결과가 부분 합계면 화면에 표시한다.
- 화면과 탭 수명은 `src/features/tools/ServerAdminPane.tsx`, `src/app/useServerAdminTabs.tsx`가 맡는다. 닫거나 다른 연결로 재접속한 터미널의 기존 관리 탭은 새 연결에 붙지 않는다.
- 남은 SM.1 검증은 Mac 실기기다. MacBook에서 `mac-verify`로 Linux SSH 탭의 Cmd+Shift+J, SFTP 폴더 우클릭, 저널과 컨테이너 로그 갱신을 확인한다. 두 OS의 CI와 배포 패키지 검사는 이번 작업에서 실행하지 않았다.
