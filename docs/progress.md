# DachsTerm 진행 현황

- 마지막 갱신: 2026-12-02

현재 상태와 남은 작업만 둔다. 지난 작업 경과는 git 이력에서 찾는다. Mac 항목의 정본은 [macos-readiness](verification/macos-readiness.md)와 [Mac 체크리스트](verification/macos-checklist.md)다.

## 현재 상태

- **베타 단계.** 계획한 기능 ID는 AC 일부, IX.9(브랜치에서 진행 중)를 빼고 모두 구현돼 `dev`에 병합됐다. 상용 안정판 승인은 하지 않았다.
- **Windows**: 기능별 자동 게이트, 실제 앱(WebView2) 검사, 실제 OpenSSH·FTP/FTPS·kind 환경 검사로 검증했다. 물리 IME, OS 파일 창·드롭, 절전·장시간, 일부 장비·외부 프로그램 확인이 남았다. 최근 Windows 산출물은 UI.1 release ZIP이다.
- **macOS**: 자동 게이트(`verify-macos.sh --package`)는 통과 기록이 있다. 실기기 결과는 일부뿐이다(CG 패키지 앱, CG.6 업데이트 설치, KV.9·KV.11~KV.13 패키지 앱, AC.3 Codex 채팅, `Cmd+W`, M.16 자동 키 이벤트, M.32 터미널 한글 입력, 실제 앱 조작 2차). 나머지는 M.* 대기다.
- **배포**: Apache-2.0. 최신 공개 릴리스는 `v0.5.3`(2026-11-30, `release.yml` run 46338076040)이다. 업데이트 서명 키를 교체했다. 첫 키(`8DA0581BD1E94937`)의 원본 파일을 찾지 못해, 새 공개 키(`CE39E478A7CBC83F`)를 담은 0.5.3을 시크릿의 이전 키로 서명해 공개했고(두 플랫폼 서명이 이전 키로 검증되고 Mac 실행 파일에 새 공개 키만 있음을 확인), 그 뒤 저장소 시크릿 `TAURI_SIGNING_PRIVATE_KEY`·`_PASSWORD`를 새 키로 바꿨다. 새 키 원본은 Mac의 `~/.dachsterm-signing/`에 있다. 0.5.4부터 새 키로 서명된다(아직 CI로 확인하지 않음). macOS 앱·DMG는 Developer ID 서명·공증본이다(5.3). 포터블 ZIP은 앱 안 업데이트가 설치 폴더에만 설치하므로 넣지 않는다(사용자 결정). Windows OS 코드 서명은 하지 않는다(사용자 결정). Windows 무료 서명(SignPath)은 포트 확인 도구가 "포트 스캐너 금지" 조건에 걸릴 수 있어 보류했다.
- **게이트**: `probe:phase1`은 `4c6e6bf`(macOS, Docker)에서 끝까지 통과했다. 이전에 Git 자격 증명의 LFS 단계에서 나던 실패는 재현되지 않았고 원인은 조사하지 않았다. `main` CI는 `4b81c56`에서 Windows(46335850250)·macOS(46335850242) 모두 통과했다. 그 전 `73c3203`은 새로 공개된 RustSec 3건(cookie, curve25519-dalek, url)으로 의존성 감사가 실패해 패치 버전으로 올렸다. `file-tab.spec.ts` 미리보기 테스트는 macOS에서 가끔 5초 제한을 넘기는 불안정 테스트로 남아 있다. `dev`의 최근 전체 게이트는 IX.8·FX.5까지 병합한 `0316d2f`의 `verify-macos.sh`(macOS) 통과다: vitest 1,704, Playwright 754, cargo test 929, 감사 3종(npm·의존성·고지). 그 뒤 `dev`에는 문서만 더했다. 전체 `probe:phase1`은 `f2e0941`(macOS, Docker)에서 `PASS` 74줄로 통과했다. `--package`는 이 묶음에서 돌리지 않았다. 앞선 `0e23a63` 실행에서 `audit-npm.mjs`가 새로 공개된 권고(`GHSA-ghv9-86vm-4v8m`, eslint가 쓰는 cross-spawn 7.0.6)로 실패해 잠금 파일에서 7.1.2로 올렸다. IX·FX 묶음은 `main`에 올리지 않아 CI 결과가 없다. 2026-12-02에 Windows에서 따로 진행한 I18N.1·I18N.2·SM.1·G.9(7커밋)와 IX·FX 묶음을 `dev`에서 합쳤다(충돌 49개 파일). 합친 트리에서 Windows로 typecheck·lint·format, vitest 166파일 1,728, Playwright 759(755 통과 뒤 실패 4건은 fixture·기대값을 고쳐 그 4건만 재실행 통과), clippy, `cargo test --workspace`(lib 885 통과, 10 ignored)를 돌렸다. 앱 빌드와 실제 앱·macOS 컴파일(`local.rs`의 Windows 밖 분기 포함)은 확인하지 않았다. 합친 뒤 IX·FX 화면의 문구는 영어로 바뀌지 않는다(I18N.3).

## 남은 작업

