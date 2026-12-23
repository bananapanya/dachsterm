# DachsTerm

모든 코딩 에이전트의 공통 지침 정본이다. Claude Code는 `CLAUDE.md`를 통해 이 파일을 읽는다. 도구와 무관한 프로젝트 내용은 여기에만 쓴다.

## 제품과 목표

DachsTerm은 **Windows 11과 macOS**에서 쓰는 로컬 데스크톱 SSH 클라이언트다. MobaXterm의 작업 흐름을 참고해 SSH, SFTP·FTP/FTPS, 외부 파일 편집, 멀티 터미널, 터널, 서버 모니터링을 한 앱에 제공한다. 별도 서버, 서버 에이전트, 계정 없이 동작하는 무료 개인용 앱이다.

제품 경계:

- 제외: MobaXterm 전체 복제, X 서버, RDP/VNC, 클라우드 동기화, 팀 계정, 유료 외부 서비스 의존.
- 디자인: 독립적인 현대적 SSH 데스크톱 UI. PMS에서는 컬러셋만 참고하고, 기존 크림색 라이트를 기본값으로 하는 토큰 기반 여러 테마를 제공한다(roadmap §2). 장모 크림 닥스훈트 마스코트 `Dachs`를 사용한다.

## 지원 플랫폼

**Windows와 macOS는 모두 출시 대상이다.** Windows에서 주로 개발한다고 Mac이 선택 사항이 되지는 않는다. 어느 OS의 변경이든 다른 OS의 빌드와 동작을 깨면 안 된다. 코드 규칙은 [engineering-rules §11](docs/engineering-rules.md)에 있다.

| | Windows 11 | macOS |
|---|---|---|
| 아키텍처 | x64 | Apple Silicon만 (Intel 미지원) |
| 역할 | 주 개발·실행 환경 | MacBook에서 빌드·실기기 검증 |
| 웹뷰 | WebView2 (Chromium) | WKWebView (WebKit) |
| 인증정보 | Credential Manager | Keychain |
| 자동 게이트 | `scripts/verify-windows.ps1`, `windows.yml` | `scripts/verify-macos.sh`, `macos.yml` |
| 실제 앱 UI 자동 검사 | `*-native.mjs` (WebView2 CDP) | 같은 `*-native.mjs` (디버그 빌드의 검사 통로, 보이지 않는 창). IME·파일 대화상자·Finder 끌어 놓기·패키지 앱은 실기기에서 직접 확인 |
| 패키지 | NSIS | `.app`, DMG |

Mac 실행 결과와 알려진 차이는 [macos-readiness](docs/verification/macos-readiness.md)가 정본이다. Mac에서 검증할 때는 `mac-verify` 스킬을 쓴다.

## 작업 절차

1. `git status`를 확인한다. 다른 에이전트가 같은 트리에서 작업할 수 있으므로 내가 만들지 않은 변경은 건드리지 않는다.
2. `docs/progress.md`에서 현재 상태와 남은 작업을 확인하고, `docs/roadmap.md`는 해당 작업 ID의 절만 찾아 읽는다.
3. 작업 ID를 정하면 시작 전에 `git worktree list`로 다른 작업 트리를 보고, 각 트리의 브랜치 이름과 미커밋 변경(`git -C <경로> status --short`, `git -C <경로> diff docs/progress.md`)으로 같은 작업 ID가 진행 중인지 확인한다. 겹치면 시작하지 말고 사용자에게 알린다. progress는 커밋돼야 공유되므로 dev의 progress만 보고 판단하지 않는다.
4. 기능 작업은 `dev`에서 갈라진 작업 ID 브랜치(예: `feat/dx5-git-status`)에서 하고, 끝나면 `dev`에 병합한다. 다른 세션이 브랜치 이름으로 진행 중인 작업을 알 수 있게 하기 위해서다. 아래 브랜치 규칙을 따른다.
5. 코드를 쓰기 전에 [engineering-rules](docs/engineering-rules.md)를 따른다. 구조를 바꾸기 전에는 [architecture-review](docs/architecture-review.md)의 정리 목록을 확인한다.
6. 구현·검증 후와 세션 종료 전에 progress를 갱신한다. 파일, 검증 명령과 결과, 미검증 이유, 남은 작업 ID, 다음 첫 행동을 남겨 새 세션이 이전 대화 없이 이어갈 수 있게 한다.

