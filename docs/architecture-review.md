# 구조 검토와 정리 목록

남은 구조 부채와 정리 순서다. 다른 문서가 ID로 참조하므로(예: progress의 "T5") 항목을 지워도 남은 ID는 바꾸지 않는다. 끝난 항목은 표에서 지운다.

- 표시: **확인** = 코드·명령 출력으로 확인 / **보고** = 코드 리뷰 결과이며 재확인하지 않음
- 줄 수는 테스트를 포함한 파일 전체 기준이다. 구조 정리는 ID 단위의 별도 작업으로 진행한다.

## 프로세스와 문서, 실제 버그

2026-12-15 전체 리뷰에서 찾았으나 고치지 않은 것이다. 같은 리뷰에서 고친 것(ProxyCommand `%h`·`%r` 셸 주입, 압축 채널 미종료, 채팅 Bash 승인 범위, 시작 중 닫은 채팅, AltGr 단축키 등)은 git 이력에 있다.

| ID | 심각도 | 상태 | 내용 | 조치 | 규모 |
|---|---|---|---|---|---|
| R1 | 높음 | 확인 | 받기 완료를 `tokio::fs::hard_link`로만 한다(`sftp.rs`, `ftp.rs`, `transfer_queue.rs`의 `commit`). 하드 링크가 없는 exFAT·FAT32 USB나 일부 SMB 공유로 받으면 끝까지 받은 뒤 "덮어쓰지 않고 완료할 수 없음"으로 실패하고 `.dachsterm-*.part`가 남는다 | 지원하지 않을 때 덮어쓰지 않는 이름 바꾸기(Windows `MoveFileExW` 무 `REPLACE_EXISTING`, macOS `renamex_np(RENAME_EXCL)`)로 대체. 재시작 복구 규약과 함께, exFAT 디스크 이미지로 검사 | M |
| R2 | 중간 | 보고 | FTP의 존재 확인이 `NLST`·`-a` 없는 `LIST`에 기대 vsftpd 등 기본 설정에서 점 파일이 보이지 않는다(`ftp/listing.rs`). 건너뛰기 정책의 업로드·새 파일·이름 바꾸기가 기존 `.env` 등을 덮어쓰고, 점 파일인 스테이징 파일이 남는다 | 대상 경로를 `SIZE`/`MDTM`/`MLST`·`CWD`로 직접 확인하고 모르면 있는 것으로 본다. vsftpd fixture로 재현 | M |
| R3 | 중간 | 확인 | `transfer_queue.rs`의 `target_key`가 Windows에서만 대소문자를 접고 유니코드 정규화를 하지 않는다. macOS(APFS)에서 서버 폴더에 `README.md`·`Readme.md` 또는 NFC·NFD 이름이 함께 있으면 덮어쓰기 정책의 폴더 받기가 한 파일로 다른 파일을 바꾼다 | macOS·Windows에서 NFC + 대소문자 접기 키, 또는 같은 작업이 쓴 대상은 덮어쓰지 않기 | S |
| R4 | 중간 | 보고 | macOS 로컬 탭: 백그라운드 프로세스(`nohup … &`, `disown`)가 PTY 슬레이브를 쥐고 있으면 탭을 닫아도 리더가 EOF를 받지 못해 항목·세션 로그가 남고 "closed"가 오지 않는다. 32개 한도를 차지한다(`local.rs` `Control::stop`과 리더 스레드) | 중지·종료 경로에서 정리하고 리더는 비우기만. 또는 프로세스 그룹에 신호 | M |
| R5 | 중간 | 보고 | 분리 창 `Broker`의 재생 기록 한도가 `bytes.len()`만 센다(`windows.rs`). 한두 바이트 프레임이 이어지면 항목당 `Event` 크기와 할당 때문에 연결 하나가 수백 MB까지 쓸 수 있고, 앞을 프레임 단위로 잘라 재생이 UTF-8·이스케이프 중간에서 시작할 수 있다 | 항목당 고정 비용을 더해 세거나 원시 바이트 버퍼로 보관 | S |
| R6 | 중간 | 보고 | 락을 쥔 채 디스크에 쓴다(§6): `transfer_queue.rs`의 `persist`(SQLite), `editor.rs`의 `persist`·`pause`·`set_mode`(fsync), `local.rs`의 `local_open`(PTY·프로세스 시작·세션 로그). 같은 락을 sync 명령(`transfer_list`, `edit_list`, `local_input`, `local_ack`)이 메인 스레드에서 잡아 UI가 멈출 수 있다 | 값 복사 → 락 해제 → 쓰기. `transfer_queue.rs`는 순증 금지 파일이라 B4와 함께 | M |
| R7 | 중간 | 보고 | `editor.rs`의 `recover`가 읽거나 해석하지 못한 `recovery.json`을 조용히 건너뛴다(§6). 저장하지 않은 편집이 목록에서 사라지고 `edits/<id>/`는 남는다 | 읽지 못한 항목을 경로와 함께 오류 항목으로 표시 | S |
| R8 | 낮음 | 보고 | `Vault::save`가 금고 사용 여부를 `mutation` 밖에서 읽는다. 마스터 암호를 켜는 중에 "이 PC에 저장"이 겹치면 평문 참조가 붙어 이후 암호 변경이 실패할 수 있다 | 판단과 참조 기록을 `mutation` 안에서 | S |
| R9 | 중간 | 보고 | macOS 터미널의 우클릭·Cmd+Shift+V 붙여넣기가 `navigator.clipboard.readText()`에 기댄다(`TerminalPane.tsx`). WKWebView는 별도 "붙여넣기" 말풍선을 띄우거나 거부한다. macos-readiness의 "우클릭 붙여넣기 실패, 원인 미확인"과 맞는다 | 백엔드 클립보드 읽기 명령을 쓰고 `readText`는 대체 경로로 | S |
| R10 | 낮음 | 보고 | `App.tsx`의 `refresh`가 응답 순서를 확인하지 않아 늦게 온 옛 `sessions` 응답이 새 목록을 덮을 수 있다. 이어서 재접속이 옛 프로필을 `expected`로 보내 거부된다 | 요청 번호 ref로 마지막 응답만 반영. `App.tsx` 순증 금지라 U1 분리와 함께 | S |
| R11 | 낮음 | 보고 | 쿠버네티스 로그 보드의 `LineStore`(`logBoardModel.ts`)와 `useWorkerWatch.ts`의 `states`가 사라진 파드의 항목을 지우지 않는다. 롤아웃·Job이 반복되면 탭을 연 동안 메모리가 늘어난다 | 대상 목록이 바뀔 때 없는 키 정리 | S |
| R12 | 낮음 | 보고 | 기타: `hostkeys::check`·`remember`의 동기 파일 IO가 async 안에서 돈다(`ssh/host_key.rs`). 파드 로그 키워드 필터가 1MiB를 넘는 줄의 나머지를 새 줄로 다루고 마지막 줄바꿈 없는 줄을 버린다(`kube/log_keywords.rs`). 같은 ID의 분리 요청 두 개가 겹치면 진 쪽이 이긴 쪽 항목을 지운다(`windows.rs`) | 각각 작은 수정 | S |

