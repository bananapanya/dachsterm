# 에이전트 채팅 — 설계안

- 요청: 2026-11-09 사용자. SSH 세션을 터미널 없이 채팅으로 열고, IDE 확장 같은 채팅 화면과 서브에이전트 표시, 전역 권한·프로그램 설정을 제공한다.
- 시안: [에이전트 채팅 시안](https://claude.ai/artifact/SNkBvraiykzn2LD8ZRjCt3) (채팅 탭, 터미널 표시, 시작 화면, 설정)
- 실측: [검증 기록](../verification/agent-chat.md#ac0-실측-2026-11-09)
- 작업 ID: AC. 에이전트 터미널(AT)과 개발자 작업 흐름(DX) 구현 위에 쌓는다.

## 1. 목표와 경계

- 저장된 SSH 세션을 **채팅으로 열기**로 연다. 셸 화면 없이 대화, 도구 사용, 서브에이전트, diff, 승인을 GUI로 본다. 일반 터미널 탭은 그대로 둔다.
- 대상 프로그램은 `claude`와 `codex`다. 화면에는 외부 제품명 대신 명령 이름을 쓴다(engineering-rules §3).
- **앱은 모델 API를 호출하지 않는다.** 사용자가 서버에 설치하고 직접 로그인한 CLI를 실행하고 그 구조화 출력을 표시한다. CLI의 OAuth 토큰과 설정 파일은 읽지도, 저장하지도, 중계하지도 않는다.
- 서버에 프로그램을 설치하지 않는다. 채팅마다 임시 폴더를 쓰고 끝나면 지운다. `codex app-server daemon bootstrap`처럼 서버에 관리 서비스를 올리는 경로는 쓰지 않는다.
- 이 기능으로 roadmap §6.5·§6.6의 "앱 안 AI 호출 제외"는 **"앱이 직접 모델을 호출하지 않는다"로 좁힌다.** 내장 모델·API 키 입력은 계속 제외다.

**약관:** 공식 문서는 제3자 제품이 Claude.ai 로그인을 제공하거나 구독 자격 증명을 중계하는 것을 금지하고, 사용자가 수정되지 않은 CLI에 자기 구독으로 로그인하는 것은 허용한다. GUI가 `claude -p`를 구동하는 경우는 명시가 없다. **공개 배포 전에 Anthropic에 확인한다.** 그 전까지 개인 사용 기능으로 다룬다.

## 2. 구조

```text
React 채팅 탭 ── IPC ── chat/ (Rust) ── SSH exec 채널 ── 서버의 분리 실행기 ── claude | codex
                         │                                 ├ in (FIFO)
                         │ 어댑터가 정규화                  └ out.jsonl (로그)
                         └ ChatEvent 스트림
```

### 2.1 분리 실행기 (AC.1)

SSH 채널에 CLI를 직접 묶지 않는다. 파이프가 끊기면 Claude는 진행 중인 도구까지만 하고 종료했다. 분리 실행은 두 CLI 모두 끊긴 뒤 턴을 끝냈고 다시 붙어 다음 턴을 보낼 수 있었다.

- 위치: `$HOME/.cache/dachsterm/chat/<id>/`, 폴더 0700, 파일 0600. `<id>`는 앱이 만든 영숫자다. `XDG_RUNTIME_DIR`은 systemd가 마지막 세션 종료 때 지울 수 있어 쓰지 않는다.
- 파일: `in`(FIFO), `out.jsonl`, `err.log`, `pid`, `meta`(프로그램·폴더·시작 시각).
- 시작: `nohup sh -c 'exec <명령> <>in >out.jsonl 2>err.log' &`. 명령은 `remote_exec::quote`로 인용한다. `.dachsterm-*` 전송 임시 이름 규약과 겹치지 않는다.
- 보기: `tail -c +<오프셋> -F out.jsonl`을 실행 채널로 스트리밍한다. 다시 붙을 때는 앱이 처리한 바이트 위치부터 받는다. 앱을 새로 시작했으면 처음부터 다시 읽어 화면을 복원한다.
- 입력: 메시지마다 짧은 실행 채널로 FIFO에 쓴다. 한 줄 전체를 `PIPE_BUF` 안에서 쓸 수 없으면 앞에서 `flock`이 아니라 앱 쪽 큐로 직렬화한다.
- 종료: `TERM` 뒤 폴더 삭제. `pid`가 죽어 있고 7일이 지난 폴더는 다음 채팅 시작 때 정리한다.
- 로그 상한: 기본 64MiB. 넘으면 사용자에게 알리고 턴 경계에서 새 프로세스를 `--resume`/`thread/resume`으로 시작한다.
- 경로: 실행 채널에는 `~/.local/bin`이 없다(AC.1 실측, DX.7과 같음). 시작 전에 `"$SHELL" -lc 'command -v <명령>'`으로 절대 경로를 찾아 그 경로로 실행한다. `-ic`는 설치 스크립트가 넣은 경로를 찾지 못했다. 없으면 설치 안내를 보여 주고 앱이 설치하지 않는다.
- `KillUserProcesses=yes`인 systemd 서버에서는 로그아웃 때 분리 실행도 종료될 수 있다. tmux와 같은 한계로 안내한다.
- 로컬 채팅: FIFO 없이 자식 프로세스 파이프로 실행한다. Windows에 같은 방식이 없고 로컬은 망 끊김이 없기 때문이다. 앱을 끝내면 함께 끝난다.
- Windows 서버는 지원하지 않고 오류로 알린다.
- 탭마다 새 SSH 연결이다(DX.7과 같음). OTP 서버는 다시 묻고 동시 연결 상한을 쓴다.

**보안:** 프롬프트와 출력이 서버의 0600 파일에 남는다. CLI 자체 대화 기록과 같은 신뢰 경계다. 비밀 인자를 명령줄에 넣지 않는다(프로세스 목록에 보임). 서버 출력은 신뢰하지 않으며 HTML로 렌더링하지 않고 원격 이미지를 불러오지 않는다. 숨김·방향 제어 문자는 AT.2와 같이 제거한다.

### 2.2 정규화 이벤트 (AC.2, AC.3)

`src-tauri/src/chat/`에 어댑터를 두고 프런트엔드는 프로그램별 형식을 모른다. 프로토콜이 버전마다 바뀌므로 파서는 Rust 한 곳에 모으고, 모르는 타입은 버리되 버린 종류를 개수로 세어 진단에 표시한다.

```rust
enum ChatEvent {
    Started { session, model, mode },
    Text { agent, delta },            // agent: None이면 메인
    Thinking { agent, seconds },
    ToolStarted { agent, id, kind, summary },
    ToolFinished { agent, id, ok, detail },
    AgentStarted { id, parent, role, task },
    AgentFinished { id, status, summary },
    ApprovalAsked { id, kind, command_or_path, reason, session_option },
    ApprovalSettled { id },
    Diff { path, unified },
    ModeChanged { mode },
    TurnFinished { status },          // Done | Interrupted | Failed(원인 enum)
    Unknown { count },
}
```

| 정규화 | Claude | Codex |
|---|---|---|
| 세션 ID | `system/init.session_id` | `thread/start` 응답 |
| 본문 | `stream_event`, `assistant` | `item/agentMessage/delta` |
| 도구 | `tool_use` / `tool_result` | `commandExecution`, 파일 변경, MCP 항목 |
| 서브 시작 | `task_started` 중 `task_type:"local_agent"` | `subAgentActivity kind:started` |
| 서브 소속 | `parent_tool_use_id` → `tool_use_id`, `spawn_depth` | `agentThreadId`, `agentPath`, `thread.parentThreadId` |
| 서브 종료 | `task_notification.status/summary` | `subAgentActivity kind:completed` |
| 승인 | `control_request can_use_tool` | `item/*/requestApproval` |
| 승인 해소 | 같은 `tool_use_id`의 `tool_result` | `serverRequest/resolved` |
| 턴 끝 | `result` | **메인 `threadId`의** `turn/completed` |
| 작업 중 입력 | 사용자 메시지 전송(같은 턴에 합쳐짐) | 진행 중에도 `turn/start`(같은 턴 ID로 합쳐짐, AC.3 실측). `turn/steer`는 쓰지 않는다 |
| 중단 | `control_request interrupt` | `turn/interrupt` |
| 이어가기 | `--resume <id>` | `thread/resume` |

- Claude의 백그라운드 명령(`task_type:"local_bash"`)은 서브에이전트로 세지 않는다.
- 승인과 턴 상태는 재생 가능해야 한다. 다시 붙었을 때 답이 없는 승인 요청은 해소 신호가 없는 것으로 판단해 카드를 복원한다. 두 CLI 모두 실제 SSH에서 끊긴 동안 승인 대기를 유지했고 다시 붙은 뒤의 응답으로 실행됐다(AC.1 실측).
- Codex 명령이 샌드박스 오류로 실패해도 턴은 `completed`로 끝난다. 명령 항목의 `status:failed`와 출력을 도구 결과에 그대로 보여 주고, `bwrap` 네임스페이스 오류면 "이 서버에서는 샌드박스를 쓸 수 없습니다"와 권한 모드 안내를 붙인다. 출력 문자열은 표시에만 쓰고, 안내 여부는 명령 실패와 샌드박스 모드로 정한다(규칙 §6).

### 2.3 IPC

명령은 `chat_start`, `chat_attach`, `chat_send`, `chat_answer`, `chat_interrupt`, `chat_set_mode`, `chat_close`, `chat_list`다. engineering-rules §5의 네 곳을 함께 고친다. 출력은 `Channel<ChatEvent>`로 보낸다. 터미널과 달리 화면 렌더 ACK를 받지 않고, 프레임 크기 상한과 문자 단위 병합으로 부담을 줄인다. 망·파일을 쓰므로 모두 `async`다.

## 3. 권한과 전역 설정 (AC.6)

설정 창 **에이전트 > 채팅**에 둔다. `dachsterm.chatDefaults`(읽을 때 검증).

| 설정 | 값 |
|---|---|
| 세션 더블클릭 동작 | 터미널(기본) / 채팅. 저장된 세션별로 덮어쓴다 |
| 기본 프로그램 | `claude` / `codex` |
| 프로그램별 권한 | 아래 표 |
| 프로그램별 모델·추론 강도 | 기본 / 선택값 |

세션별 열기 방식은 `storage.rs`의 프로필 필드로 저장하고, 이관 형식에는 새 스키마 버전으로 넣는다([session-transfer](../session-transfer.md)). 나머지는 전역이다.

Claude는 모드와 상관없이 `--permission-prompt-tool stdio --allow-dangerously-skip-permissions`로 시작하고, 모드는 시작 뒤 `set_permission_mode` 제어 요청으로 정한다(`chat/claude.rs`의 `arguments`, `MODES`).

| 화면 이름 | Claude `set_permission_mode` | Codex `thread/start`·`turn/start` |
|---|---|---|
| 기본 | `default` | `approvalPolicy:on-request`, `sandbox:workspace-write` |
| 편집 자동 승인 | `acceptEdits` | (없음) |
| 계획 | `plan` | (없음) |
| 읽기 전용 (Codex만) | (없음) | `sandboxPolicy:readOnly`, `on-request` |
| 자동 | `auto` | `approvalsReviewer:auto_review`, `workspace-write` (CLI의 `--approve-for-me`와 같은지 AC.3에서 확인) |
| 권한 확인 생략 (위험) | `bypassPermissions` | `approvalPolicy:never`, `sandbox:danger-full-access` |

- 프로그램과 모드의 목록은 `features/agents/agentOptions.ts` 한 곳에서 관리하고 채팅용 값을 추가한다.
- 입력창의 권한 칩으로 열린 채팅의 모드를 바꾼다. Claude는 `set_permission_mode`, Codex는 다음 `turn/start`의 인자다.
- Claude는 처음부터 위험 모드가 아니어도 입력창에서 바꿀 수 있게 항상 `--allow-dangerously-skip-permissions`로 시작한다. 이 옵션 없이는 `bypass_not_launched`로 거부된다(실측). 판정은 메시지가 아니라 `error_code`로 한다(규칙 §6).
- 위험 모드는 사용자가 전역 기본값으로 고를 수 있다. 고를 때 `dangerWarning`을 보이고, 쓰는 동안 입력창 칩을 경고색과 글자로 표시한다. 탭 제목에는 넣지 않는다. 앱의 SSH 서명·Git 자격 증명 승인은 이 모드에서도 유지된다.
- `isDangerousCommand`는 터미널 시작 명령용이다. 채팅의 경고는 현재 모드로 판단한다. `--allow-dangerously-*`가 항상 붙기 때문이다.
- `root` 계정에서 위험 모드가 거부되면 CLI 오류를 그대로 채팅에 표시한다(실측 대기).

## 4. 화면 (AC.4, AC.5, AC.7)

시안을 따른다. 색·글꼴·간격은 테마 토큰만 쓴다(§8 규칙). CSS는 `features/chat/chat.css`.

- **탭 종류 `chat`:** `WorkspaceGrid`의 평탄한 목록에 들어가 분할·이동·독립 창이 터미널 탭과 같게 동작한다. `session.ts`의 분기에 끼워 넣지 않고 탭 내용 컴포넌트만 나눈다. `App.tsx`는 순증 없이 고친다.
- **대화:** 사용자 입력 상자, 본문, 접힌 생각·도구 요약, 서브에이전트 카드, diff, 승인 카드가 흐름 안에 온다. Markdown은 기존 정화 경로를 재사용한다.
- **입력창:** `+`(첨부, AT.5 경로), `/`(프로그램이 보고한 명령 목록), 서브 수, 모델 칩, 권한 칩, 전송·중지. 작업 중에도 입력을 받는다.
- **실행 그래프:** 메인에서 서브가 갈라졌다 합쳐지는 레인. 행을 고르면 해당 에이전트의 단계를 보여 준다. 서브가 없으면 패널을 열지 않는다.
- **승인 카드:** 명령이나 경로, 이유, `이번만 허용`, `이 세션 동안 허용`(프로그램이 제공할 때만), `거부`.
- **현황판:** 채팅 탭도 `AgentBoard`와 같은 값으로 보고한다. 알림은 AT.3 경로를 쓴다.
- **터미널로 열기:** 끝난 턴에서만 활성화한다. 분리 실행기를 닫고 같은 ID로 `claude --resume`·`codex resume`을 터미널 탭에 연다.
- 공유 코드는 계층을 내린다. `features/git/unifiedDiff.ts`를 쓰려면 `lib`로 옮긴다. 기능 간 import를 만들지 않는다(§7).

## 5. 터미널 탭의 서브에이전트 표시 (AC.8)

채팅과 별개로 터미널 탭에서도 수를 표시한다. 훅의 `terminalSequence`는 OSC 777을 허용한다.

- `SubagentStart`, `SubagentStop` 훅이 `OSC 777;DachsTerm;agent;start|stop;<id>;<type>`을 보낸다. 값은 AT.2의 `id` 문자 규칙으로 검사하고 탭당 64개로 제한한다.
- 표시할 수 있는 것은 종류, 경과 시간, 상태뿐이다. 현재 단계는 채팅 탭에서만 보인다.
- 훅은 앱이 설치하지 않는다. `AgentHookGuide`의 복사용 예시에 추가하며, stdin JSON을 읽어야 하므로 지금의 고정 출력보다 길어진다.
- 구현 전 `hooks` 문서 원문과 실제 동작을 확인한다.

## 6. 작업 순서

engineering-rules §4는 제품 코드가 호출하지 않는 명령과 함수를 남기지 못하게 한다. 그래서 백엔드만 먼저 병합하지 않고, 작업 ID마다 화면에서 쓸 수 있는 데까지 세로로 자른다(2026-11-10 변경).

| ID | 내용 | 합격 기준 |
|---|---|---|
| AC.0 | 실측 | **완료.** Mac 로컬 파이프와 실제 SSH(시스템 `ssh`) 실측 |
| AC.1 | 첫 단위: 연결 트리 **채팅으로 열기** → `claude` 텍스트 대화 왕복. 로그인 전용 연결, 분리 실행기(시작·붙기·보내기·닫기), Claude 어댑터의 본문·턴 끝, 최소 채팅 탭(대화 목록과 입력창) | 앱의 russh 경로로 실제 SSH 왕복, 탭을 닫으면 서버 정리, 연결이 끊겨도 서버의 턴 유지 |
| AC.2 | 도구·생각·diff 표시, 스트리밍, 긴 대화 | 기록한 스트림 단위 테스트, 500턴 대화 스크롤 |
| AC.3 | `codex` 어댑터, 서버 샌드박스 실패 안내, Windows `codex.cmd`·종료 정리 | **구현(2026-12-02).** 단위 테스트, 이 PC 실제 왕복·`codex.exe`/`codex.cmd` 트리 종료(Windows). 대기: SSH 서버 왕복과 샌드박스 안내 실측, Mac 프로세스 그룹 |
| AC.4 | 채팅 탭 배치: 분할·이동·독립 창, 현황판·알림 보고 | **구현(2026-12-02).** Windows 실제 앱에서 독립 창 이동 뒤 답 받음. 대기: OS 알림 표시, Mac |
| AC.5 | 승인·권한 전환·중단 | **구현(2026-11-10).** 실제 `claude`(앱·백엔드)와 `codex`(백엔드)에서 거부·허용 확인(Windows) |
| AC.6 | 전역 설정과 시작 화면, 세션별 열기 방식, 모델 목록 | **구현(2026-12-02).** 실제 CLI의 모델 목록(`claude` 3, `codex` 6)과 설정 모델로 왕복(Windows) |
| AC.7 | 실행 그래프 | **구현(2026-12-02).** 실제 `claude` 서브 시작·끝(Windows). 대기: 중첩 서브와 Codex 서브 스레드 실측 |
| AC.8 | 터미널 탭 서브 표시 | **구현(2026-12-02).** 훅 명령의 셸 실행 확인. 대기: 대화형 `claude`의 훅 실측 |
| AC.9 | 재접속·앱 재시작 복원·이어가기·터미널로 열기·로그 상한 | **구현(2026-12-02).** Windows 실제 앱에서 재시작 뒤 지난 채팅을 같은 세션으로 이어감. 대기: 서버 채팅 재시작 복원·터미널로 열기 실측 |
| AC.11 | SSH 키 서명·Git 자격 증명 전달(§9.3) | **구현(2026-12-02).** OpenSSH 픽스처와 가짜 `claude`로 서명·재연결 뒤 `git push` 성공(앱 경로). 대기: HTTPS 자격 증명 실측, 실제 CLI |
| AC.12 | 사용성 보강: 대화에서 찾기, 보낸 메시지 다시 쓰기, 최신으로 이동, 긴 대화 창 내기, 코드 블록 복사, 턴 경과 시간, 리뷰에서 나온 결함 수정 | **구현(2026-12-22).** Vitest, Playwright(Chromium·WebKit), Rust 단위 테스트, Mac 실제 앱의 이 PC 채팅. 대기: Windows 실제 앱 |
| AC.13 | 작업 화면: 작업 폴더·브랜치 칩, `@` 파일 지정, 명령 찾기, 추론 강도 칩, 컨텍스트 막대, 할 일 목록, 도구 종류·줄 단위 diff·생각 내용, 계획 카드·거부 사유·직접 입력 답, 그림 미리보기, 메시지 전으로 되돌리기(§9.9) | **구현(2026-12-23).** Vitest, Playwright, Mac 실제 앱에서 실제 `claude`로 확인. 대기: Windows, 서버 채팅, Codex 실제 CLI |
| AC.14 | 대화 폭·보기 방식·응답 스타일, 앱이 하는 `/` 명령, 작업 중 보내기 방식과 대기 목록, 위치·폴더를 골라 여는 새 채팅, 채팅으로 여는 폴더 즐겨찾기(§9.10) | **구현(2026-12-29).** 결과와 대기는 [검증 기록](../verification/agent-chat.md) |
| AC.10 | 문서·회귀·Mac 실기기 | **진행(2026-12-03).** 실제 CLI 검사(`probe:chat-live`)와 네이티브 채팅 검사(`test:chat-native`) 추가. 대기: 패키지된 앱, Mac 실기기, 사용자 안내서 |

## 7. 제외

| 항목 | 판단 |
|---|---|
| IDE 확장 실행 호환, `/ide` 서버 구현 | 사용자 결정으로 제외(2026-11-09) |
| 앱이 직접 모델 호출, API 키 입력 | 제외 |
| 서버 상주 서비스 설치 | 제외. 분리 실행기로 해결한다 |
| 컨텍스트·사용량 표시 | 미결정. Codex·Claude 모두 값은 스트림에 있다 |
| 한 채팅을 여러 PC에서 동시에 열기 | 후속. 입력 순서 보장이 없다 |
| Windows 서버 | 후속 |

## 9. 코드에 맞춘 구현 결정 (2026-11-10 보완)

### 9.1 연결

- 채팅은 **로그인까지만 하는 연결**을 쓴다. TL.5 네트워크 도구의 `net_tools::link`가 이미 PTY·셸·세션 로그·터널 자동 시작 없이 로그인만 한다.
- 채팅은 같은 시작·유지 로직이 필요하므로 복사하지 않는다(§4 공용화). `link::start`와 `hold`를 `ssh/login_only.rs`로 옮기고, 차이는 인자로 받는다.

  | 인자 | 네트워크 도구 | 채팅 |
  |---|---|---|
  | 유휴 종료 | 5분 | 없음(탭이 닫힐 때까지) |
  | 에이전트 전달 | 끔 | 프로필 설정(Git 자격 증명 전달 포함, AC.11) |
  | 터미널 연결 재사용 | 함 | 하지 않음. 터미널을 닫아도 채팅이 끊기지 않게 한다 |

- 연결 ID는 터미널과 같은 `Connections`의 32개 상한을 쓴다. 채팅 탭 하나가 연결 하나다.

### 9.2 IPC와 흐름

| 명령 | 하는 일 |
|---|---|
| `chat_open` | 로그인 전용 연결 시작. 상태와 로그인 질문은 기존 `Event::State`·인증 경로로 받는다 |
| `chat_disconnect` | `chat_open`이 연 연결만 닫는다. 채팅은 남는다 |
| `chat_start` | 채팅 ID와 연결 ID(채팅 자신의 것이나 터미널의 것)를 받아 경로 탐색 → 분리 실행기 시작 → 붙기. `Channel<ChatEvent>`를 받는다 |
| `chat_attach` | 끊긴 채팅을 다른 연결로 다시 붙인다. 읽던 오프셋부터 읽는다 |
| `chat_send` | 사용자 메시지 한 줄을 FIFO에 쓴다 |
| `chat_close` | 실행기 종료·폴더 삭제. 연결은 닫지 않는다(터미널 것일 수 있다) |

- 붙기는 `remote_exec::stream_refusable`에 `tail -c +<오프셋> -F`를 시간 제한 없이 건다. 줄을 자르는 `Lines`를 재사용하고, 앞 단계 마커 처리도 그대로 쓴다.
- 보내기는 `printf '%s\n' <인용한 JSON> > in`이다. 첨부가 없는 텍스트 메시지는 명령줄 길이 안에 든다. 64KiB를 넘는 메시지는 거부한다(첨부는 AT.5 업로드 후 경로로 보낸다).
- 앱 쪽 보내기는 연결별 큐로 직렬화한다. FIFO 쓰기가 `PIPE_BUF`를 넘어도 쓰는 쪽이 하나라 섞이지 않는다.
- 채팅 ID와 연결 ID는 다르다(2026-11-10 변경). 백엔드의 채팅은 연결이 끊겨도 남고, 실행기 이름, 지금 연결, 읽은 바이트 오프셋, Claude 출력 해석 상태, 답하지 않은 승인의 입력을 가진다. 오프셋은 줄을 넘길 때마다 원자적으로 늘어 읽기를 중간에 끊어도 다음 붙기가 정확히 이어진다.
- 끊기면 붙기 채널만 다시 연다. 에이전트가 끊긴 동안 끝났으면 붙기 스크립트가 남은 출력을 한 번 읽고 끝난다.

### 9.3 SSH 키 서명과 Git 자격 증명 (AC.11)

분리 실행된 CLI의 `SSH_AUTH_SOCK`과 Git 자격 증명 소켓은 시작한 연결의 것이다. 연결이 끊기면 사라지고 다시 붙은 연결의 새 소켓은 이미 떠 있는 프로세스가 모른다. tmux 재접속과 같은 문제다(developer-workflow §10의 "고정 경로 소켓" 후보).

- 실행 폴더에 `agent.sock`, `git.sock` 링크를 두고 CLI에는 이 고정 경로를 환경 변수로 준다. 붙을 때마다 그 채널의 소켓으로 `ln -sfn`한다.
- 끊긴 동안 서명 요청은 실패한다. 다시 붙으면 다음 요청부터 성공한다. 실측해서 기록한다.
- 구현(AC.11): Git 링크는 서버 `$HOME`이 소켓 경로 규칙에 맞을 때만 만든다. agent는 채널마다 요청해야 하므로 붙기의 읽기 채널에서 요청한다. 서명·자격 증명 카드는 채팅 탭에 뜨고, 터미널 연결을 함께 쓰는 채팅은 그 터미널 탭에 뜬다. 독립 창으로 옮긴 채팅의 자체 로그인 요청은 카드가 뜨지 않고 시간 제한으로 거절된다(후속).

### 9.4 저장

- 채팅 기록(AC.9 구현): `storage/chats.rs`의 `chats(id, profile_id, program, folder, session, runner, stop, hidden, created_at, used_at)`. 이 PC 채팅도 이어가도록 `profile_id`는 NULL을 허용하고(세션 삭제 시 CASCADE), `title`은 두지 않고 프로필 이름·폴더로 만든다. `PRAGMA user_version` 4→5. 대화 내용은 저장하지 않는다. 서버 로그와 CLI 대화 기록이 원본이다.
- 세션별 열기 방식: 프로필 JSON에 `openAs`(`terminal`, `chat`, 없으면 전역 설정)를 `serde(default)`로 더한다(AC.6). 이관 형식 v2는 `additionalProperties: false`라서 이 값은 내보내지 않는다. 기기마다의 표시 선호로 다룬다.
- 전역 기본값: `dachsterm.chatDefaults`(localStorage, 읽을 때 검증). 프리셋과 같은 방식이다.

### 9.5 화면

- 탭: `workspaceLayout.ts`의 유니온에 `{ kind: 'chat'; id: string }`를 더하고, 열기·닫기는 `useReviewTabs`와 같은 `app/useChatTabs.tsx`가 맡는다. `App.tsx`는 순증 없이 훅 호출로만 연결한다.
- 기능 폴더: `src/features/chat/`(`ChatPane.tsx`, `chatEvents.ts` 순수 상태 축약과 테스트, `chat.css`).
- 긴 대화(AC.12): 최근 200개 항목만 그리고, 맨 위까지 스크롤하면 200개씩 더 그린다(`useThreadView.ts`). 대화 끝을 떠나면 창의 시작을 고정해 읽는 곳 위의 항목이 빠지지 않게 하고, 끝으로 돌아오면 다시 최근 200개로 줄인다. 접힌 도구 결과는 펼칠 때 그린다.
- 찾기(AC.12): 항목 목록 전체를 문자열로 찾고(`chatFind.ts`, NFC·소문자) 결과 항목만 창을 넓혀 그린다. 글자 표시는 DOM을 바꾸지 않는 CSS Custom Highlight API를 쓰고, 지원하지 않는 엔진에서는 항목 테두리만 표시한다. 찾기 상태와 쓰다 만 글은 `ChatSession.view`가 가져 칸을 옮겨 다시 그려도 남는다.
- 승인 카드와 도구 호출(AC.12): `approvalAsked`가 도구 호출 ID(`call`)를 싣는다. 그 호출의 `toolFinished`가 오면 백엔드는 보관한 입력을 버리고 화면은 답하지 않은 카드를 닫는다. 도구 시작은 쓰던 답만 끝내고 다른 실행 중 도구와 대기 중 카드는 건드리지 않는다.
- 진입점: §9.7을 따른다.
- 모델 목록: `claude`는 `--help`의 별칭(`opus`, `sonnet`, `haiku`, `fable`)을 `agentOptions.ts`에 둔다. `codex`는 앱 서버의 `model/list`로 받는다(AC.6).

### 9.9 작업 화면 (AC.13, 2026-12-23)

편집기 확장의 채팅 화면에 있는 것 가운데 빠져 있던 것을 넣었다. 새 정규화 이벤트는 `started.cwd`, `thinkingDelta`, `toolStarted.body`, `approvalAsked.plan`, `todos`, `mark`다.

- **작업 위치 명령은 채팅 ID로 받는다.** `chat_git_refs`·`chat_checkout`·`chat_files`(`chat/workplace.rs`)는 채팅 항목에서 Git 호스트(서버 채팅은 그 채팅의 연결, 이 PC는 앱이 찾은 git)를 정해 기존 `git_diff::refs`·`git_apply::apply`를 부른다. 화면은 연결 ID나 `Source`를 몰라도 되고, 채팅 기능이 Git 기능의 화면 코드를 import하지 않는다.
- **브랜치 전환은 막히면 멈춘다.** 커밋하지 않은 변경이 막으면 이유만 알리고 stash·버리기는 하지 않는다. 턴 중에는 바꾸지 않는다(에이전트가 쓰는 파일이 바뀐다).
- **작업 폴더 이동**은 에이전트를 끝내고 새 폴더에서 다시 시작하는 것이다. `claude` 2.1.354는 `--resume`이 다른 폴더에서도 같은 세션을 이으므로 대화를 잇고, `codex` 스레드는 시작한 폴더에 묶이므로 새 대화로 시작한다. 시작 명령이 실패하면 원래 폴더에서 원래 대화를 이어 다시 시작한다(`chatMoves.ts`). `claude` 2.1.16은 다른 폴더에서 `No conversation found with session ID`로 첫 메시지에서 끝난다(시작은 성공한다). 버전이나 오류 문구로 가르지 않고, 옮긴 뒤 답이 오기 전에 에이전트가 끝나면 원래 폴더로 돌아가 대화를 잇고 보낸 메시지를 입력창에 되돌린다.
- **되돌리기는 대화만.** `claude`의 `--resume <세션> --resume-session-at <assistant 줄 uuid>`를 쓴다. 백엔드는 메인 에이전트의 assistant 줄마다 `mark{id}`를 보내고, 화면은 사용자 메시지마다 그 직전의 mark를 `after`로 기억한다. 되돌리면 `after` 위치에서 이어 가는 에이전트를 새로 시작한다. 이 채팅에서 시작한 대화의 첫 메시지는 새 대화로 시작한다. 파일 되돌리기(`--rewind-files`)는 쓰지 않는다: 서버 채팅과 Codex에서 같은 보장을 줄 수 없고, 사용자 파일을 앱이 되돌리는 일은 범위 밖이다. Codex에는 버튼을 보이지 않는다.
- **할 일 목록**은 `TodoWrite`(전체 교체), `TaskCreate`/`TaskUpdate`(증분, 결과의 `#N`으로 ID를 맞춤), Codex `turn/plan/updated`(전체 교체)를 `chat/todos.rs`가 한 목록으로 만든다. 서브에이전트의 것은 메인 목록에 넣지 않는다.
- **생각 내용**은 올 때만 보인다. `claude` 2.1.354의 `thinking_delta`는 글 없이 토큰 수만 오는 경우가 있어 비어 있으면 시간만 표시한다. Codex는 `item/reasoning/summaryTextDelta`·`textDelta`를 쓴다. 생각 하나에 16,000자까지 둔다.
- **거부 사유**는 `claude`의 `can_use_tool` 응답 `message`로 간다(4,000자까지). Codex 승인 응답에는 글을 실을 자리가 없어 입력 칸을 보이지 않는다.
- **줄 단위 diff**는 화면에서 LCS로 만든다(`chatDiff.ts`). 양쪽 줄 수의 곱이 40만을 넘으면 비교하지 않고 전부 빠지고 들어온 것으로 보인다. `MultiEdit`은 백엔드가 고친 곳들을 `⋯` 줄로 이어 보낸다.
- **`@` 파일 목록**은 `git ls-files -co --exclude-standard`, 저장소가 아니면 깊이 6까지(서버는 `find`, 이 PC는 `ignore` 크레이트)로 2만 개까지 받는다. 화면은 한 번 받아 두고 턴이 끝나면 버린다.
- **그림 미리보기**는 열린 채팅의 메모리에만 둔다. 백엔드가 12MiB 이하의 PNG·JPEG·GIF·WebP를 data URL로 주고 화면이 긴 변 320px JPEG로 줄인다. 저장하지 않으므로 다시 연 채팅에는 없다.

### 9.10 보기·보내기·작업 폴더 (AC.14, 2026-12-29)

- **보기 설정은 앱의 것, 응답 스타일은 에이전트의 것이다.** 폭·보기 방식·보내기 키는 `dachsterm.chatView`(`chatPrefs.ts`) 하나로 모든 채팅에 적용한다. 작업 중에 보내는 방식은 설정이 아니라 메시지마다 고르며, 키는 `Enter`=바로 반영, `Ctrl/Cmd+Enter`=끝나면 보내기로 고정한다(2026-12-29 사용자 결정). 응답 스타일은 채팅마다 다르고 `claude`에 묻는다. 시작할 때는 `initialize` 뒤, 대화 중에는 바로 `apply_flag_settings {outputStyle}`을 보내고, 다음 `init` 줄의 `output_style`이 실제 값이다. 사용자의 `claude` 설정 파일은 바꾸지 않는다. Codex에는 같은 개념이 없어 항목을 보이지 않는다.
- **요약 보기는 화면에서만 접는다**(`chatRows.ts`). 상태와 기록은 그대로이고, 답을 기다리는 승인 카드는 접지 않는다.
- **대기 목록은 앱이 가진다**(`chatQueue.ts`). `claude`는 턴 중에 받은 메시지를 스스로 끼워 넣지만 대기·수정·취소를 알려 주지 않고 Codex는 규칙이 다르다. 앱이 턴 종료를 보고 하나씩 보내면 두 에이전트에서 같게 동작한다. 사용자가 멈췄거나 실패한 턴 뒤에는 남은 메시지를 보류한다. 앞 결과를 전제로 쓴 메시지일 수 있기 때문이다. 앱을 다시 시작하면 남기지 않는다(대화 내용은 저장하지 않는다는 기준).
- **앱 명령이 같은 이름의 에이전트 명령을 대신한다**(`chatCommands.ts`). `/config`, `/output-style`처럼 CLI 화면이 필요한 명령은 채팅에서 보여 줄 것이 없다. `/clear`는 새 채팅을 열고 옛 탭을 닫는다. 대화를 지우지 않으므로 지난 채팅에서 이어 갈 수 있다.
- **폴더 즐겨찾기는 터미널과 채팅이 한 목록을 쓴다**(`folderFavorites.ts`의 `chat`). 이 PC의 채팅은 셸이 필요 없어 특정 셸 대신 `pc`를 위치로 저장하고, 그 항목을 터미널로 열면 첫 셸을 쓴다.

### 9.8 Codex 어댑터 (AC.3, 2026-11-10)

- 프로그램 분기는 `chat/program.rs` 한 곳에 둔다. `Program`(`claude`/`codex`)이 실행 인자와 읽기 상태를 정하고, `chat.rs`의 명령은 두 프로그램에 같다. `chat_start`·`chat_start_local`이 `program` 인자를 받는다(새 명령 없음).
- Codex는 앱이 요청 ID로 묻고 답을 받으므로 읽기 상태(`codex::Reader`)가 요청을 만든다: 각 요청의 용도, 대화 `threadId`, 실행 중 턴 ID, 다음 턴에 실을 모델·노력·권한 모드. 시작 줄 `initialize` → `initialized` → `thread/start` → `account/read` → `model/list`를 답을 기다리지 않고 차례로 쓴다(실제 CLI에서 확인).
- 모델·노력·권한 모드는 Codex가 다음 `turn/start`에서 받는다. 그래서 바꾸면 앱이 바로 `Effort`·`Mode` 이벤트를 채팅에 보낸다(`Chat.events`). Ultracode는 Codex에 없어 숨기고 명령은 거부한다.
- 승인: `item/commandExecution/requestApproval`(Bash), `item/fileChange/requestApproval`(Edit, 파일 이름은 앞선 `fileChange` 항목에서), `item/permissions/requestApproval`, `item/tool/requestUserInput`(질문, 답은 질문 ID로), `mcpServer/elicitation/request`을 승인 카드로 보인다. 거부는 `decline`이다. 앱이 답할 수 없는 요청(토큰 갱신 등)은 무시한다.
- 서브에이전트 스레드의 항목·턴은 메인 대화에 넣지 않고, `subAgentActivity`로 시작·끝만 보인다. 서브의 승인 요청은 답해야 진행되므로 카드로 보인다.
- 사용량: `thread/tokenUsage/updated`로 컨텍스트 사용률과 턴 사용량을, `account/rateLimits/*`로 사용량 창(기간으로 5시간·7일 이름)을 보인다. 비용은 Codex가 주지 않아 0이다.
- 진입점: 제목 줄 팝오버의 **에이전트**(`claude`/`codex`)가 새 채팅의 프로그램이다(파일 트리 **여기서 채팅 열기** 포함). **채팅으로 열기…** 대화상자는 프로그램을 따로 고른다. 최근 작업 영역은 프로그램까지 기억하고(`dachsterm.chatLaunch`, 프로그램이 없는 이전 값은 `claude`), 탭 이름은 `codex`일 때만 `채팅 · <위치> · codex`다.

### 9.7 진입점과 작업 영역 (2026-11-10 사용자 결정)

- **작업 영역 = 위치 + 폴더.** 위치는 "이 PC" 또는 저장된 SSH 세션이다. 채팅은 만들어질 때 작업 영역이 정해지고 바뀌지 않는다. 여러 채팅이 서로 다른 작업 영역에서 동시에 돈다.
- **채팅은 탭이다.** 터미널 탭처럼 여러 개를 열고 분할·이동한다. 상시 사이드바 탭은 두지 않는다.
- **제목 줄 아이콘**(자체 아이콘, 외부 로고 아님)과 `Ctrl/Cmd+Shift+A`: 새 채팅, 위치 모드, 최근 작업 영역, 열린 채팅 목록을 담은 팝오버를 연다. 처음 정한 `Shift+L`은 이미 로컬 터미널 단축키여서 사용자 결정으로 A(Agent)로 바꿨다(2026-11-10). 입력을 기다리는 채팅 수를 아이콘에 표시한다.
- **새 채팅 위치 모드:** 기본은 **현재 탭 따라가기**다. 보고 있는 터미널 탭의 위치(SSH 세션 또는 이 PC)와 셸의 현재 폴더(파일 트리가 따라가는 값)를 쓴다. **고정**을 고르면 탭과 무관하게 그 작업 영역에서 열린다. 고정과 최근 작업 영역은 앱을 다시 켜도 유지한다.
- **최근 채팅(2026-11-10 사용자 요청):** 연결 트리에 접을 수 있는 **최근 채팅** 섹션을 두고 최근 작업 영역(최대 6개, 제목 줄 팝오버와 같은 `dachsterm.chatLaunch` 값)을 보인다. 클릭하면 그 작업 영역에 열린 채팅이 있으면 그 탭으로, 없으면 새 채팅을 연다. 우클릭은 **새 채팅 열기**와 **목록에서 제거**, 행의 ✕는 목록에서만 지운다(고정 위치는 유지). 채팅 탭이 아니라 열기 지름길이므로 위의 "상시 사이드바 탭 없음"과 맞는다.
- **지름길:** 사이드바 파일 트리 폴더 우클릭 **여기서 채팅 열기**는 SSH와 로컬 모두에서 그 폴더로 바로 연다. 연결 트리 SSH 세션 우클릭 **채팅으로 열기…**는 폴더를 묻는다.
- **연결 재사용:** 따라가기 모드로 연 SSH 채팅은 그 터미널 탭의 연결을 함께 쓴다(TL.5의 `Link::Reused`와 같음). OTP를 다시 묻지 않는다. 터미널을 닫으면 붙기가 끊기고 서버의 에이전트는 계속 돈다. 다시 붙기는 AC.9다. 터미널이 없는 경우(연결 트리, 고정)는 로그인 전용 연결을 새로 연다.
- **실행 위치:** SSH 채팅의 에이전트는 서버에서 돈다. 로컬 `claude`가 원격을 조작하지 않는다(IDE의 원격 개발 방식과 같다). 서버마다 CLI 설치와 로그인이 필요하다.
- **이 PC:** 앱이 `claude`를 자식 프로세스로 직접 실행한다. FIFO와 분리 실행은 쓰지 않으며 앱을 끝내면 함께 끝난다. 경로는 `login_path`가 적용된 `PATH`와 `~/.local/bin`에서 찾는다. WSL 탭의 채팅은 후속이다.

### 9.6 검증

- 단위: 어댑터는 AC.0·AC.1에서 기록한 스트림의 **형태만 남긴** 샘플로 테스트한다. 대화 원문과 계정 정보는 저장소에 넣지 않는다. 실행기 스크립트 생성, 인용, ID 검사도 단위 테스트한다.
- 네이티브(Windows): 서버 채팅은 `run-engine-probe.mjs --native`의 에이전트 단계(`verify-chat-native.mjs`의 `checkChatForwarding`)가 OpenSSH 검사 서버에 **stream-json을 말하는 가짜 `claude`**를 두어 로그인 없이 돈다. SSH는 실제이고 CLI만 대역이므로 결과는 "앱 경로 검증"으로 기록한다. 이 PC 채팅은 `npm run test:chat-native`가 로그인한 실제 CLI로 돌며 턴을 쓰므로 `verify-windows.ps1 -Native`에 넣지 않는다.
- 실제 CLI: 로그인한 일회용 서버(`dachsterm-ac1`)에서 사람이나 에이전트가 앱으로 실행하고 기록한다. Mac은 실기기에서 같은 절차를 따른다. 이 PC의 실제 CLI 백엔드 검사는 `npm run probe:chat-live`(`chat/live_tests.rs`, `#[ignore]`)다.

## 10. 공개 배포 전 확인

1. Anthropic에 GUI의 `claude -p` 구동 허용 여부 확인.
2. Codex `app-server` experimental 상태와 프로토콜 변경 대응.
3. 어댑터가 모르는 형식을 만났을 때 터미널로 안내하는 경로.