| ID | 내용 | 필요한 것 / 막힌 이유 |
|---|---|---|
| CG.6 | Windows NSIS 실제 업데이트와 `cfg(windows)` 설치 경로(설치 전 세션 정리). Mac 0.5.1(ad hoc) → 0.5.3(Developer ID) 실제 업데이트와 설치 경로의 세션 정리, 이전 Keychain 항목 접근, 관리자 권한 위치 설치. 다음 릴리스(0.5.4)가 새 키로 서명되고 0.5.3이 그것을 받는지 | Windows PC, Mac 실기기, 다음 릴리스. [app-updates](verification/app-updates.md)의 "남은 확인" |
| 후원 | 저장소 Sponsor 버튼(`.github/FUNDING.yml`), README 후원 절, 설정 → 업데이트의 "후원 페이지 열기"(기존 `url_open`으로 `github.com/sponsors/splatoon-git`)를 `dev`에 넣었다. Playwright 630 통과. 실제 앱에서 브라우저가 열리는지는 확인하지 않았다. GitHub Sponsors 프로필은 2026-11-30 신청해 GitHub 승인 대기 중이라 `main`에 올리지 않았다 | 승인 뒤 `main` 반영과 다음 릴리스(0.5.4, 새 업데이트 키 서명 확인 포함) |
| 5.3 | Mac Developer ID 서명·공증: `v0.5.2` 릴리스 CI에서 앱 공증 `Accepted`, DMG 공증·티켓, `codesign`·`spctl`·`stapler` 확인 통과. 공개 전 초안의 DMG(격리 속성 부여)·DMG 안 앱·업데이트 파일 안 앱 모두 `spctl` `source=Notarized Developer ID`, `stapler validate` 통과. 사람이 Chrome으로 받은 0.5.3 DMG에서 `/Applications`로 옮겨 실행했다(2026-11-30). 격리 속성(`com.apple.quarantine`, Chrome)이 있는 상태로 Gatekeeper 평가를 거쳐 실행됐고 `spctl` `source=Notarized Developer ID`. "확인 없이 열기"를 거치지 않았다(사용자 "되네"). 첫 실행 창의 정확한 문구는 기록하지 않았다. 남은 것: 서명 앱의 M.29(Keychain 창) 재확인 | Mac 실기기 |
| 5.2 (M.*) | Mac 실기기 전체 | MacBook에서 `mac-verify`. 항목은 macos-readiness의 M.1~M.45 |
| 5.1 | 장애·장시간 측정: `blip`·`blackhole`·`suspend-drop`·`quit-graceful`·`quit-kill`, 연결 반복 150회, 2GiB 다운로드, 60분 장시간, 실제 OS 절전·네트워크 전환, 실제 앱 대량 출력 | Docker 데몬 정상 응답(지난 실행에서 무응답) |
| 5.1 | 사람 조작: Windows 물리 IME(조합·받침·vim·탭 전환·resize, M.32 한글 처리기가 조합에 끼어들지 않는지), OS 파일 선택·드롭, GUI 편집기 왕복, Windows 수동 체크리스트 M1~M10 | 사람 확인. [Windows 체크리스트](verification/windows-release-checklist.md) |
| M.9 | Mac 앱 검사 통로: 디버그 빌드에서만 여는 통로로 보이지 않는 창의 실제 앱을 검사해, 사람의 키보드·마우스와 충돌하지 않고 여러 개를 함께 돌린다. 단계 1(통로·투명 창)·2(Playwright 모양 페이지) 완료: `npm run test:mac-channel`, `npm run test:mac-page` 통과([실측·설계](verification/mac-test-channel.md)) | 단계 3 대기: 기존 `*-native.mjs`를 Mac에서 돌게 이식(실행 파일 이름, `tauri.localhost` 주소, CDP 세션 사용부), SSH 탭 독립 창 페이지 확인, `verify-macos.sh`·npm 스크립트 연결. Windows 빌드·`cargo test`는 병합 뒤 결과를 본다 |
| T5 | `test:native` 분할 단계 실패 1건 원인 미확인. FTPS `enter directory` 실패는 이후 재현되지 않았으나 고친 것은 아니다 | [native-test-flakiness](verification/native-test-flakiness.md) |
| U4 후반 | 코드 정리 완료·`dev` 병합: FTP 탭은 xterm을 만들지 않고(`terminalScreen.ts`, `capabilities().terminal`), `session.ts` 밖의 종류 추론은 `session.kind`와 `localTargetOf`(`sessionKind.ts`)로 바꿨다. 터널 창의 서버 포트 보기가 파드 탭을 SSH 연결로 쓰던 결함도 고쳤다. FTP transport의 손 훅·Git 도우미·프로그램 안내는 꺼졌다. typecheck·lint·format, 관련 vitest, Playwright 10개 spec 115 통과(병합 전 브랜치). 범위 밖에서 본 것: `SessionBadges.tsx`가 `profile.protocol === 'ftp'`로만 판단해 FTPS 세션에 터미널 아이콘이 붙는다 | `probe:phase1`, Windows `test:native`·실제 앱에서 SSH·로컬·파드·FTP 탭 확인(Docker) |
| S.7 | 수정·`dev` 병합: `session-bind`의 서명을 검증하고, 로그인 요청의 세션 ID가 검증된 바인딩과 같을 때만 카드에 호스트키를 보낸다(검증 전에는 행을 숨김). 서명이 틀린 바인딩, 이미 다른 키에 묶인 세션, 16개를 넘는 바인딩은 FAILURE로 답한다. `cargo test agent` 34, clippy·fmt, `agent-sign.spec` 9 통과(병합 전 브랜치) | 실제 OpenSSH 클라이언트의 `session-bind` 왕복(Docker), Windows·Mac 실제 앱 |
| S.1~S.12 | 보안 점검 수정분의 Windows 게이트·실제 앱 확인 | Windows 실행 |
| AC.3·AC.4·AC.9 나머지 | AC.3: SSH 서버 Codex, 샌드박스 실패 안내, Windows `codex.cmd` 실행·종료 정리. AC.4: 독립 창, OS 알림. AC.9: 재시작 후 목록·이어가기·터미널로 열기·로그 상한·서버에 남은 실행기 정리 | 미구현 |
| AC.6~AC.8, AC.10, AC.11 | 전역 설정·모델 목록, 실행 그래프, 터미널 탭 서브 표시, 문서·회귀, SSH 키·Git 자격 증명 | 미구현. [설계안](design/agent-chat.md) |
| AC | 구현분의 실제 앱 왕복·승인·재접속, Windows 네이티브 검사(`test-chat-native.mjs` 없음) | Mac 실기기, 검사 작성. [검증 기록](verification/agent-chat.md) |
| IX | IX.1(동작 목록 `actionCatalog.ts`, 넘겨주기 `lib/handoff.ts`·`useHandoffRouter.ts`, `runShortcut` 분리), IX.2(명령 팔레트 `Ctrl/Cmd+Shift+P`), IX.3(활동 목록 `lib/activity.ts`·`ActivityList.tsx`·`useActivitySources.ts`. 알림 세 곳을 `reportActivity`로 통합, 채팅·전송·터널·업데이트 출처 추가, 터널 종료 이유 `ended`) 구현·`dev` 병합. IX.3은 macOS에서 typecheck·lint·format·build·vitest 1505·cargo test 782 통과, Playwright 643 중 640(실패 3건은 load average 196에서의 시간 초과로, 단독 재실행 통과). IX.2는 Mac 실제 앱(`tauri dev`)에서 사람 확인(M.30). IX.0은 (3)·(4) 통과, (2) 설계 확정, (1) 코드 조사만. [검증 기록](verification/integration.md) IX.7(SSH 키를 세션에 등록: 키 만들기 결과의 `세션에 등록…`, `features/keyInstall/`, `key_install.rs`·`ssh_key_install`) 완료(설계안 §9의 자동 검사와 실환경 확인 통과). IX.3 병합 뒤 macOS에서 typecheck·lint·format·vitest 1511·Playwright 647·clippy·cargo test 791, 실제 OpenSSH로 추가·중복·Passphrase·시험 접속·전환 뒤 접속 통과(전체 `probe:phase1`도 `dev` `e80e371`에서 통과). Mac 패키지 앱에서 등록·시험 접속·전환·접속을 손쉬운 사용으로 조작해 확인했고(M.33 일부 확인), 그때 찾은 결함 3건(암호화 키 주석 누락, 서버 질문 카드 가로 넘침, 세션 행 `Enter`가 인증 창을 빈 값으로 제출)을 고쳤다. IX.4(쿠버네티스 포트 포워딩: `kube/port_forward.rs`·`forward_ports.rs`, `usePortForwards.ts`·`PortForwardDialog.tsx`·`OpenPorts.tsx`) 구현·`dev` 병합. IX.4는 macOS에서 Rust 794·vitest 1487·Playwright 644(1건 부하 시간 초과 뒤 재실행 통과) 통과(IX.3 병합 전 트리), 실제 OpenSSH(dash)와 제품 russh 경로로 닫기·kubectl 먼저 종료·거부·연결 끊김 때 서버 프로세스와 터널이 정리됨을 확인(`npm run probe:kube-forward`, kubectl은 대역, 병합한 `dev`에서도 통과). kind의 실제 kubectl 1.37로 포트 조회·서비스 열기와 HTTP·닫기·거부 3종·파드 삭제·연결 끊김 통과(`npm run test:kube-forward`). 파드를 지워도 kubectl은 다음 연결이 실패할 때까지 끝나지 않아 그동안 열린 포트로 남는다(설계안 §3·사용자 안내에 적음). IX.0 래퍼는 kubectl이 먼저 끝나면 채널이 닫히지 않아 보강했다. IX.6(넘겨주기: 포트 개통 행의 `경로 추적으로 보기`·`이 포트를 내 PC로 열기`, 연결 트리의 `포트 개통 확인…`, 인그레스 호스트의 `서비스 연결로 보기`. 받은 쪽은 값만 채우고 실행은 사용자가 누르며, 기존 `서비스 연결로 보기`의 자동 점검도 없앴다) 구현·`dev` 병합: vitest 1,579·Playwright 681 통과(병합 전 브랜치), Rust 변경 없음. 임시 터널은 그 세션의 연결된 터미널 탭 연결을 쓴다(도구 탭의 연결은 쓰지 않으면 닫혀서. [설계안](design/integration.md) §5.1). IX.5(에이전트에게 묻기: 쿠버네티스 문제 행·문제 파드·원인 보기·파드 로그·로그 검색 결과의 `에이전트에게 묻기…`, 터미널 실패 표시 막대의 메뉴, 탭 헤더의 `선택 영역을 채팅에 넣기`. 넘겨주기 `askAgent`, 초안 정리 `lib/agentDraft.ts`(제어·방향 문자 제거, 닫을 수 없는 코드 블록, 16KiB에서 뒤쪽 유지), 열린 채팅 고르기 `app/useAskAgent.tsx`. 초안은 입력창에 붙고 전송은 사용자가 한다) 구현·`dev` 병합: vitest 1,665·Playwright 21개 spec 199 통과(병합 전 브랜치), Rust 변경 없음. IX.8(서버 범위: 팔레트의 `이 서버 · <세션 이름>` 묶음 일곱 항목 `app/serverItems.ts`, 범위 계산 `app/serverScope.ts`, 연결 트리 세션 행의 열린 탭·채팅·터널 수 표시 `SessionBadges.tsx`·`runningTunnels.ts`, 채팅 `현재 탭 따라가기`와 네트워크 도구 출발지의 기본값. 설계안 §6.1을 먼저 보강했다) 구현·`dev` 병합: vitest 1,699·Playwright 748 통과(병합 전 브랜치), Rust 변경 없음. | IX.9 진행 중: 브랜치 `feat/ix9-workspaces`(원격에 푸시, 작업 폴더 `../dachsterm-ix9`, `dev`에 병합하지 않음). 설계안 §6.2를 보강했고 사용자 결정 4개(§8의 9~12: 열 때 열린 탭을 닫지 않음, 터널은 확인 창에 체크한 채로, 채팅은 체크를 끈 채로, 탭이 없는 위치의 이름 붙인 폴더는 막음)를 확정했다. 세 덩어리 중 첫째(저장소·IPC·배치·창·인증 대기열)를 대부분 썼고 시험과 Playwright가 남았으며, 둘째(채팅·터널)와 셋째(이름 붙인 폴더)는 시작하지 않았다. 멈춘 커밋의 lint·typecheck·vitest 1,712는 통과, build·Playwright·clippy·cargo test는 돌리지 않았다. 상태와 이어서 할 순서는 그 브랜치의 `docs/verification/integration.md` `## IX.9 검증` 절에 있다. IX.10 문서 완료(2026-12-02): 사용 안내서에 명령 팔레트, 이 서버 묶음과 열린 것 표시, 활동 목록, 언어, 에이전트 채팅, 에이전트에게 묻기, 도구 넘겨주기, SSH 키 세션 등록을 넣고 단축키 표(서버 관리, 에이전트 채팅, 글꼴 크기, macOS `⌘W`)와 설정 분류를 보강했다. README 기능 목록·지원 범위 표와 설계안 상태 문장도 고쳤다. 문서 안 링크와 줄바꿈만 확인했고 앱으로 확인하지 않았다. IX.10에 남은 것: 작업 공간 안내(IX.9 병합 뒤), AC.6 이후 채팅 기능 안내, 안내서 언어 절의 IX.7 Windows·경유지·OTP·Keychain 회귀. 문서를 쓰며 찾은 차이: 에이전트 채팅 설계안 §3은 `claude` 기본 모드를 `--permission-mode manual`로 적었지만 코드는 `--permission-prompt-tool stdio --allow-dangerously-skip-permissions`로 시작한다. 채팅 권한 모드 안내 문구가 아직 없는 AC.11(서명·Git 인증 승인)을 말한다. 활동의 OS 알림을 눌러도 그 위치로 가지 않는다(처리 코드 없음, IX.0 (1)). IX.6 검증 대기: Mac 실제 앱(M.38), Windows 네이티브 검사(`test:port-tools`·`test:service-tools`의 고친 단계와 새 단계 `tool-handoff-stages.mjs`, 실행 안 함), 실제 SSH 서버를 거친 임시 터널. IX.5 검증 대기: 로그인된 CLI 에이전트가 있는 서버로 Mac 실제 앱(M.42), Windows 실제 앱. IX.8 검증 대기: Mac 실제 앱(M.44, 터널 표시가 여는 터널 창은 자동 검사로 확인하지 못함), Windows 실제 앱. IX.8 중 본 범위 밖 결함(미수정): 연결 트리 `채팅으로 열기…`가 연결된 터미널의 연결을 함께 쓰지 않음, 팔레트의 일반 `변경 검토`가 연결이 끊겼을 때도 활성으로 보이고 눌러도 아무 일이 없음. IX.0(1) 두 OS 알림 클릭(클릭으로 탭 이동은 미구현), (2) systemd 서버(russh 채널 닫기는 IX.4에서 확인), (3) 실제 앱·한글 조합, (4) Windows 서버는 실기기 대기. IX.3은 Mac 패키지 앱에서 활동 표시·이동·독립 창 전달·실제 전송·터널을 확인했고(M.31 일부 확인), 그때 찾은 독립 창 탭·전송 항목 결함을 고쳤다. Mac OS 알림이 오전에 뜨지 않았으나 macOS 허용 뒤로는 뜬다(M.36 원인 미확정). 설정 → 터미널 → 알림에 macOS 허용 상태 안내와 요청·설정 열기 버튼을 더했다. 하이라이트·쿠버네티스·채팅·업데이트 출처와 IX.1~IX.3의 Windows 실행 미확인. 독립 창 재생에 셸 훅 명령이 보이는 문제와 독립 창 파일 목록 미갱신은 IX 밖의 미수정 결함([검증 기록](verification/integration.md#ix3-검증)). IX.7의 Windows 앱 등록 흐름, Mac 사람 직접 조작(M.33), 경유지·OTP 서버, Keychain에 Passphrase를 저장하는 전환은 IX.7 완료 기준 밖이라 IX.10 회귀에서 본다. IX.4는 systemd 서버·실제 앱(M.34)·Windows 미확인. |
| FX | 파일 탐색(주소줄, 폴더에서 터미널·편집기 열기, 키보드 이동, 이름·내용 찾기, 압축 탐색). roadmap §6.16과 [설계안](design/file-explorer.md). 작업 공간별 폴더는 IX.9 설계([기능 통합 설계안](design/integration.md) §6.2)에 더했다. FX.0 실측을 Mac에서 마치고 설계안 §3·§5.2·§6을 고쳤다([검증 기록](verification/file-explorer.md)): 후보 크레이트 macOS 빌드·감사 게이트 통과, 실행 파일 +1.2MB. 이 저장소 검색은 기본 0.1초 안·무시 미적용 내용 약 10초. 서버 출력 없는 `grep`은 채널을 닫아도 남아 EOF 래퍼 필수, BusyBox는 `grep -Z`·이진 건너뛰기 없음. fish에서 `posixQuote`가 연속·끝 역슬래시를 바꿔 `cd` 실패(DX.7 `startLine`·`remote_exec::quote`도 해당). macOS ZIP은 UTF-8 이름에 표시가 없어 이름 판정 순서를 바꿈. FX.1 주소줄(`AddressBar.tsx`, 조각 이동·접기, 편집과 후보·`Tab`, `~`·따옴표·`file://`·드라이브·UNC·WSL 경로, 파일 경로는 폴더로 가서 선택·미리보기, 최근 폴더, 경로 복사·터미널용 복사, `Ctrl/Cmd+L`, 팔레트 `경로로 이동…`) 구현: macOS에서 `verify-macos.sh --package`의 모든 단계 통과(vitest 1,566, Playwright 665, cargo test 806, `.app`. `cargo`가 `PATH`에 없어 Rust 단계는 고정 도구 모음으로 따로 실행), 주소줄 UI 시험 12개는 WebKit에서도 통과([검증 기록](verification/file-explorer.md#fx1-주소줄)). FX.2 폴더에서 넘어가기(`여기서 터미널 열기`: 이 PC·WSL은 `local_open`의 `folder`와 `local_start.rs`, SSH는 새 탭 첫 프롬프트의 `cd` 한 줄. `터미널에 경로 넣기`, `외부 편집기로 폴더 열기`(표시가 있는 편집기만, 지금은 macOS VS Code), 셸별 인용, 팔레트 항목 2개. 탭을 폴더에서 여는 함수는 `App.tsx`의 `openTab(place, { folder })`, 타입은 `app/tabOpening.ts`) 구현·`dev` 병합: vitest 1,600·Playwright 679·cargo test 817 통과(병합 전 브랜치), Docker의 Alpine·Debian bash·zsh·fish에서 `cd` 줄 인용 통과(`npm run probe:folder-cd`, fish의 연속·끝 역슬래시 포함). FX.6 압축 파일 탐색(`archive_view.rs`와 `archive_view/`, 서버는 `archive_helper.py`의 `list`·`read`, 화면 `editor/preview/ArchiveView.tsx`. 명령 `archive_list`·`archive_cancel`·`archive_entry_read`·`archive_entry_export`. 항목은 같은 탭 안에서 연다) 구현·`dev` 병합: vitest 1,619·cargo test 868·의존성 감사 통과(병합 전 브랜치), Docker의 실제 OpenSSH에서 목록·항목 읽기·내보내기·중지 뒤 프로세스 정리 4건 통과(`node scripts/run-phase1.mjs --archive-only`). FX.3 목록 가독성과 키보드(`useTreeKeys.ts`·`treeKeys.ts`·`nameParts.ts`·`folderHistory.ts`: 한 행만 탭 순서, 화살표·`Home`·`End`·글자 이동, `Enter`·`Space`, 상위·뒤로·앞으로 키와 마우스 옆 버튼, macOS `Cmd+Backspace` 삭제, 긴 이름은 확장자를 남기고 줄임, 넓은 패널의 수정 시각 칸) 구현·`dev` 병합: vitest 1,647·Playwright 관련 spec 157 통과(병합 전 브랜치), Rust 변경 없음. FX.4 찾기 탭과 이름 찾기(`file_search.rs`와 `file_search/`, 중지 레지스트리 `stops.rs`, 화면 `features/search/`와 `app/useSearchTab.tsx`, 명령 `file_search_start`·`file_search_cancel`, 넘겨주기 `fileSearch`. 이 PC는 `ignore` 병렬 걷기, 서버·WSL은 `find`를 표준 입력 EOF 래퍼 안에서. 내용 찾기의 타입은 선언만 있고 FX.5에서 켠다) 구현·`dev` 병합: vitest 1,679·cargo test 902·의존성 감사 통과(병합 전 브랜치), Docker의 실제 OpenSSH에서 이름 검색·상한 5,000·출력 없는 `find`(60만 파일)의 중지 뒤 프로세스 정리 통과(`node scripts/run-phase1.mjs --search-only`). FX.5 파일 내용 찾기(`file_search/content.rs`·`content_local.rs`·`content_remote.rs`, 찾기 탭의 `이름 | 내용` 전환과 정규식 옵션, 결과 화면 `SearchResults.tsx`, 줄로 가기 `editor/lineRequests.ts`, 팔레트 `파일 내용 찾기…`. 이 PC는 `grep-searcher`, 서버·WSL은 `rg`·GNU `grep`·BusyBox 방식. 새 명령 없이 `file_search_start`의 `content` 모드) 구현·`dev` 병합: vitest 1,704·cargo test 929·의존성 감사 통과(병합 전 브랜치), Docker의 실제 OpenSSH에서 GNU `grep` 방식의 내용 검색·상한 5,000줄·출력 없는 `grep`(60만 파일)의 중지 뒤 프로세스 정리 통과(같은 `--search-only`). 찾기 탭 옵션 체크박스가 WebKit에서 폭 0이던 FX.4 결함도 고쳤다 | FX.1 검증 대기: Mac 실제 앱 한글 조합(M.35, FX.0(8)), Windows 실제 앱(경로 칸을 읽던 네이티브 검사 5개를 `data-path`로 바꿨고 실행 안 함), Windows 이 PC 셸의 `터미널용으로 복사`(FX.2에서 켰다, Windows에서 확인). FX.2 검증 대기: Mac 실제 앱(M.39, SSH 새 탭의 `cd` 입력과 재접속 포함), Windows(빌드, PowerShell·명령 프롬프트·`wsl.exe --cd` 시작 폴더와 인용, Windows OpenSSH 서버의 `cd`, 네이티브 검사 없음). FX.6 검증 대기: Mac 실제 앱(M.40), Windows(빌드, `archive_view` 시험, WSL 대상), `python3` 없는 서버·fish·csh 로그인 셸 서버, 패키지 크기. FX.3 검증 대기: Mac 실제 앱(M.41), Windows(WebView2의 `Alt+←`·마우스 뒤로 버튼, 구형 WebView2 모양). FX.4 검증 대기: Mac 실제 앱(M.43), Windows(빌드, WSL 배포판 안 실행), BusyBox·fish·csh·EUC-KR 서버. FX.5 검증 대기: Mac 실제 앱(M.45), `rg`가 있는 서버와 BusyBox 서버(이 Mac의 도구로만 확인), fish·csh 로그인 셸·EUC-KR 서버, Windows(새 크레이트 빌드, WSL 배포판 안의 `rg`·`grep`). FX.7: 사용 안내서 반영 완료(`파일 탐색과 전송`의 주소줄·목록 키보드·폴더에서 터미널·찾기·압축 파일 안 보기), 회귀 통과([검증 기록](verification/file-explorer.md#fx7-문서와-회귀)). Mac 실기기(M.35, M.39~M.41, M.43, M.45)와 Windows가 남아 FX 전체는 검증 대기다. FX.0 대기: Windows 빌드·WSL·Windows 셸·Windows OpenSSH 서버·Windows 편집기, russh 채널 닫기, 미설치 Mac 편집기, 정상 부하에서 fish 첫 프롬프트 시간. `rg` 없는 서버의 `.gitignore`는 권장안으로 결정(숨김만 빼고 옵션 옆에 알림, 설계안 §5.2) |
| AT.8 | `COLORTERM=truecolor`: 로컬·WSL 탭은 환경 변수, SSH 탭은 셸 시작 전 env 요청(응답 요구 없음, 서버 `AcceptEnv`가 받을 때만). 실측: `claude` 2.1.319가 `COLORTERM` 없이는 `38;5`(256색), 있으면 `38;2`(24비트)를 출력. macOS에서 `local::tests::local_shell_sees_truecolor`(실제 PTY), `probe:phase1`의 SSH 셸 `COLORTERM=truecolor` 확인(fixture `AcceptEnv COLORTERM`, `4c6e6bf`) 통과. `AcceptEnv`가 없는 서버(Git·경유지 fixture)에서도 탭이 열림. 파드 탭은 `kubectl exec`가 전달하지 않아 제외 | Windows WSL 탭에서 `echo $COLORTERM`(`WSLENV`의 `COLORTERM/u`, Windows 컴파일 포함), tmux 안 24비트 색 |
| KV.4 | 워크로드·노드 상세 패널(`kube_object_detail`, `KubeObjectPanel.tsx`) 구현·`dev` 병합: 우클릭 `상세`·`이벤트`, `E`, 더블클릭으로 열고 개요(롤아웃·레플리카·전략·조건·컨테이너 / 노드 조건·자원·taint·cordon)·파드(파드 패널로 이동, 노드 요청 합계)·이벤트·YAML. Windows에서 `cargo test kube` 252·clippy·typecheck·lint·format·vitest 95·Playwright 새 spec 4 통과(병합 전 브랜치). kind 실측은 돌리지 않았다: `npm run test:kube-detail`에 `workload and node panels` 단계를 추가했지만 실행한 적이 없고, 같은 스크립트의 앞 단계가 파드 메뉴 항목을 6개로 기대해 먼저 고쳐야 할 수 있다 | Docker 엔진(kind), 실제 앱, Mac. [검증 기록](verification/kube-detail.md) |
| KV.10 | 실제 vLLM·DCGM exporter 메트릭과 처리 정지 판정(지금은 대역 메트릭으로 파서만 검증) | GPU·vLLM 클러스터 |
| KV.6·KV.7·KV.11~KV.13 | Windows 실제 앱(`npm run test:session-log`, 로컬 클러스터 탭, 로그 보드), 앱 화면의 kind 조작(운영 모드·파드 삭제), KV.7 OS 알림 | Windows 실행, 사람 확인 |
| GE.3 | 실제 탐색기로 끌어내기 `npm run test:drag-out` | 실제 마우스를 쓰므로 화면을 비울 수 있을 때 |
| GE.4 | 편집기 부품 최종 확정: Windows 실제 IME(한글·일본어·중국어, `test-editor-native.mjs --manual`), Mac 사람 타이핑(M.16) | 사람 입력 |
| GE.8 | SSH 탭 diff의 실제 앱 확인 | Docker 네이티브 단계 추가 |
| DX | 로그인된 CLI 에이전트로 훅 상태·worktree 시작·검토 의견 전달, DX.16 모드별 에이전트 시작, Windows `ssh-agent` 서비스와 외부 Git 호스팅 push, tmux 1.8에서 DX.7 `=이름` 대상 동작(동작하지 않을 것으로 의심) | 에이전트가 로그인된 서버, `ssh-agent` 활성화 |
| TW | 선택자만 고치고 실행하지 않은 네이티브 검사: `test-native`, `test-ftp-native`, `test-transfer-queue-native`, `test-jump-native`, `test-session-transfer-native`, `test-assistant-native`, `verify-tunnels` | Docker |
| TL | 표준 사용자 계정의 Windows 결과, `tracepath`만 있는 서버, 만료·이름 불일치 실제 인증서 | 환경 |
| CG | Pageant, VcXsrv·XQuartz, COM 포트·실제 USB 시리얼, `verify-windows.ps1 -Native` 전체, `connect_probe.rs`·`proxy_command.rs` 변경의 Mac 컴파일과 `probe:connect`, Mac 우클릭 붙여넣기 사람 확인, Telnet·시리얼 위 ZMODEM 실서버, tmux 안 전송 | 프로그램 설치, 장비, 메모리 |
| FV.6 | 실제 문서 표본(hwp·docx·pdf), 오피스·한글 프로그램 왕복(편집 → 저장 → 업로드 카드), 구형 WebView2, Mac | 사람 확인 |
| W.1 | 구형 WebView2(100) PC에서 새 빌드의 화면 배치·경고 창·북마크 미리보기, 전체 `cargo test`, `test:import-detect` | 해당 PC |
| W.2 | 사용자명을 비운 세션으로 실제 OpenSSH 접속(암호·키·경유지·ProxyCommand `%r`), 앱 빌드 뒤 카드와 암호 대화상자 순서 | Docker |
| UI.1 | 실제 앱에서 설정·팝업을 Windows 배율별로 확인, Mac | 사람 확인. [기준](design/ui-consistency.md) |
| I.2·6.5 | 실제 PuTTY 설치본, SSH 북마크가 있는 실제 ini, 외부 프로그램의 실제 설정 파일 | 환경 |
| T.5~T.7 | 패키지 앱에서 크림·Classic 테마와 agnoster 프롬프트, Powerline 화살표 확인 | 사람 확인 |
| T.4 | `action.accent` 사용처(배지 등) | 사용자 결정 |
| I18N.1·I18N.2 | 설정 → 언어의 한국어·영어 전환(시작 화면, SSH 로그인, 전체 작업 화면, 게임, 네이티브 오류). Windows 앱과 실제 OpenSSH로 확인. Mac에서 메뉴·권한 안내·언어 전환, 언어를 바꾼 뒤 지문 확인·인증 거부·재접속 | Mac 실기기. [검증 기록](verification/localization.md) |
| I18N.3 | 구현·`dev` 병합: IX·FX·FV·키 등록·찾기·편집기·쿠버네티스 화면과 그 뒤에 들어온 네이티브 오류 문구를 번역 목록으로 옮겼다(키 +423, 재사용 86). 모듈 수준 문구는 읽을 때 번역하는 getter와 `titled()`로 언어 전환을 따르고, 팔레트 묶음은 영문 ID를 쓴다. 코드에 한국어 문자열이 새로 생기면 실패하는 검사(`hangulLiterals.test.mjs`, 허용 목록 16개 파일)를 넣었다. Windows에서 typecheck·lint·format, vitest, 관련 Playwright(앱 23개 spec 162, 편집기·쿠버네티스 192, `language.spec` 4), clippy, `cargo test --workspace` 통과(병합 전 브랜치) | Mac 빌드(`notification_permission.rs`의 mac 분기, `cfg(all(test, unix))` 테스트 3곳은 Windows에서 컴파일되지 않음), 실제 앱의 영어 화면, Docker 실서버(압축 보기·찾기·키 등록·kind 포트 포워딩). [검증 기록](verification/localization.md) |
| SM.1 | SSH 서버 관리(서비스·저널, SFTP 폴더 용량 분석, Docker 컨테이너·로그와 자동 갱신). Windows 앱과 실제 OpenSSH로 확인. Mac에서 같은 세션의 메뉴·단축키·갱신 | Mac 실기기. [검증 기록](verification/server-admin.md) |
| G.9 | 체스·장기·오델로와 컴퓨터 난이도 3단계. Windows 앱 확인. Mac에서 난이도 선택·응수와 키보드 착수. 기본 미니게임 4종의 조작 개선(블록 보관 등)도 Mac 확인 대기 | Mac 실기기. [보드게임](verification/board-games.md), [기본 미니게임](verification/classic-games.md) |
| G.8.6 | 사람의 무강화 다중 시드 난이도·재미 평가, 10판 장시간 메모리, 실제 OS 종료·절전 전후 저장 | 사람, 별도 Windows 환경 |
| 감사 예외 | `chrono` 관리 중단 알림(`russh-sftp`·`suppaftp` 경유) 예외를 2026-12-18에 재검토 | 날짜 |
| 라이선스 | 마스코트 이미지의 상업 이용 약관 확인, 가격 결정(정하면 "무료 개인용 앱" 문구 수정) | 사용자 결정 |
| 구조 | [architecture-review](architecture-review.md)의 열린 ID(F4, F5, B1~B8, B10, U*, T*) | ID 단위 별도 작업 |

## 다음 첫 행동

1. `gh run list`로 최신 `main` CI 결과를 확인한다. 실패하면 다른 작업보다 먼저 고친다.
2. 첫 릴리스: 사용자가 서명 개인 키를 저장소 시크릿에 등록하면 `v0.5.1` 주석 태그를 푸시해 초안 릴리스를 확인한다. 이어서 Windows에서 0.5.1 → 0.5.2 NSIS 업데이트를 [app-updates](verification/app-updates.md)의 방식으로 실행한다.
3. `timeout 30 docker ps`가 바로 응답하면 W.2 실제 SSH 접속, 5.1 장애 시나리오, TW의 미실행 네이티브 검사를 차례로 실행한다.
4. MacBook에서 `mac-verify`로 [Mac 체크리스트](verification/macos-checklist.md)와 M.* 항목을 확인한다. 우선순위: 패키지 앱의 LAN 접속과 Finder 한글 파일 업로드, CG ProxyCommand 변경의 clippy·`probe:connect`, 우클릭 붙여넣기, 분리 창 `Cmd+W`.
5. IX: 패키지 앱에서 OS 알림을 눌렀을 때의 동작(IX.0(1))을 본다. Mac 알림은 허용된 상태다. M.36은 새 사용자 계정이나 다른 Mac에 처음 설치할 때 알림이 뜨는지로 다시 본다. Windows에서는 같은 항목과 IX.2 팔레트의 키·IME를 본다. IX.4는 사람이 Mac `tauri dev`에서 트리 메뉴 `포트 포워딩…` → 브라우저로 열기 → 닫기를 본다(M.34). IX.6은 같은 자리에서 M.38을, IX.5는 로그인된 CLI 에이전트가 있는 서버로 M.42를 본다. IX.8은 M.44를 본다. 다음 구현은 IX.9 이어가기다: `git worktree list`로 `../dachsterm-ix9`가 남아 있는지 보고(없으면 `origin/feat/ix9-workspaces`에서 작업 폴더를 만든다), 그 브랜치의 `## IX.9 검증` 절에 적힌 순서(시험과 Playwright → 덩어리 1 게이트 → 채팅·터널 → 이름 붙인 폴더)대로 한 뒤 `dev`에 병합하고 `verify-macos.sh --package`를 돌린다. 그다음 IX.10(사용 안내서·README, IX.9의 M 항목 추가, 회귀)이다. 클러스터는 `bash scripts/kube-fixture.sh <이름> up`으로 띄운다.
6. 사람 확인을 모아 한 번에 한다: UI.1 배율, FV.6 실제 문서, W.1 구형 WebView2 PC, GE.3 `test:drag-out`, Windows 물리 IME.
7. FX: 사람이 Mac `tauri dev`나 `.app`에서 파일 패널 주소줄의 한글 조합 중 `Enter`·`Tab`을 확인한다(M.35). Windows PC에서는 `verify-windows.ps1 -Native`로 바뀐 네이티브 검사를 돌린다. 사람이 Mac `.app`에서 FX.2(M.39), FX.6(M.40), FX.3(M.41), FX.4(M.43), FX.5(M.45)를 본다. FX의 구현은 끝났다.

## 기능 영역별 상태

| 영역 | 작업 ID | 상태 | 남은 ID |
|---|---|---|---|
| 기반·기술 실증 | 0.1~0.4 | Windows 완료, SSH 엔진 결정은 [ADR](adr/) | 0.4 Mac |
| SSH 터미널·세션·OS 저장소 | 1.1~1.3 | 실제 OpenSSH와 Windows 앱으로 인증·호스트 키·PTY·재접속·Credential Manager 검증 | 물리 IME, Mac(Keychain 등) |
| SFTP·외부 편집 | 2.1~2.3 | Windows 검증. 전송 재개·바이트 일치·복구 통과 | OS 파일 창·드롭, GUI 편집기 수동, Mac |
| 멀티 터미널·터널 | 3.1~3.4 | Windows 검증 완료 | Mac |
| 모니터링 | 4.1~4.2 | Windows 검증 완료 | Mac |
| 서버 관리 | SM.1 | 서비스·디스크·컨테이너 조회 구현, Windows 앱과 실제 OpenSSH 검증 | Mac |
| 안정화·배포 | 5.1~5.3 | Windows 자동 검사·NSIS 설치 검사 통과. 5.1 측정에서 결함 2건 수정(출력 펌프, 시간 제한) | 5.1, 5.2, 5.3 |
| SSH 작업 확장 | 6.1~6.7 | 폴더 전송·큐, 스니펫, 세션 로그, 점프 호스트, 세션 관리·이관, 명령 도우미 구현·Windows 실제 검증. 6.7 PodTree는 KV로 대체돼 제거 | 물리 IME, 외부 실파일, Mac |
| 게임 | G.1~G.9 (G.8.Q1·Q2 포함) | 미니게임·모험·서바이버·체스·장기·오델로 구현·Windows 검증 | G.8.6 사람 평가·환경, Mac |
| 테마 | T.1~T.7 | 16종의 주요 버튼·링크·선택 탭·구분선 정돈. 전송·삭제 버튼의 기본·호버·누름 대비 4.5:1 이상. [Mac 검증](verification/macos-readiness.md)에서 Classic 패키지 앱 시작 화면 확인 | Windows 앱 버튼 확인, T.4 결정과 T.5~T.7 패키지 앱 프롬프트 확인 |
| 작업 공간 UI | U.1~U.3 | 로컬 PTY·WSL, 통합 UI, 버튼·터널 설정 정리. Windows 검증 | Mac |
| 터미널 구조 | U4 | transport 분리와 FTP 탭 xterm 제거, 세션 종류 추론 정리 완료(`transport.ts`, `session.kind`, `sessionKind.ts`) | `probe:phase1`·실제 앱 확인 |
| 보안 | S.1(RSA·인증·터미널 기본기), S.1~S.12(보안 점검) | `ring` RSA 대체, 점검 수정분(S.7 포함) `dev` 병합, Mac 게이트 통과 | S.7 실제 OpenSSH 왕복, Windows 확인 |
| 가져오기 | I.1, I.2 | 세션 JSON·외부 가져오기, 이 PC 설정 찾기. Windows 실제 앱 검증 | 실제 외부 설정 파일, Mac |
| Windows 품질 | W.1~W.4(출시 품질, 2026-11-05) | 데이터 복구·진단·릴리스 검사 구현 | 수동 체크리스트, 서명 |
| Windows 호환·연결 | W.1(구형 WebView2), W.2(사용자명 묻기) | 구현·대상 테스트 통과·`dev` 병합 | W.1, W.2 |
| 마스코트 | UI 닥스 포즈 (§2.4) | 시작 화면·업데이트 설정에 전용 포즈 적용. [Mac 브라우저 검증](verification/macos-readiness.md) | 다음 Windows·Mac 패키지에서 두 화면 표시 확인 |
| 이름·아이콘 | N.1, N.2 | DachsTerm 전환 완료. 터미널 전광판과 발도장 아이콘을 앱과 제목 표시줄에 적용했다. PNG·ICO·ICNS의 17개 이미지와 [Mac 앱 번들](verification/macos-readiness.md)을 확인했다 | 다음 Windows 빌드에서 작업 표시줄 표시 확인 |
| 파일 트리 | F.1 | 자동 팔로우·로컬 파일 트리. Windows 게이트 통과 | M.12 |
| 에이전트 터미널 | AT.0~AT.8 | 구현. 로그인된 CLI 에이전트로 AT.5 합격 | AT.7 Mac(M.13), AT.8 WSL |
| 개발자 작업 흐름 | DX.0~DX.16 | SSH 키 전달·승인, tmux, Git 상태·검토, 에이전트 시작·현황, HTTPS Git 자격 증명, 로컬·WSL agent 구현 | 수동 확인, M.15 |
| 쿠버네티스 | KV.0~KV.13 | 구현·kind 실측. Windows 실제 앱(KV.1~KV.5, KV.8, KV.9), Mac 패키지 앱(KV.9 런타임 탭, KV.11~KV.13) | KV.4 kind 실측·실제 앱, KV.10 실환경, Windows 실제 앱(KV.11~KV.13), Mac(M.23) |
| 터미널 작업 공간 | TW.1~TW.10 | 구현. 동시 입력·조작표·설정·대화상자 정리 | Docker 네이티브, M.14 |
| Git·편집 | GE.1~GE.15 | 구현·문서. Windows GE 범위 회귀 통과 | GE.3, GE.4, GE.8, M.16~M.20 |
| 도구 메뉴 | TL.0~TL.10 | 터널·SSH 키·문서 편집기·네트워크 도구 구현, Windows 실제 앱 검증 | M.21, M.22, 표준 사용자 계정 |
| 에이전트 채팅 | AC.0~AC.11 | AC.0 실측, AC.1·AC.2·AC.3·AC.5 구현, AC.4·AC.9 일부. Mac 자동 게이트 통과 | AC.3·AC.4·AC.9 나머지, AC.6~AC.8, AC.10, AC.11 |
| 기능 통합 | IX.0~IX.10 | IX.1~IX.6·IX.8 구현, IX.7 완료, IX.0 (2)~(4) 실측 | IX.0 (1), IX.2 Windows, IX.3 실제 앱(M.31), IX.4 실제 앱(M.34), IX.5 실제 앱(M.42), IX.6 실제 앱(M.38)·Windows, IX.8 실제 앱(M.44), IX.9(브랜치에서 진행 중)·IX.10(IX.10에 IX.7 Windows·경유지·OTP·Keychain 회귀 포함) |
| 파일 탐색 | FX.0~FX.7 | FX.0 Mac 실측 완료, FX.1~FX.6 구현, FX.7 문서·회귀 완료(검증 대기) | FX.0 Windows 대기, FX.1~FX.6 사람(M.35, M.39~M.41, M.43, M.45)·Windows 확인 |
| 상용 대비 보완 | CG.0~CG.10 | 프록시·ProxyCommand·인증서·Telnet·시리얼·업데이트·하이라이트·ZMODEM·X11 구현. Mac 실환경·패키지 앱, Windows `test:connect`·`probe:connect` 통과 | 장비·외부 프로그램 확인, CG.6 릴리스 |
| 파일 미리보기 | FV.1~FV.6 | 구현. Windows 실제 앱·실제 SSH 검사 통과 | FV.6 |
| UI 일관성 | UI.1 | `dev` 병합, Windows release ZIP | 실제 앱 배율, Mac |
| 표시 언어 | I18N.1~I18N.3 | 구현, I18N.1·I18N.2는 Windows 앱과 실제 OpenSSH 검증, I18N.3은 Windows 자동 검사 | I18N.3 실제 앱·Mac 빌드, Mac |
| macOS | M.1~M.45 | M.2~M.10 코드 수정·구현, M.26·M.27 수정 | 실기기 확인(macos-readiness) |

## 알려진 제한

- OS 코드 서명이 없다. Windows는 설치 때 경고가 뜨고, Mac은 ad hoc 서명이라 새 빌드가 이전 Keychain 항목을 읽을 때 로그인 암호 창이 뜬다(M.29).
- 지원하지 않는 것: 내장 X 서버(X11 포워딩은 외부 X 서버 사용), RDP/VNC, FIDO2 키 직접 접근, GSSAPI/Kerberos, 호스트 CA 인증서, SOCKS4, implicit FTPS, Active FTP.
- FTP 파일은 **기본 프로그램으로 열기**를 지원하지 않는다. 한글 문서 미리보기 엔진(WebAssembly 약 27MB)으로 설치 패키지가 커졌다.
- WebView2 111 미만에서는 시작할 때 경고하고 일부 화면이 어긋날 수 있다.
- 사용자명 없이 저장한 SSH 세션: 암호를 저장하지 않은 비밀번호 세션은 암호 대화상자가 사용자명 카드보다 먼저 뜨고, 연결된 탭 상태 줄에는 호스트만 나온다. 입력한 사용자명은 저장하지 않는다.
- 내장 편집기에서 IME 조합 중 `Ctrl+S`는 저장하지 않는다(글자 손실은 없음).
- 인그레스 트래픽 지표는 ingress-nginx만 지원한다. 기본 접근 로그에 호스트가 없어 호스트로 로그를 검색하면 결과가 없다.
- Windows 경로 추적은 IPv4만 지원한다.
- 파일 찾기: UTF-8과 BOM 있는 UTF-16이 아닌 본문(CP949 등)은 이 PC에서 내용으로 찾지 못한다. `rg`가 없는 서버의 내용 찾기와 서버·WSL의 이름 찾기는 `.gitignore`를 적용하지 않고, 정규식은 POSIX 확장 문법이다. `rg`·GNU `grep`이 없는 서버(BusyBox 등)는 이진 파일의 줄이 섞일 수 있다. FTP·파드·Telnet·시리얼 탭에서는 쓸 수 없다.
- 압축 파일 안 보기: 서버는 Python 3이 필요하다. 암호 걸린 압축, 7z·rar, 압축 안의 압축, FTP 파일은 볼 수 없다.
- 폴더를 외부 편집기로 여는 것은 지금 macOS의 VS Code만 된다. SSH의 `여기서 터미널 열기`는 프롬프트가 기호로 끝나지 않으면 `cd`를 입력하지 않고 안내 창으로 넘어간다.
- `이 포트를 내 PC로 열기`(포트 개통 결과 행)는 그 세션에 연결된 터미널 탭이 있어야 한다.
- 에이전트 채팅: 탭을 끊긴 채 닫거나 앱을 끝내면 서버에 남은 실행기가 정리되지 않는다(AC.9).
- Powerline 글꼴이 없는 PC에서는 프롬프트 화살표가 빈칸이다.
- `Ctrl/Cmd`+스크롤 글꼴 크기는 제스처당 한 단계라, 쉬지 않고 빠르게 돌려도 한 단계만 바뀐다.
- 서바이버 게임: 프로세스를 즉시 강제 종료하면 디스크에 쓰기 전 진행이 사라질 수 있다. 실제 UI 프레임 간격은 안정적인 60FPS 기준을 통과하지 못했다.