브랜치 규칙:

- `dev`가 통합 브랜치다. 작업 브랜치와 worktree는 `dev`에서 만들고 `dev`에 병합한다.
- `dev`와 작업 브랜치는 언제든 푸시해도 된다. 작업 브랜치 푸시에는 CI가 없다.
- **CI를 기다리지 않는다.** 로컬 게이트가 통과하면 바로 `dev`에 병합하고, 다음 작업은 그 `dev`에서 곧바로 시작한다. 진행 중인 CI는 병합도 다음 작업도 막지 않는다. CI가 끝나길 기다리려고 폴링하거나 세션을 세워 두지 않는다.
- `dev` 푸시가 Rust 쪽을 바꾸면 `macos-clippy.yml`이 macOS `cargo fmt`·`clippy`를 돌린다(약 3분). Windows에서는 컴파일되지 않는 macOS 코드의 오류를 잡는다. 결과는 다음 작업을 시작하거나 끝낼 때 `gh run list --branch dev --limit 3`으로 한 번 본다. 실패했으면 그때 가장 먼저 고친다. 제목이 `Raise the version to`로 시작하는 버전 커밋에서는 돌지 않는다(같은 커밋을 `main`의 전체 CI가 검사한다).
- 먼저 끝난 작업의 코드가 필요하면 병합을 기다리지 말고 그 작업 브랜치에서 갈라진다.
- `main`은 사용자가 요청할 때만 `dev`로 fast-forward해 푸시한다(`git push origin dev:main`). 이때 Windows·macOS 전체 CI가 한 번 돈다. `main`에 직접 커밋하지 않는다. 릴리스 태그는 이 CI가 통과한 커밋에만 붙인다.
- GitHub이 Mac 러너를 배정하지 못해 시작도 못 한 작업(단계가 하나도 없이 실패로 끝난 실행)은 `rerun-unassigned.yml`이 12번째 시도까지 다시 건다. 실제로 돌다가 실패한 작업은 다시 걸지 않으므로 그때는 원인을 고친다. 이 재실행은 테스트 실패가 아니므로 실패로 기록하지 않는다.
- `dev`에서 전체 CI를 돌리는 것은 사용자가 요청하거나 CI 자체를 고칠 때, 그리고 릴리스 전 반대편 OS 확인 때만이다(Actions의 `workflow_dispatch`). 릴리스할 변경을 Windows에서 돌려 보지 않았으면 버전을 올리기 전에 `gh workflow run windows.yml --ref dev`로 Windows 전체 CI(약 8분)를 돌려 통과를 확인한다. Mac 쪽은 `dev`의 macOS clippy 결과를 확인하는 것으로 하고, Mac 러너가 부족하므로 macOS 전체 CI는 `main`에서 한 번만 돌린다.
- 병합한 작업 브랜치는 로컬과 원격에서 바로 지운다. 원격에는 `main`과 `dev`, 진행 중인 작업 브랜치만 남긴다.
- 작업 브랜치에 미커밋 변경을 둔 채 다음 작업으로 넘어가지 않는다. 검증이 막히면 막힌 이유를 progress에 적고 커밋한다.

자율 진행:

- 맡은 작업은 구현·검증·커밋·`dev` 병합·푸시·병합한 브랜치 삭제·progress 갱신까지 묻지 않고 끝낸다. 중간 승인이나 "진행할까요"를 요구하지 않는다.
- 되돌릴 수 있는 선택은 코드와 문서를 근거로 직접 정하고, 정한 내용과 이유를 보고에 한 줄로 남긴다.
- 사용자에게 먼저 묻는 것: `main` 반영과 릴리스, 사용자 데이터나 내가 만들지 않은 파일의 삭제, 제품 범위·디자인·보안 기준의 변경, 비용이나 외부 계정이 필요한 일.
- 도구 권한에 막힌 일은 우회하지 않는다. 나머지를 끝낸 뒤 막힌 명령과 이유를 보고한다.