## 백엔드 구조

| ID | 심각도 | 상태 | 내용 | 조치 | 규모 |
|---|---|---|---|---|---|
| B1 | 높음 | 확인 | **터미널 세션 3중 구현과 동작 차이.** SSH와 파드 터미널은 `terminal_output::pump`를 공유하지만 ACK 규칙이 다르다(SSH `terminal_ack`는 `seq > current`, 로컬·파드는 `seq == ack + 1`). 로컬은 별도 스레드에서 종료 전까지 무기한 ACK를 기다린다. rows 상한은 SSH·분리 창 500, 로컬·파드 1000이다 | 차이를 먼저 결정한 뒤 `terminal` 모듈로 통합. SSH의 `>`는 창 인계 재생과 관련될 수 있어 확인 필요 | M |
| B3 | 중간 | 확인 | **명령 배치 불일치.** 명령이 95개 파일에 흩어져 있고 `commands.rs` 14개, `workspace.rs` 17개다(터널 명령은 `tunnels/commands.rs`로 옮겼다). 명령 이름 목록은 네 곳에 수기로 맞춘다(engineering-rules §5) | 도메인별 정리, 필요하면 목록 생성 자동화 | M |
| B4 | 중간 | 확인 | **전송 엔진 분기.** `transfer_queue.rs`의 `Backend`가 `sftp`·`ftp` Option 쌍으로 분기한다. `.dachsterm-` 임시 이름 규약이 11개 파일에 흩어져 있다 | `RemoteFs` trait, `staging.rs`. 재시작 복구 규약을 건드리므로 실제 재개 회귀 필수 | L |
| B5 | 중간 | 확인 | **캡슐화 부재.** `Store`의 연결은 비공개가 되어 다른 모듈은 `Store` 메서드와 `Store::transaction`으로만 DB에 닿는다. 다만 설정 가져오기(`settings::apply_bundle`), 금고 이전(`vault.rs`), 로컬 탭 키(`local_agent/settings.rs`)는 SQL 문을 트랜잭션 클로저로 자기 파일에 둔다. `mutation` 락을 19개 파일이 수동으로 잠근다 | 남은 SQL을 `storage/` 메서드로, `state.mutate()`, 오류 모듈 분리 | M |
| B8 | 중간 | 확인 | `.lock().unwrap()`이 467건이다. 한 번 오염되면 연쇄 panic이 된다. 종료 경로가 전송·모니터·터널을 다루지 않는다(보고) | 공용 잠금 헬퍼, 종료 순서 정리 | M |
| B9 | 낮음 | 확인 | **평평한 모듈 목록.** `src-tauri/src` 최상위에 파일이 104개다. `git_apply`, `git_diff` 등 `git_*` 모듈 11개와 에이전트 관련 모듈이 폴더로 묶이지 않았다 | `git/`, `agents/` 모듈로 이동. 동작은 그대로다 | M |

## 프런트엔드 구조

