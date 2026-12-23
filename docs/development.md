# DachsTerm 개발 가이드

개발 환경, 빌드, 검사 방법을 정리한다. 코드 작성 규칙은 [구현 규칙](engineering-rules.md), 알려진 구조 부채는 [아키텍처 리뷰](architecture-review.md)에 있다.

## 개발 환경

- Node 24 이상과 npm. `package-lock.json`으로 프런트엔드 버전을 고정한다.
- Rust 1.99.1. `rust-toolchain.toml`이 지정하며 설치는 [rustup](https://rustup.rs/)을 쓴다.
- Windows: Visual Studio C++ Build Tools, Windows SDK, WebView2.
- macOS: Xcode Command Line Tools, OpenSSL(`brew install openssl@3`). 실기기에서 확인한 것과 남은 것은 [macOS 준비 상태](verification/macos-readiness.md)에 있다.
- 실접속 검사: Docker의 Linux 컨테이너 엔진. 호스트 OpenSSH 서비스 설정은 바꾸지 않는다.

네이티브 요구 환경은 [Tauri 문서](https://v2.tauri.app/start/prerequisites/)를 참고한다. Windows에서 `cargo`를 찾지 못하면 먼저 PATH에 추가한다.

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
npm ci
npm run tauri -- dev
```

## 실행과 빌드

| 명령 | 결과 |
|---|---|
| `npm run dev` | 브라우저 UI만 실행(포트 1420, 백엔드 없음) |
| `npm run tauri -- dev` | 네이티브 앱 개발 실행 |
| `npm run tauri -- build --debug --no-bundle` | 프런트엔드를 내장한 검사용 실행 파일(`target/debug/dachsterm.exe`) |
| `npm run tauri -- build --bundles nsis` | Windows 실행 파일과 설치 파일(`target/release/bundle/nsis/DachsTerm_<버전>_x64-setup.exe`) |
| `npm run tauri -- build --bundles app` 뒤 `bash scripts/build-dmg.sh` | macOS 앱(ad hoc 서명. 배포 서명은 아래 "macOS 서명과 공증")과 설치 창 배치를 넣은 DMG(`target/release/bundle/dmg/`). DMG는 Finder 대신 `dmgbuild`(`.tools/dmgbuild`에 자동 설치)가 창 배치를 쓴다. 배경은 `node scripts/generate-dmg-background.mjs`(macOS)로 다시 그린다 |
| `npm run icons` | `src/assets/brand` 원본에서 앱 아이콘 재생성 |

macOS 배포본은 Developer ID로 서명하고 공증한다. 평소 빌드는 `tauri.macos.conf.json`의 ad hoc 서명(`"-"`)이고, 배포 빌드만 아래 환경 변수로 서명·공증한다. Windows 코드 서명은 하지 않는다(사용자 결정).

### macOS 서명과 공증

Apple Developer Program(개인, 팀 ID `G7SMGDV27G`)의 두 자격 증명을 쓴다. 둘 다 저장소, 문서, 로그에 두지 않는다.

- **Developer ID Application 인증서**: `Developer ID Application: TaeDong Kim (G7SMGDV27G)`(G2, 2027-12-23 만료). 개인 키는 Mac에서 만들어 로그인 키체인에 넣었고, CI에는 `.p12`로 준다. Apple은 개인 키를 보관하지 않으므로 `.p12`와 암호를 저장소 밖에 백업한다. 잃으면 인증서를 새로 발급한다.
- **App Store Connect API 키**(공증용): 팀 키 `DachsTerm`, 키 ID `4R5VKKT7YX`. Issuer ID는 App Store Connect → 사용자 및 액세스 → 통합에 있다. `.p8` 파일은 발급할 때 한 번만 받을 수 있다.

로컬에서 서명·공증 빌드:

```text
APPLE_SIGNING_IDENTITY="Developer ID Application: TaeDong Kim (G7SMGDV27G)"
APPLE_API_ISSUER=<Issuer ID>  APPLE_API_KEY=4R5VKKT7YX  APPLE_API_KEY_PATH=<.p8 경로>
npm run tauri -- build --bundles app
bash scripts/build-dmg.sh
```

Tauri CLI가 `.app`에 hardened runtime으로 서명하고 공증을 받아 티켓을 붙인다. `build-dmg.sh`가 그 앱으로 DMG를 만들고, DMG는 따로 서명·공증하고 티켓을 붙인다.

```text
codesign --sign "$APPLE_SIGNING_IDENTITY" --timestamp <DMG>
xcrun notarytool submit <DMG> --wait --key <.p8 경로> --key-id 4R5VKKT7YX --issuer <Issuer ID>
xcrun stapler staple <DMG>
```

확인: 앱은 `codesign --verify --deep --strict`, `spctl --assess --type execute`, DMG는 `spctl --assess --type open --context context:primary-signature`. 둘 다 `source=Notarized Developer ID`이고 `xcrun stapler validate`가 통과해야 한다. 공증은 보통 1분 안팎이다(계정의 첫 제출만 며칠 걸렸다).

CI(`release.yml`)는 저장소 시크릿 `APPLE_CERTIFICATE`(`.p12`의 base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_PRIVATE_KEY`(`.p8` 내용)를 쓰고, 빌드 뒤 `build-dmg.sh`로 DMG를 만들어 임시 키체인의 인증서로 서명하고, 공증과 위 확인을 실행한다. 시크릿이 하나라도 없으면 macOS 빌드가 실패한다.

### 앱 업데이트 배포

앱은 `tauri.conf.json`의 `plugins.updater.endpoints`(GitHub 최신 릴리스의 `latest.json`)에서 새 버전을 확인하고, 내려받은 파일을 `plugins.updater.pubkey`로 검증한 뒤 설치한다. 공개 키가 비어 있는 빌드는 업데이트를 확인하지 않는다.

업데이트 서명 키(minisign)는 OS 코드 서명과 별개다. 개인 키와 암호는 저장소, 문서, 로그, CI 출력에 두지 않는다. 키를 잃으면 이미 설치된 앱이 새 버전을 받을 수 없으므로 개인 키를 저장소 밖에 백업한다.

키를 바꿀 때는 새 공개 키를 `plugins.updater.pubkey`에 넣은 버전을 **이전 키로 서명해** 한 번 배포한 뒤 저장소 시크릿을 새 키로 바꾼다. 설치된 앱은 자기 안의 공개 키로만 검증하므로, 이 순서를 건너뛰면 이전 버전 사용자는 업데이트를 받지 못한다. 이전 키는 시크릿에만 있어도 CI 배포로 이 순서를 밟을 수 있다.

1. 최초 1회: `npx tauri signer generate -w <저장소 밖 경로>`로 키를 만들고, `.pub` 파일 내용을 `plugins.updater.pubkey`에 넣어 커밋한다. 개인 키 파일 내용과 암호를 저장소 시크릿 `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`로 등록한다(`gh secret set <이름>`은 값을 입력받으므로 명령줄과 기록에 남지 않는다).
2. 버전을 올리기 전에 반대편 OS를 확인한다. 릴리스할 변경을 Windows에서 돌려 보지 않았으면 `gh workflow run windows.yml --ref dev`로 Windows 전체 CI를 돌려 통과를 보고, `dev`의 macOS clippy가 성공인지 본다. 그런 다음 `package.json`, `src-tauri/Cargo.toml`, `tauri.conf.json`의 버전을 올려 `Raise the version to <버전>` 커밋으로 `main`에 반영한다. Mac 러너를 받지 못해 시작하지 못한 CI 작업은 `rerun-unassigned.yml`이 다시 건다. `requireSignedVersion`이 켜져 있어 서명에 기록된 버전과 `latest.json`의 버전이 다르면 설치하지 않는다.
3. 주석 태그를 푸시한다: `git tag -a v<버전> -m "<릴리스 노트>"`, `git push origin v<버전>`. 태그 메시지가 앱 업데이트 화면과 릴리스 페이지의 노트가 된다.
4. `release.yml`이 태그와 세 매니페스트의 버전이 같은지 확인하고, Windows·macOS에서 설치 파일과 서명된 업데이트 파일을 빌드해 `latest.json`과 함께 **초안 릴리스**로 올린다. 초안은 `releases/latest`에 잡히지 않는다.
5. 초안의 파일을 내려받아 설치를 확인한 뒤 공개한다(`gh release edit v<버전> --draft=false && gh workflow run releases.yml --repo bananapanya/bananapanya.com`). 공개하는 순간 자동 확인을 켠 앱이 업데이트를 받기 시작한다. 뒤의 명령은 사이트의 다운로드 페이지를 바로 갱신한다. 빠뜨리면 하루에 한 번 하는 확인 때 바뀐다.

릴리스 단계(`release.yml`, `scripts/build-dmg.sh`, 서명·공증)를 바꿨으면 태그 전에 리허설한다: `gh workflow run release.yml --ref <브랜치>`. 태그 확인과 초안 릴리스만 건너뛰고 같은 빌드·서명·공증을 돌려 결과를 실행의 아티팩트로 남긴다. 브랜치의 버전은 그대로 둔다.

CI를 쓸 수 없을 때는 같은 일을 손으로 한다. 각 OS에서 서명 키를 환경 변수로 주고 업데이트 파일을 함께 빌드한 뒤 모은다.

```text
TAURI_SIGNING_PRIVATE_KEY=<키 파일 경로 또는 내용>  TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<암호>
npm run tauri -- build --bundles app --config src-tauri/tauri.release.conf.json        macOS (DMG는 bash scripts/build-dmg.sh)
npm run tauri -- build --bundles nsis --config src-tauri/tauri.release.conf.json       Windows
node scripts/update-release.mjs collect --out release
```

두 OS의 `release/` 내용을 한 폴더에 모아 `node scripts/update-release.mjs manifest --out release --notes <릴리스 노트 파일>`로 `latest.json`을 만들고, `v<버전>` 릴리스에 설치 파일(DMG, NSIS)과 `release/`의 업데이트 파일·`latest.json`을 올린다. 초안이나 사전 릴리스는 `releases/latest`에 잡히지 않는다.

서명 없는 앱의 동작: macOS에서 업데이트로 받은 번들은 격리 속성(`com.apple.quarantine`)이 붙지 않아 Gatekeeper 확인 없이 다시 시작했다. 브라우저로 받은 DMG의 첫 실행 확인과 Windows NSIS 업데이트(SmartScreen 포함)는 아직 확인하지 않았다. 결과와 남은 확인은 [업데이트 검증 기록](verification/app-updates.md)에 있다.

## 자동 검사

`./scripts/verify-windows.ps1`이 CI와 같은 검사 전체를 실행한다. `-Native`는 실제 앱 검사를, `-Package`는 설치 파일 생성과 설치 검사를, `-RequireSigned`는 서명 확인을 추가한다. 미해결 Cargo 보안 감사는 이 게이트를 실패시킨다.

보안 감사는 `node scripts/audit-npm.mjs`(npm)와 `node scripts/audit-dependencies.mjs`(Windows·macOS 출시 대상의 Rust 그래프)가 맡고, 보고된 공지를 모두 실패로 처리한다. 고친 버전이 없는 공지만 `scripts/audit-exceptions.json`의 `npm`·`cargo` 목록에 ID, 패키지, 사유, 재검토 날짜(`review`)를 적어 예외로 둘 수 있다. 허용 범위는 좁다.

- npm: 개발 도구에만 쓰이는 공지. 출시 의존성(`npm audit --omit=dev`)에 잡힌 공지는 넘기지 않는다.
- Rust: 관리 중단(`unmaintained`) 알림. 취약점과 `unsound`는 넘기지 않는다.

재검토 날짜가 지났거나 더 이상 보고되지 않는 예외도 게이트를 실패시킨다. 고친 버전이나 대체 라이브러리가 나오면 의존성을 바꾸고 예외를 지운다. 결과는 `target/verification/npm-audit.json`, `dependency-audit.json`에 남는다.

개별 명령은 다음과 같다.

```text
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npx playwright install chromium    최초 1회
npm run test:ui
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

단일 테스트는 다음처럼 실행한다.

```text
npx vitest run src/features/terminal/snippets.test.ts
npx playwright test tests/ui/themes.spec.ts
cargo test -p dachsterm --lib --locked hostkeys
```

## 실환경 검사

| 명령 | 검사 내용 |
|---|---|
| `npm run probe` | 전용 OpenSSH 컨테이너로 인증, 호스트키, PTY 기반 동작 실증 |
| `npm run probe:engine` | 제품 엔진을 실제 OpenSSH로 검사(SSH·SFTP·터널·모니터링·에이전트·Git 등) |
| `npm run test:native` | 앱을 빌드하고 실제 앱 UI로 실제 SSH에 접속 |
| `node scripts/run-engine-probe.mjs --native --reuse-build --agent-only` | 빌드를 재사용해 첨부, 서버 포트, tmux 검사까지만 실행. Windows에서는 서버 포트 단계에서 기본 브라우저 탭이 하나 열린다 |
| `npm run probe:ftp` | FTP, FTPS, CP949 |
| `node scripts/run-ftp.mjs --reuse-build --native-only` | 빌드를 재사용한 FTP 네이티브 검사 |
| `node scripts/test-<기능>-native.mjs` | 개별 네이티브 검사. `npm run tauri -- build --debug --no-bundle`이 먼저 필요 |
| `scripts/test-installer.ps1` | Windows 설치, 실행, 정상 종료, 제거. 기존 DachsTerm 설치가 있으면 중단 |

같은 EXE를 빌드와 테스트가 동시에 쓰면 잠금 오류가 난다.

### OpenSSH 실증(`npm run probe`)

Rust 실증기를 빌드하고 전용 Debian OpenSSH 컨테이너를 만든다. 호스트에는 `127.0.0.1`의 임의 포트만 공개한다. 비밀번호, 개인키, Passphrase는 실행마다 생성해 컨테이너 tmpfs와 검사 프로세스의 메모리·환경으로만 전달하며, 빌드 스크립트나 프런트엔드에는 전달하지 않는다. 호스트키는 Docker 제어 경로로 얻은 공개키와 대조하고, 잘못된 키의 거부를 따로 확인한다. 제품의 최초 신뢰 확인이나 `known_hosts` UI를 구현한 것은 아니다.

### 제품 엔진 검사(`npm run probe:engine`)

앱이 쓰는 `src-tauri/src/ssh.rs`와 저장소를 직접 검증한다.

- **인증**: 비밀번호, RSA SHA-2(일반·암호화 OpenSSH, PEM, 암호화 PKCS8), agent, 키+PAM MFA, 일반·암호화 Ed25519
- **호스트키**: 거부, 변경, 폐기
- **연결**: 5개 동시 연결, PTY, UTF-8, resize, 흐름 제어, 취소, 재접속, 실제 OS 저장소
- **파일**: SFTP 바이너리·한글·공백 왕복, 권한, 외부 편집 충돌과 원자적 교체, CP949 변환, 128MiB 업로드 중 취소
- **기타**: Local·Remote·SOCKS5 왕복, Linux 지표

개인키 파일 읽기는 실행 중 만든 임시 디렉터리에서 검증하고 종료 시 삭제한다.

### 네이티브 UI 검사(`npm run test:native`)

내장 자산 앱을 빌드한 뒤 같은 OpenSSH에 WebView2 UI로 접속한다. 테스트 데이터와 WebView 프로필은 임시 디렉터리로 분리한다. 디버그 빌드에서만 `DACHSTERM_TEST_DATA_DIR`와 `DACHSTERM_TEST_CDP_PORT`를 지원하고 릴리스 빌드는 무시한다. 스크린샷은 `test-results-native/`에 생성된다. 한글은 xterm composition 이벤트를 자동으로 재현하며, 실제 Windows IME 키 조합 검증과는 다르다.

### FTP 검사

Python 가상환경에 `scripts/ftp-fixture-requirements.txt`를 설치한 뒤 실행한다. Windows 기본 경로는 `.tools/ftp-fixture/Scripts/python.exe`이고 `DACHSTERM_FTP_PYTHON`으로 바꿀 수 있다. 실행마다 임시 자격 증명, CA, loopback 서버를 만들고 종료 후 제거한다. 네이티브 검사는 디버그 앱 빌드가 먼저 필요하다.

### 남은 컨테이너 정리

검사가 끝나면 컨테이너와 테스트 파일·키를 삭제한다. 프로세스 강제 종료로 남았는지 확인하려면 다음을 실행하고, 남은 전용 컨테이너만 개별 ID로 정리한다. 다른 컨테이너나 볼륨은 삭제하지 않는다.

```text
docker ps -a --filter label=app.dachsterm.purpose=phase0-probe
docker ps -a --filter label=app.dachsterm.purpose=engine-probe
```

## 테마 구조

새 테마는 정의 추가와 레지스트리 등록만으로 동작해야 한다.

| 위치 | 역할 |
|---|---|
| `src/themes/contract.ts` | 타입 계약. 필수 토큰 누락은 TypeScript 오류 |
| `src/themes/presets/light.ts` | 기본 크림색 테마 |
| `src/themes/presets/` | 나머지 테마 정의. `create.ts`가 팔레트에서 전체 토큰을 만든다 |
| `src/themes/registry.ts` | 제공 테마와 기본값 조회 |
| `src/themes/adapters/` | CSS 변수, xterm.js, 편집기, 에이전트 모니터 변환 |
| `src/themes/store.ts`, `useTheme.ts` | 저장, 창 동기화, 기본값 복귀 |
| `src/themes/ThemePicker.tsx` | 키보드로 선택할 수 있는 미리보기 카드 |

모든 테마의 일반 글자 4.5:1, 포커스·입력 경계 3:1과 ANSI 대비를 테스트한다. 다크 테마의 ANSI black은 TUI 배경 위 검은 글자 용도로 유지한다.

## 설계와 검증 기록

- **범위와 현재 상태**: [roadmap.md](roadmap.md), [progress.md](progress.md)
- **설계**: [docs/adr/](adr/), [에이전트 채팅](design/agent-chat.md), [UI 일관성 기준](design/ui-consistency.md)
- **구조 부채**: [architecture-review.md](architecture-review.md)
- **세션 교환 형식**: [session-transfer.md](session-transfer.md), [session-format.schema.json](session-format.schema.json)
- **macOS**: [준비 상태](verification/macos-readiness.md), [실기기 검증 절차](verification/macos-checklist.md)
- **릴리스**: [Windows 수동 검증 체크리스트](verification/windows-release-checklist.md), [앱 업데이트](verification/app-updates.md)
- **네이티브 검사 불안정 원인**: [native-test-flakiness.md](verification/native-test-flakiness.md)
- **제3자 고지**: [licenses/README.md](../licenses/README.md)

완료된 작업의 단계별 검증 기록은 git 이력에 있다.

## 명명

제품명은 **DachsTerm**, 마스코트는 **Dachs**다. 패키지는 `dachsterm`, Windows 실행 파일은 `dachsterm.exe`, 앱 ID는 `com.bananapanya.dachsterm`이다. OS 보안 저장소 서비스명은 저장된 비밀번호를 계속 읽도록 0.5.8까지의 앱 ID인 `app.dachsterm.desktop`을 유지한다. 이전 이름으로 만든 개발 데이터는 이전하거나 호환하지 않고, 자동 삭제하지도 않는다.