`Phase N 구현해` 요청:

- roadmap §4.0의 소번호 순서와 실제 코드를 확인해 첫 미완료 작업부터 진행한다. `Phase N.M`이면 그 소번호가 범위다.
- 소번호 하나의 완료를 Phase 완료로 보고하지 않는다. 허용된 남은 작업을 계속하고 작업마다 재승인을 요구하지 않는다.
- 선행 구현이 빠졌으면 범위와 이유를 알리고 처리한다. 요청하지 않은 후속 Phase로 확장하지 않는다.

## 어기면 안 되는 규칙

- 인증정보, 개인키, Passphrase를 코드·문서·로그에 기록하지 않는다.
- 미실행 검증을 성공으로 기록하지 않는다. 환경이 없어 남은 검증은 대기로 적고 독립적인 작업을 계속한다.
- Windows 결과나 macOS CI 결과를 Mac 실기기 결과로 대체하지 않는다. 실제 SSH 검증을 Mock으로 대체하지 않는다.
- 진행 상황과 결과는 한국어로 보고한다.

## 명령

```text
npm ci                                  의존성 설치
npm run dev                             브라우저 UI만 실행 (포트 1420, 백엔드 없음)
npm run tauri -- dev                    네이티브 앱 개발 실행

npm run typecheck | lint | format:check | build
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

Windows에서 `cargo`를 찾지 못하면 `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"`를 먼저 실행한다. macOS에서 `--workspace` 명령을 쓰려면 OpenSSL이 필요하다(`brew install openssl@3`).

OS별 게이트와 패키지:

```text
./scripts/verify-windows.ps1                       CI와 같은 Windows 게이트 전체 (-Only web|ui|rust로 한 부분만, -Native·-Package로 확장)
bash scripts/verify-macos.sh                       CI와 같은 macOS 게이트 전체 (--only web|ui|rust로 한 부분만, --native로 실제 앱 검사, --package로 .app 빌드 포함)
npm run tauri -- build --debug --no-bundle         프런트엔드를 내장한 검사용 실행 파일
npm run tauri -- build --bundles nsis              Windows 설치 패키지
npm run tauri -- build --bundles app              macOS 앱 (DMG는 이어서 bash scripts/build-dmg.sh)
```

단일 테스트:

```text
npx vitest run src/features/terminal/snippets.test.ts
npx vitest run src/features/games/survivor/engine.test.ts -t "테스트 이름 일부"
npx playwright test tests/ui/themes.spec.ts            최초 1회 npx playwright install chromium 필요(macOS는 chromium webkit)
cargo test -p dachsterm --lib --locked hostkeys        모듈명·테스트명으로 필터
```

실환경 검사(Docker의 Linux 컨테이너 엔진 필요. 호스트 OpenSSH 설정은 건드리지 않는다):

```text
npm run probe                  Phase 0 실증
npm run probe:engine           제품 엔진을 실제 OpenSSH로 검사(SSH·SFTP·터널·모니터링·에이전트·Git 등)
npm run test:native            앱 빌드 후 실제 앱 UI로 실제 SSH 접속
npm run probe:ftp              FTP/FTPS/CP949. Python 환경 .tools/ftp-fixture 필요(scripts/ftp-fixture-requirements.txt). --native는 실제 앱까지
npm run probe:ftp-hidden       목록에서 점 파일을 숨기는 실제 vsftpd로 덮어쓰기 방지 검사(Docker)
npm run probe:kube-forward     IX.4 포트 포워딩의 서버 프로세스·터널 정리를 실제 OpenSSH로. connect:fixture up 필요
node scripts/test-<기능>-native.mjs    실제 앱 개별 검사. npm run tauri -- build --debug --no-bundle이 먼저 필요
npm run connect:fixture -- <up|status|serial|down>    CG 검사 환경(HTTP·SOCKS5 프록시, 경유지, Telnet, X 서버, 가상 시리얼). serial은 macOS·socat 필요
npm run kube:fixture -- <클러스터> [up|down|status]    kind와 SSH 서버 검사 환경. WSL Ubuntu-24.04의 ~/.local/bin/kind 필요
npm run test:kube-detect       앱 빌드 후 KV.1 합격 시나리오. 위 환경을 자동으로 올리고 내린다(--keep로 유지)
```