| ID | 심각도 | 상태 | 내용 | 조치 | 규모 |
|---|---|---|---|---|---|
| U1 | 높음 | 확인 | 사이드바의 상태와 화면을 `WorkspaceSidebar.tsx`로 옮겼다. `src/app/App.tsx`는 619줄로 상한(400줄)을 넘는다 | 탭·연결 흐름·다이얼로그를 훅과 컴포넌트로 계속 분리 | L |
| U3 | 높음 | 확인 | IPC 계약 부재. `call('명령')`의 이름과 응답에 타입 검사가 없다 | `lib/commands.ts`의 `CommandMap`, 이후 tauri-specta 검토 | M |
| U5 | 중간 | 확인 | 한 값을 쓰고 읽는 곳은 `lib/saveSetting.ts`의 `saveSetting`·`readSetting`으로 모았다. 저장한 JSON을 읽어 검사하는 곳과 여러 키를 함께 쓰는 곳 등 31개 파일은 아직 `localStorage`를 직접 쓴다. busy·try/finally 반복(보고) | JSON 읽기 헬퍼, `useAsyncAction`, `<Notice>` | M |
| U6 | 중간 | 보고 | CSS 소유권: `src/app/styles.css`(1130줄)와 `workspace.css`(409줄)에 파일 내·파일 간 선택자 중복이 있다. 클래스가 소스에 없는 규칙은 지웠다 | 기능별 이동 → `@layer`. 시각 회귀 위험이 가장 크다 | L |
| U7 | 낮음 | 확인 | **`src/app`이 평평하다.** 파일 204개가 하위 폴더 없이 있다. 에이전트, 작업 공간, 채팅, API 탭의 조립 코드가 이름으로만 구분된다 | 주제별 하위 폴더로 이동. 다른 작업 브랜치가 없을 때 한 번에 | M |

## 테스트 인프라

| ID | 심각도 | 상태 | 내용 | 조치 | 규모 |
|---|---|---|---|---|---|
| T5 | 중간 | 대부분 처리 | `test:native` 불안정. 스크립트의 경합과 짧은 대기를 고쳤다. 2026-12-14 분할 단계 실패와 함께 그룹 입력에 터미널 응답이 섞이는 제품 결함을 찾아 고쳤다. 분할 단계 실패가 그 때문이었는지는 아직 확정하지 않았고 부하 상태 재검증은 하지 않았다. [기록](verification/native-test-flakiness.md) | 다시 실패하면 남긴 진단으로 분할 단계 원인 확인 | S |
| T6 | 낮음 | 확인 | 검사 스크립트의 반복. 앱 실행·IPC 호출 준비가 `test-jump-native`·`test-maintenance-native`·`test-session-transfer-native`에, 클러스터 준비와 마무리가 `verify-kube-*` 5개에 복사돼 있다 | `scripts/lib`의 공용 함수로. kind·OpenSSH 환경에서 다시 실행해야 한다 | S |

## 합치지 말아야 할 것

- `credentials`, `vault`, `ssh_auth`, `rsa_auth`: 층이 다르다. RSA 재시도만 병합 대상이다.
- 외부 형식 파서(PuTTY, MobaXterm, OpenSSH)와 Include 승인 흐름.
- FTP의 취소 대기와 새 세션 사용: 데이터 스트림 정리 때문에 필요하다.
- SSH의 다중 홉 인증.
- `archive.rs`의 원격 실행: 표준 입력과 시간 초과 정책이 `remote_exec.rs`와 다르다.
- `crates/ssh-probe/src/socks.rs`와 `tunnels.rs`: 격리된 실증 목적이다.
- `DetachedWindow`와 App: 복제가 아니다. `Dialog`는 이미 잘 공유되고 있으며 범용 Form 추상화는 필요 없다.
- `games/`: 앱과의 경계가 깨끗하다. 내부 구조 차이는 우선순위가 낮다.

## 기각한 지적

- **`ftp.rs` `cwd(directory)`의 CRLF 미검증**: 앱 쪽 검사는 없지만 `suppaftp`에 줄바꿈 명령을 거부하는 `validate_command_line`이 있어 주입 취약점으로 분류하지 않았다. 다른 경로와 맞추는 일관성 정리 대상이다.
- **셸 주입**: `archive`, `monitoring`에서 지점을 찾지 못했다(보고).

## 권장 순서

| 단계 | 내용 | ID |
|---|---|---|
| 2 | 네이티브 검사 안정화 | T5 |
| 4 | IPC 타입과 공통 훅 | U3, U5 |
| 5 | 터미널 통합 | B1 |
| 6 | App의 탭·연결 흐름·다이얼로그 분리 | U1 |
| 7 | 전송 엔진과 CSS | B4, U6 |

4단계 이후는 실제 OpenSSH·FTP 회귀 검사가 전제다. B3, B5, B8은 관련 단계에서 함께 처리한다.

## 측정 방법

```text
npx jscpd@4 src src-tauri/src src-tauri/examples scripts tests crates --min-lines 8 --min-tokens 70
gh run list --limit 6
npx vitest list src --filesOnly
git ls-files --eol
```