같은 실행 파일을 빌드와 테스트가 동시에 쓰면 잠금 오류가 난다.

Docker는 검사하는 동안만 쓴다. 꺼져 있어서 켰으면 검사가 끝난 뒤 다시 끈다. `connect:fixture`와 `kube:fixture`를 올렸으면 같은 작업에서 내린다. 검사에 필요 없는 컨테이너와 kind 노드는 켜지 않고, 검사 때문에 멈춘 것이라도 사용자가 요청할 때만 다시 켠다.

`target/debug`가 20GB를 넘으면 `npm run tauri`와 OS별 게이트가 시작할 때 `scripts/trim-build-cache.mjs`로 오래된 빌드를 지운다. 한도는 `DACHSTERM_BUILD_CACHE_GB`로 바꾼다. `cargo`만 쓸 때는 정리되지 않으므로 이 스크립트를 직접 실행한다. `target/install-smoke-*`에 설치된 앱이 있을 수 있으니 `cargo clean`이나 `target` 통째 삭제는 하지 않는다.

## 아키텍처

Tauri 2 앱이다. React는 화면과 터미널 렌더링만 맡고, SSH 연결·채널·전송·터널·모니터링·파일·인증정보·DB는 Rust가 소유한다. 창이나 탭을 옮겨도 연결은 끊기지 않는다.

### 프런트엔드와 백엔드의 경계

- 모든 호출은 [src/lib/ipc.ts](src/lib/ipc.ts)의 `call<T>('명령', args)`를 거친다. Tauri 밖(`desktop === false`)에서는 거부되므로, Playwright UI 테스트는 백엔드 없이 동작하고 필요한 경우 `tests/ui/fixtures/`의 페이지로 컴포넌트를 띄운다.
- 명령 이름은 타입으로 검사되지 않는다. 등록 위치는 engineering-rules §5의 체크리스트를 따른다.
- 백엔드가 작성한 오류는 공용 번역 키를 사용한다. SSH 상태는 키와 인자를 전달하고, `Result<T, String>` 명령은 현재 표시 언어로 오류를 반환한다. `errorText`는 문자열과 `UserError`만 그대로 표시하고 다른 `Error`는 일반 문구로 바꾼다.

### 식별자와 터미널 데이터 흐름

- 저장된 프로필, 실행 중 연결, 탭(`tabId`), SFTP 작업, 터널은 서로 다른 ID를 쓴다. 재접속은 새 ID와 새 셸을 만들고 명령을 재실행하지 않는다.
- [session.ts](src/features/terminal/session.ts)의 `TerminalSession`이 xterm과 연결 수명을 함께 가진다. 백엔드 명령과 종류별 지원 기능은 [transport.ts](src/features/terminal/transport.ts)의 transport 객체(SSH·FTP, 로컬, 파드)가 정하고, 탭 종류는 `session.kind`로 판단한다. FTP 탭도 이 클래스를 쓰지만 터미널이 없어 xterm([terminalScreen.ts](src/features/terminal/terminalScreen.ts))을 만들지 않는다.
- 백엔드는 [ssh.rs](src-tauri/src/ssh.rs), [local.rs](src-tauri/src/local.rs), [kube/terminal.rs](src-tauri/src/kube/terminal.rs)로 나뉘어 있다. 출력은 세 구현이 공유하는 [terminal_output.rs](src-tauri/src/terminal_output.rs)가 32KiB까지 모아 프레임으로 보내고 xterm 렌더 완료 ACK를 받은 뒤 다음 프레임을 보낸다. 2KiB를 넘는 출력은 JSON이 아니라 원시 바이트로 간다([terminalFrame.ts](src/features/terminal/terminalFrame.ts)). ACK 검사와 크기 상한은 구현마다 다르므로 한쪽만 고치면 동작이 더 벌어진다.
- 창 분리는 [windows.rs](src-tauri/src/windows.rs)의 `Broker`가 처리한다. 최근 최대 2MiB를 새 창에 재생하고, 소유 창만 입력·resize·ACK를 보낼 수 있다.

### 저장과 인증정보

- 앱 데이터 폴더에 `sessions.sqlite3`, `known_hosts`, `edits/`, `recovery/`가 있다. 시작 시 인스턴스 잠금을 잡고 전송 큐와 편집 복구를 재개한다([lib.rs](src-tauri/src/lib.rs)).
- DB에는 비밀의 참조만 저장한다. 실제 값은 OS 저장소([credentials.rs](src-tauri/src/credentials.rs))나 마스터 암호 금고([vault.rs](src-tauri/src/vault.rs))에 둔다. 참조 정리는 journal로 재시도하므로 DB 실패 시 비밀이 먼저 사라지지 않는다.
- 저장 변경은 `AppState.mutation` 락으로 직렬화하고, 파괴적 변경 전에는 `maintenance::snapshot`으로 복구본을 남긴다.
- 세션 교환 형식은 [docs/session-transfer.md](docs/session-transfer.md)와 `docs/session-format*.schema.json`이 정본이다.

### 파일 전송

`transfer_queue.rs`가 SQLite에 영속되는 큐를 소유하고 SFTP·FTP를 모두 처리한다. 임시 파일 `.dachsterm-*` 이름 규약은 재시작 복구에 쓰이므로 임의로 바꾸지 않는다. FTP 관련 명령도 `workspace.rs`의 `sftp_*`, `transfer_*`로 들어온다.

### 테마

컴포넌트는 테마 ID로 분기하거나 색상을 직접 쓰지 않는다. `src/themes/`의 토큰 계약에서 CSS 변수, xterm, 차트 값이 파생된다. 새 테마는 정의 추가와 레지스트리 등록만으로 동작해야 한다(roadmap §2.3).

### 게임

`src/features/games/`는 lazy 로드되는 독립 영역으로 코드량이 가장 많다. 앱과의 접점은 카탈로그와 App의 서바이버 종료 정산 가드뿐이다. 단위 테스트 다수가 여기에 몰려 있으므로 테스트 수를 앱 핵심 기능의 커버리지로 해석하지 않는다.

### 이름과 실제가 다른 곳

| 이름 | 실제 |
|---|---|
| `windows.rs` | Windows OS가 아니라 터미널 창 분리 |
| `session_transfer.rs` | 파일 전송이 아니라 세션 설정 이관 |
| `sftp_list` | FTP/FTPS도 처리 |

### 수정에 주의할 외부 유래 코드

- `vendor/ssh-key`: RSA 검증을 ring으로 바꾼 패치본이다. 이유와 절차는 `vendor/ssh-key/DACHSTERM-PATCH.md`를 본다.
- `src-tauri/permissions/autogenerated/`: 빌드 생성물이므로 직접 수정하지 않는다.

## 문서 지도

| 문서 | 내용 |
|---|---|
| [docs/roadmap.md](docs/roadmap.md) | 범위·디자인·보안·완료 기준의 정본 |
| [docs/progress.md](docs/progress.md) | 현재 상태와 이어갈 위치의 정본 |
| [docs/engineering-rules.md](docs/engineering-rules.md) | 코드 작성과 검증 보고 규칙 |
| [docs/architecture-review.md](docs/architecture-review.md) | 구조 부채와 수정 순서 |
| [docs/verification/](docs/verification/) | 진행 중인 작업의 검증 기록과 macOS·릴리스 체크리스트 |
| `.agents/skills/` | 공용 스킬 정본. `.claude/skills/`는 이를 가리키는 포인터만 둔다 |
