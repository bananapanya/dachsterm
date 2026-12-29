# 에이전트 채팅 검증 기록

[설계안](../design/agent-chat.md)의 실행 결과를 적는다.

## AC.0 실측 (2026-11-09)

- **환경:** macOS 26(Darwin 25.5), `claude` 2.1.319, `codex-cli` 0.156.0. 사용자 본인 로그인. 임시 폴더에서 실행했고 Claude 모델은 `haiku`, Codex는 기본 모델이다.
- **범위:** 로컬 프로세스의 stdin/stdout 파이프로 CLI를 직접 구동했다. **실제 SSH 채널은 거치지 않았다.** 파이프를 닫아 끊김을 흉내 냈으므로 sshd의 실제 동작은 대기다.
- **승인 측정 조건:** 처음 실행은 사용자 설정(허용 목록·훅)이 승인을 처리해 승인 요청이 나오지 않았다. 승인·대기열·중단은 `--setting-sources project --permission-mode manual`로 다시 쟀다.

### Claude (`claude -p --input-format stream-json --output-format stream-json --verbose`)

| 항목 | 결과 |
|---|---|
| 초기화 | `control_request` `initialize`에 `control_response`로 명령 목록 등이 온다 |
| 한 프로세스의 여러 턴 | 된다. 턴마다 `system/init`과 `result`가 온다 |
| 스트리밍 | `--include-partial-messages`로 `stream_event`가 오고 `parent_tool_use_id`가 붙는다 |
| 승인 요청 | `--permission-prompt-tool stdio`면 `control_request` `can_use_tool`이 온다. 키: `tool_name`, `input`, `description`, `display_name`, `tool_use_id`, `blocked_path`, `permission_suggestions` |
| 허용 | `{behavior:"allow", updatedInput}`로 명령이 실행됐다 |
| 거부 | `{behavior:"deny", message}`로 실행되지 않았고 `tool_result`가 오류로 왔다. 파일도 생기지 않았다 |
| 작업 중 입력 | 도구 실행 중 보낸 사용자 메시지는 **같은 턴에 합쳐졌다**(`result` 1건, 답은 뒤 지시를 반영) |
| 중단 | `control_request` `interrupt`에 즉시 응답(`still_queued: []`). `result` `error_during_execution`, 실행 중이던 명령의 뒤 동작은 일어나지 않았다 |
| 서브에이전트 | `system/task_started`(`task_id`, `tool_use_id`, `subagent_type`, `description`, `spawn_depth`, `task_type:"local_agent"`), `task_updated`, `task_notification`(`status`, `summary`, `usage`). 서브의 메시지에는 시작한 도구 호출 ID가 `parent_tool_use_id`로 붙는다(`--forward-subagent-text`) |
| 백그라운드 명령 | `task_type:"local_bash"`, `is_backgrounded`, `background_tasks_changed`. 서브에이전트와 `task_type`으로 구분해야 한다 |
| 세션 도중 모드 변경 | `set_permission_mode`가 동작한다. `bypassPermissions`는 `--allow-dangerously-skip-permissions` 없이 시작하면 `error_code:"bypass_not_launched"`로 거부되고, 그 옵션으로 시작하면 성공한다 |
| 사용자 훅 | 사용자 설정의 훅이 `system/hook_started`, `hook_response`로 스트림에 나타난다 |

### Codex (`codex app-server`, stdio JSON-RPC)

| 항목 | 결과 |
|---|---|
| 시작 | `initialize` → `initialized` → `thread/start`. 응답에 모델, 승인 정책, 샌드박스가 온다 |
| 항목 흐름 | `item/started`, `item/completed`(`userMessage`, `agentMessage`, `commandExecution`, `reasoning`, `collabAgentToolCall`, `subAgentActivity`), `item/agentMessage/delta` |
| 승인 요청 | 서버가 `item/commandExecution/requestApproval`을 요청으로 보낸다. `{decision:"accept"}` 응답으로 실행됐고 `serverRequest/resolved`가 왔다 |
| 작업 중 입력 | `turn/steer`로 보낸 지시가 명령 뒤 `userMessage`로 같은 턴에 들어갔다 |
| 중단 | `turn/interrupt`에 즉시 `{}` 응답, `turn/completed` 상태 `interrupted` |
| 서브에이전트 | `subAgentActivity`(`kind: started/completed`, `agentThreadId`, `agentPath`). 서브도 자기 `threadId`로 `turn/started`, `turn/completed`를 보낸다 |
| **주의** | `turn/completed`를 `threadId`로 거르지 않으면 서브의 종료를 메인 턴 종료로 오인한다. 첫 측정 스크립트가 이 실수로 턴 4의 중단을 잘못된 ID로 보냈고(`-32600`), 재측정으로 바로잡았다 |
| 스키마 | `codex app-server generate-json-schema`로 뽑을 수 있다. 앱 서버 자체가 experimental로 표시돼 있다 |

### 끊김

| 경우 | 결과 |
|---|---|
| Claude, 파이프를 도구 실행 중 닫음 | 진행 중이던 도구까지는 끝났고(표식 파일 생성) 18.6초 뒤 프로세스 종료 |
| Claude, FIFO와 로그 파일로 분리 실행 | 클라이언트가 사라져도 턴 완료, FIFO에 새 메시지를 쓰자 1.0초 만에 다음 턴 결과. `TERM`으로 종료 |
| Codex, 같은 방식으로 분리 실행 | 턴 완료, 다시 붙어 다음 턴 완료 |

분리 실행 명령: `nohup sh -c 'exec <CLI> <>in >out.jsonl 2>err.log' &`. `<>`로 FIFO를 읽기·쓰기로 열어 쓰는 쪽이 모두 닫혀도 EOF가 되지 않는다.

### 대기

- `root` 계정의 `--dangerously-skip-permissions` 동작.
- 승인의 "세션 동안 허용"(`permission_suggestions`의 적용 형식, Codex `acceptForSession`).
- Codex의 `auto_review`가 `--approve-for-me`와 같은지.
- Windows 앱에서의 동작, Mac 실기기 앱.

## AC.1 실제 SSH 실측 (2026-11-10)

- **환경:** Mac의 Docker 일회용 서버. `tests/openssh` 이미지에 `claude` 2.1.321(공식 설치 스크립트, `~/.local/bin`)과 `codex-cli` 0.167.0(npm, `/usr/local/bin`)을 더했다. 사용자가 컨테이너 안에서 직접 로그인했다. 이미지 정의는 저장소에 넣지 않았다.
- **연결:** 시스템 `ssh`의 실행 채널(`-F /dev/null`, 이 검사용 일회용 키). 앱의 russh 경로가 아니다. 끊김은 클라이언트 `ssh` 프로세스를 강제 종료해 만들었다. 망이 조용히 끊기는 경우(FIN 없음)는 재지 않았다.
- 분리 실행기는 설계안 §2.1의 `nohup sh -c 'exec "$@" <>in >out.jsonl 2>err.log'`, 위치는 `$HOME/.cache/dachsterm/chat/<id>`다.

| 항목 | 결과 |
|---|---|
| 경로: 실행 채널 그대로 | `codex`만 찾음. `claude`(`~/.local/bin`)는 못 찾음 |
| 경로: `$SHELL -lc` | 둘 다 찾음 |
| 경로: `$SHELL -ic` | `claude`를 못 찾음(설치 스크립트가 로그인 셸 설정에 경로를 넣음) |
| 직접 연결, 명령 중 클라이언트 종료 | 서버의 `claude`가 명령을 끝내고(표식 생성) 그 뒤 종료. 로컬 파이프 실측과 같다 |
| 분리 실행, 승인 대기 중 끊김 | 20초 뒤에도 살아 있고 명령은 실행되지 않았다. 다시 읽은 로그에서 `tool_result`가 없는 `can_use_tool` 1건을 찾아 허용하자 실행되고 턴이 끝났다 |
| 분리 실행, 명령 중 끊김 후 바이트 오프셋으로 다시 붙기 | 25초 뒤 다시 붙어 `result`를 받았다. 표식 생성. 끊긴 동안의 출력을 잃지 않았다 |
| 세션 도중 위험 모드 전환 | `--allow-dangerously-skip-permissions`로 시작한 세션에서 `set_permission_mode bypassPermissions` 성공 |
| 종료와 정리 | `TERM`으로 종료, 폴더 삭제, 남은 프로세스 없음 |
| `codex`, 분리 실행, 승인 대기 중 끊김 | 20초 뒤에도 살아 있고 명령은 실행되지 않았다. 다시 읽은 로그에서 `serverRequest/resolved`가 없는 `requestApproval` 1건을 찾아 `accept`로 답하자 실행되고 턴이 끝났다 |
| `codex`, 명령 중 끊김 후 바이트 오프셋으로 다시 붙기 | 25초 뒤 다시 붙어 메인 스레드의 `turn/completed`를 받았다. 표식 생성 |
| `codex`, 종료와 정리 | `TERM`으로 종료, 폴더 삭제, 남은 프로세스 없음 |
| **`codex` 샌드박스** | `workspace-write`에서 명령이 `bwrap: No permissions to create a new namespace`로 실패했다(exit 1). 턴은 `completed`로 끝나 실패가 턴 상태에 드러나지 않는다. `danger-full-access`에서는 실행됐다. 비특권 user namespace를 막은 컨테이너·서버에서 Codex의 기본 모드는 명령을 실행하지 못한다 |

- `codex`는 처음에 서버 로그인이 되지 않아 401로 실패했고, 사용자가 다시 로그인한 뒤 위 결과를 얻었다.
- 분리 실행으로 띄운 `codex` 0.167.0은 Node 18(Debian bookworm)의 npm 설치본이다.
- `pgrep -fc 'claude -p'`는 검사 명령의 셸 자신도 센다. 숫자는 그만큼 빼서 읽었다.
- systemd의 `/run/user/<uid>`는 마지막 세션이 끝나면 지워질 수 있어 실행 폴더로 쓰지 않는다. 컨테이너에 systemd가 없어 재지 못했다. `KillUserProcesses=yes`인 서버에서는 분리 실행도 로그아웃 때 종료될 수 있다(tmux와 같음).

## AC.1 첫 단위 구현 (2026-11-10, `1c1661b`)

- **범위:** 연결 트리 SSH 세션 우클릭 **채팅으로 열기** → 로그인 전용 연결 → 서버에서 `claude` 경로 탐색과 분리 실행 → 텍스트 왕복. 탭을 닫으면 실행기를 끝내고 폴더를 지운다. 승인 화면이 없으므로 `--permission-prompts none`으로 실행해 승인이 필요한 동작은 CLI가 거부한다(AC.5에서 바꾼다).
- **구조:** `net_tools::link`의 시작·유지를 `login_only.rs`로 옮겨 네트워크 도구와 채팅이 함께 쓴다(도구는 유휴 5분, 채팅은 제한 없음). 프런트엔드의 연결 관리자는 `lib/loginLink.ts`로 내리고 도구의 `SourceLink`는 이를 상속한다. `App.tsx` 793→791줄.
- **자동 게이트(Mac, `1c1661b`):** `cargo fmt --check`, `cargo clippy --workspace --all-targets -D warnings` 통과, `cargo test --workspace` 655 통과. `npm run typecheck`, `lint`, `format:check` 통과, Vitest 108파일 1331 통과, Playwright 521 통과.
- **새 단위 테스트:** 실행기 스크립트의 ID 검사·인용·오프셋·줄 버퍼(Rust 7), Claude 출력 읽기(Rust 5), 채팅 상태 축약(Vitest 5). 기존 `net_tools::link`의 유휴 시험 3건은 `login_only`로 옮겼다.
- **미실행:** 실제 앱에서의 채팅 왕복(Mac 실기기 확인 대기), Windows 네이티브 검사(`test-chat-native.mjs`는 아직 없음), CI.
- **작업 폴더(`4b2ef0f`):** 사이드바 파일 트리의 폴더 우클릭 **여기서 채팅 열기**는 그 폴더에서 바로 연다. 연결 트리의 **채팅으로 열기…**는 폴더를 묻고 그 세션의 최근 폴더 8개를 제안한다(`dachsterm.chatFolders`). 폴더 검사는 에이전트 시작과 함께 `lib/shell.ts`의 `folderProblem`을 쓴다. 게이트: typecheck·lint·format 통과, Vitest 109파일 1335 통과, Playwright 521 통과. 실제 앱 확인은 대기.
- **이 PC 채팅(`8408b60`):** 로컬 셸 탭(WSL 제외)의 파일 트리 폴더 우클릭 **여기서 채팅 열기**로 앱이 `claude`를 자식 프로세스로 실행한다(`chat_start_local`). 경로는 `PATH`(macOS는 `login_path` 적용분)와 `~/.local/bin`, 폴더는 절대 경로이면서 실제 폴더여야 한다. 게이트(Mac): format·typecheck·lint 통과, Vitest 1335, Playwright 521, `cargo test --workspace` 658, clippy 통과. 실제 앱 확인 대기. Windows에서는 `claude.exe`만 찾는다(npm 설치본의 `.cmd`는 미지원).
- **로컬 폴더 메뉴 결함(`580cfbf`):** 사용자가 디버그 앱에서 로컬 폴더 우클릭에 **여기서 채팅 열기**가 없다고 알렸다. `LocalFilePanel`이 `folderMenu`를 쓰지 않아 앱이 넘긴 폴더 항목이 그려지지 않았다. 고친 뒤 `tests/ui/local-files.spec.ts`(새 fixture)가 수정 전 실패·수정 후 통과함을 확인했다. 게이트: typecheck·lint·format, Vitest 1335, Playwright 522 통과.

## AC.2 편집기식 채팅 화면 (2026-11-10, `2467421`)

- **범위:** `--include-partial-messages`로 답을 실시간 표시하고, 블록이 끝나면 완성본으로 바꾼다. 답은 파일 미리보기의 정화된 Markdown으로 그린다(`lib/markdown.ts`, `components/MarkdownPreview.tsx`로 옮김). 생각 시작·끝(걸린 초), 도구 호출 한 줄 요약과 결과, `Edit`·`Write`의 전후 내용을 점이 있는 단계 줄로 보인다. 작업 중에는 **작업 중지**(`chat_interrupt`, Claude `control_request interrupt`)가 보이고, 중지한 턴은 오류가 아니라 "중지했습니다."로 끝난다.
- **실측(로컬 `claude` 2.1.319, `sonnet`):** 부분 메시지 `content_block_start`·`text_delta`·`input_json_delta`·`content_block_stop`, 도구 결과의 `content`가 문자열로 왔다. 생각 블록은 이번 실행에서 나오지 않아 표준 형식(`thinking`)으로 구현하고 단위 테스트만 했다.
- **게이트(Mac, `2467421`):** format·typecheck·lint 통과, Vitest 1339, Playwright 524(새 `chat.spec.ts` 2건: 스트리밍·도구·diff·중지, 완성본 교체), `cargo test --workspace` 662, clippy 통과. fixture 스크린샷으로 배치를 확인했다.
- **대기:** 실제 앱 확인, 생각 블록 실측, 승인 카드와 권한 칩(AC.5).
- **입력창 도구(`c58e644`):** 시작할 때 `initialize`로 모델 14개·명령 58개·에이전트·권한 모드를 받는다(계정 정보는 넘기지 않고 단위 테스트로 확인). 턴마다 `get_context_usage`로 사용률과 항목별 토큰을 받는다. 모델 변경은 `set_model`(실측 성공), 추론 강도의 대화 중 변경(`set_effort`)은 CLI가 지원하지 않아 넣지 않았다. 서브에이전트는 `task_started`의 `local_agent`만 센다. `/`로 시작하면 명령 목록(화살표·Enter·Tab·Esc), 모델 칩 메뉴, 컨텍스트 원과 내역, 서브에이전트 목록. 게이트: Vitest 1341, Playwright 525(`chat.spec.ts` 3건), `cargo test --workspace` 665, clippy·format·typecheck·lint 통과. 실제 앱 확인 대기.
- **effort·권한·사용량·에이전트·복사(`d12f0f8`):** 실측(로컬 `claude` 2.1.319): effort는 `set_effort`가 없고 `apply_flag_settings {effortLevel}`이 성공하며 `get_settings`의 `effective.effortLevel`에 반영된다. `get_usage`가 세션 비용·줄 수·5시간/7일 사용률을, `rate_limit_event`가 실시간 사용률을 준다. 계정은 플랜과 이메일만 화면에 넘긴다(조직은 넘기지 않음을 단위 테스트로 확인). 권한 모드에서 생략을 고를 수 있게 `--allow-dangerously-skip-permissions`로 시작한다. 서브에이전트는 시작한 도구 호출 아래에 상태와 요약을 보인다. 대화 글자 선택, 메시지 복사 버튼, 탭 메뉴의 대화 복사(Markdown, 도구 출력 제외), 머리글 `+`와 탭 메뉴의 같은 위치 새 채팅. `App.tsx` 793줄 유지. 게이트: Vitest 1342, Playwright 526(`chat.spec.ts` 4건), `cargo test --workspace` 666, clippy·format·typecheck·lint 통과. 실제 앱 확인 대기.
- **WebKit 정렬·Ultracode(`a196912`):** 사용자가 Mac 앱에서 모델 메뉴가 가운데 정렬로 보인다고 알렸다. WebKit 버튼이 내용을 가운데에 두기 때문이며 Chromium 테스트로는 드러나지 않았다. `playwright.config.ts`에 macOS에서만 도는 WebKit 프로젝트(`*.webkit.spec.ts`)를 두고 `macos.yml`이 WebKit을 설치한다. 새 검사는 수정 전 항목 글자가 351px 안쪽에서 시작해 실패, 수정 후 통과했다. Ultracode는 실측으로 `/effort ultracode on|off`를 사용자 턴으로 보내면 켜지고 꺼지며(세션 한정, `get_settings`에는 나오지 않음), 모델 메뉴의 스위치로 넣었다. 게이트: Vitest 1342, Playwright 527(WebKit 1 포함), `cargo test --workspace` 666, clippy·format·typecheck·lint 통과. Windows CI와 실제 앱 확인 대기.
- **첨부(`3b803b4`):** 입력창 `+`(OS 파일 선택), 파일 끌어다 놓기(`useFileDrop`), 이미지 붙여넣기(`prompt_clipboard_inspect`로 확인한 이미지만, 보낼 때 같은 내용인지 다시 확인). 보낼 때 SSH 채팅은 AT.5의 `prompt_files_upload`·`prompt_clipboard_image`로 서버 `~/.cache/dachsterm/prompt/`에 올리고, 이 PC 채팅은 파일 경로를 그대로 쓰며 클립보드 이미지는 임시 폴더 `dachsterm-chat`(0700, 파일 0600, 7일 뒤 정리)에 저장한다. 메시지 끝에 "첨부한 파일:" 목록으로 경로를 붙인다. 게이트: Vitest 1345, Playwright 528(`chat.spec.ts` 5건), `cargo test --workspace` 667, clippy·format·typecheck·lint 통과. **대기:** 실제 앱의 OS 드래그, WKWebView에서 붙여넣기 이벤트에 이미지 파일이 실리는지, 원격 업로드 왕복.

## AC.5 승인 카드 (2026-11-10, `04ecd29`)

- **실측(로컬 `claude` 2.1.319, `sonnet`, `--setting-sources project`):** 질문 도구(`AskUserQuestion`)는 `can_use_tool`로 오고, `updatedInput`에 `answers: {질문: 고른 이름}`을 더해 허용하면 에이전트가 그 답을 받는다("Blue" 선택 → 답 "Blue"). 권한 제안(`permission_suggestions`, 원래 `destination: localSettings`)을 `session`으로 바꿔 `updatedPermissions`로 돌려보내도 다음 턴의 같은 명령을 다시 물었다. 설정 파일은 써지지 않았다.
- **구현:** 시작 옵션을 `--permission-prompts none`에서 `--permission-prompt-tool stdio`로 바꿨다. 요청의 입력은 Rust가 채팅별로 보관하고(`asking`), `chat_answer`가 허용(같은 입력)·질문 답(입력+answers)·거부를 돌려보낸다. 카드는 명령이나 파일, 설명, 편집 전후를 보이고 이번만 허용·이 채팅에서 묻지 않기·거부를 고른다. "이 채팅에서 묻지 않기"는 위 실측 때문에 앱이 기억한다: 파일 편집 도구는 모두, `Bash`는 같은 명령, 그 밖에는 같은 도구. 답하지 않은 카드는 턴이 끝나면 "답하기 전에 끝남"이 된다.
- **게이트(Mac, `04ecd29`):** Vitest 1346, Playwright 529(`chat.spec.ts` 6건: 이번만·채팅 동안·자동 허용·거부·질문 답), `cargo test --workspace` 669, clippy·format·typecheck·lint 통과.
- **대기:** 실제 앱에서 카드로 허용·거부, 서버 채팅의 승인, 탭·현황판의 "입력 대기" 표시(AC.4), 끊긴 동안 대기한 승인의 복원(AC.9).


## 입력 대기·제목 줄 진입점·서버 채팅 재접속 (2026-11-10, `04ecd29` 위 미커밋 트리)

- **입력 대기(AC.4 일부):** 승인이나 질문이 답을 기다리면 채팅 탭 제목 뒤에 터미널 탭과 같은 `입력 대기` 배지가, 턴이 돌면 `작업 중`이 붙는다(`chatStatus.ts`). 상태바 에이전트 현황에도 같은 값의 행(`채팅 · <위치>`)이 들어가고, 행을 고르거나 `Ctrl/Cmd+Shift+.`로 그 탭으로 간다. 현황판의 행 출처를 터미널 전용에서 `AgentSource` 목록으로 일반화했다. 독립 창의 채팅과 OS 알림은 아직 없다.
- **진입점(설계안 §9.7):** 제목 줄 채팅 아이콘과 `Ctrl/Cmd+Shift+A`(`Shift+L`은 로컬 터미널과 겹쳐 사용자 결정으로 변경)가 팝오버를 연다. 새 채팅은 **현재 탭 따라가기**(포커스된 SSH 탭의 서버와 셸 폴더, 로컬 셸이면 이 PC, 채팅 탭이면 그 옆) 또는 **고정** 작업 영역에서 열린다. 모드·고정·최근 작업 영역 6개는 `dachsterm.chatLaunch`에 저장하고 읽을 때 검증한다. 입력을 기다리는 채팅 수가 아이콘에 표시된다.
- **연결 공유:** 터미널 탭에서 연 SSH 채팅(따라가기, 파일 트리 **여기서 채팅 열기**)은 그 터미널의 연결로 시작해 OTP를 다시 묻지 않는다. 연결 트리와 고정 위치는 로그인 전용 연결을 새로 연다.
- **서버 채팅 재접속(AC.9 일부):** 채팅 ID와 연결 ID를 분리했다. 연결이 끊기면 채팅은 `disconnected`가 되고 스트리밍 중인 답, 실행 중 도구, 답하지 않은 승인 카드를 그대로 둔다(카드 버튼만 잠김). **다시 연결**은 터미널 연결이 살아 있으면 그것으로, 아니면 새 로그인으로 `chat_attach`를 호출해 읽던 바이트부터 이어 읽는다. 끊긴 동안 쓰인 출력과 그 사이 나온 승인 요청이 먼저 오고, 끊기기 전 승인은 백엔드가 입력을 보관하고 있어 다시 붙은 뒤 답할 수 있다. 에이전트가 끊긴 동안 끝났으면 남은 출력을 읽고 끝을 알린다.
- **함께 고침:** 브라우저 실행처럼 채널을 만들 수 없을 때 채팅이 "시작하는 중"에 멈추던 문제(채널 생성이 `try` 밖). `chatState.ts`가 400줄을 넘어 타입(`chatTypes.ts`)과 표시 함수(`chatText.ts`)를 나눴다. `App.tsx`는 793줄 유지.
- **실행기 스크립트 실측(Mac `/bin/sh`, 가짜 실행 폴더):** 끝난 에이전트는 오프셋 뒤 출력(`line2`, `line3`)을 읽고 종료 0, 폴더가 없으면 종료 3, 살아 있는 에이전트는 새 줄(`line4`)까지 따라가다 끝나면 종료 0.
- **게이트(Mac, 미커밋 트리):** `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -D warnings` 통과, `cargo test --workspace --locked` 670 통과(무시 3)+1. `npm run format:check`, `lint`, `typecheck` 통과, Vitest 112파일 1357 통과, Playwright 532 통과. 새 검사: `chat.spec.ts`의 끊김 중 승인 유지·터미널 연결로 다시 붙기·새 로그인으로 다시 붙기, `chat-launcher.spec.ts`(단축키, 따라갈 탭 없음 안내, 고정 저장, Esc, 새 채팅 탭), 단위 테스트(`chatStatus`, `chatPlaces`, 재접속 상태 전이, 단축키, `attach_script`).
- **`dev` 병합 후(`0565f11`, Mac):** format·lint·typecheck 통과, Vitest 112파일 1362, Playwright 533, `cargo fmt --check`·clippy 통과, `cargo test --workspace` 670+1. 늘어난 수는 병합 전 `dev`의 커밋(터미널 휠, Git 그래프) 몫이다.
- **미실행:** 실제 앱의 russh 경로로 끊고 다시 붙기(컨테이너 `dachsterm-ac1`), 터미널 연결 공유로 실제 `claude` 시작, 탭 배지와 팝오버의 실제 앱 화면(Mac WKWebView, Windows), 조용한 망 끊김(keepalive가 끊김을 알리기 전 **다시 연결**을 누를 수 없음), CI.

## 연결 트리의 최근 채팅 (2026-11-10, `6d4a8a3` 위 `feat/ac-recent-chats`)

- **내용:** 연결 트리에 접을 수 있는 **최근 채팅** 섹션(`RecentChats.tsx`). 값은 제목 줄 팝오버와 같은 `dachsterm.chatLaunch`의 최근 작업 영역이다. 클릭은 그 작업 영역의 열린 채팅으로 이동하거나 새로 열고, 우클릭은 **새 채팅 열기**·**목록에서 제거**, ✕는 목록에서만 지운다(`withoutRecent`, 고정 위치 유지). `App.tsx`는 `openChat` 줄을 `chats` 줄로 바꿔 793줄 유지.
- **게이트(Mac, 미커밋 트리):** `format:check`, `lint`, `typecheck` 통과, Vitest 112파일 1363 통과, Playwright 534 통과. 새 검사: `chat-launcher.spec.ts`의 최근 채팅(열기, 다시 클릭하면 같은 탭, 메뉴로 새 채팅, ✕ 제거와 저장, 접기), `chatPlaces.test.ts`의 `withoutRecent`. Rust 변경 없음.
- **미실행:** 실제 앱(WKWebView, WebView2)에서의 표시.

## AC.3 `codex` 어댑터 (2026-11-10, `8fee0fe` 위 `feat/ac3-codex`)

- **실측(Mac, `codex-cli` 0.156.0, 사용자 로그인, 임시 폴더 로컬 파이프):** 스키마는 `codex app-server generate-ts`로 확인했다. `thread/start` 응답에 스레드 ID·모델·노력이 온다. 진행 중인 턴에 `turn/start`를 다시 보내면 **같은 턴 ID**로 답하고 그 메시지가 같은 턴에 들어갔다(steer). 네트워크가 필요한 명령은 `item/commandExecution/requestApproval`(JSON-RPC 요청, `id` 0, `availableDecisions`에 `decline`이 없었음)로 왔고 `{decision:"decline"}`에 명령 항목이 `status:"declined"`로 끝난 뒤 턴이 이어졌다. 명령 문자열은 `/bin/zsh -lc '<명령>'` 형태다. `thread/tokenUsage/updated`(`last`, `total`, `modelContextWindow`), `account/rateLimits/updated`(`primary.windowDurationMins` 10080), `model/list`(`supportedReasoningEfforts`에 `ultra` 포함)를 확인했다. 기록은 저장소에 넣지 않았고 테스트에는 형태만 남겼다.
- **구현:** `chat/codex.rs`(요청·응답·알림), `chat/codex/items.rs`(항목·승인 요청), `chat/program.rs`(프로그램 분기). 프런트엔드는 팝오버·대화상자의 프로그램 선택, Codex 권한 모드(기본·읽기 전용·자동·권한 확인 생략), Ultracode 숨김, 탭·머리글의 프로그램 표시, 최근 작업 영역의 프로그램 저장.
- **실제 CLI 왕복(Mac, 이 PC):** `cargo test -p dachsterm --lib --locked real_codex -- --ignored` 통과(9.6초). 앱의 `local::start`·`read_lines`·`Reader`로 시작 줄을 한꺼번에 쓰고, `Started`·`Capabilities`를 받은 뒤 한 턴을 보내 `Text`와 `TurnFinished { ok: true }`까지 확인했다. 앱 화면을 거친 확인은 아니다.
- **게이트(Mac, 미커밋 트리):** `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -D warnings` 통과, `cargo test --workspace --locked` 679 통과(무시 4)+1. `format:check`, `lint`, `typecheck` 통과, Vitest 112파일 1364, Playwright 535 통과. 새 검사: `codex` 단위 테스트 9건(시작·제공 모델, 턴 설정과 합쳐지는 메시지, 거부된 첫 메시지, 서브 스레드 거르기·사용량, 명령 승인·거부, 파일 변경 카드, 질문 답, 서브에이전트·사용량 창, 셸 감싸기), `chat.spec.ts`의 Codex 채팅(프로그램 인자, 모드·노력, Ultracode 없음), `chat-launcher.spec.ts`의 프로그램 선택·저장·탭 이름, `chatPlaces` 이전 값 읽기.
- **대기:** 실제 앱 화면에서 Codex 채팅(Mac 실기기), SSH 서버의 Codex(컨테이너에 `codex` 설치·로그인 필요, 분리 실행기는 AC.0에서 Codex로 확인), Linux 서버의 샌드박스 실패 안내(`bwrap` 없는 서버에서 명령 실패 모양 실측 후 구현), Windows에서 `codex` 찾기(npm 설치는 `codex.cmd`라 지금의 `codex.exe` 탐색으로는 찾지 못할 수 있음), `auto_review`가 CLI의 자동 승인과 같은지, 선택지 없는 질문(`options: null`)에 답하는 입력.

## 실제 앱 확인과 Windows `codex.cmd` (2026-11-10, `f1add02` 위 `fix/ac3-windows-cmd`)

- **실행(Mac):** `npm run tauri -- build --debug --no-bundle`로 만든 앱과 `npm run tauri -- dev` 모두 창과 화면이 떴다. Finder 실행과 같은 최소 환경(`env -i`, `PATH=/usr/bin:/bin:/usr/sbin:/sbin`)에서도 앱이 뜨고 `claude`·`codex` 채팅이 시작됐다.
- **실제 앱 조작(Mac WKWebView, 접근성 API로 버튼 누르기):** 로컬 셸 탭 → 제목 줄 팝오버 → 에이전트 `codex` → **새 채팅**에서 탭 `채팅 · 이 PC · codex`, 머리글 `codex · zsh · 기본 셸 · ~`, 모델 `GPT-6-Astra`·사용량 `7일`·권한 `기본`이 표시됐다. 네트워크가 필요한 명령을 요청하자 생각 → 답 → `Bash curl …` 단계 → **명령을 실행할까요?** 카드가 왔고, **이번만 허용** 뒤 단계가 `완료`, 줄 `허용함 · Bash …`, 답 `Success`로 턴이 끝났다. 같은 앱에서 에이전트 `claude` 채팅도 열려 `Opus 5.5 · High`, `5시간`, 권한 `자동`이 표시됐다. 연결 트리 **최근 채팅**에 `claude`·`codex` 두 행이 `열림`으로 보였다. `claude` 채팅의 메시지 왕복은 이번에 하지 않았다(아래).
- **자동 입력의 한계:** 한국어 입력기가 켜져 있으면 System Events의 `keystroke`가 영문을 깨뜨리고(`‰un the. hell…`), 붙여넣기 키가 다른 창에 들어갈 수 있었다. 그래서 키 입력 자동화는 중단했고 버튼 누르기만 썼다. 첫 Codex 메시지가 깨진 글자로 간 것은 이 때문이며 앱 문제가 아니다. 접근성 트리는 칸이 바뀐 뒤 늦게 갱신될 때가 있어 화면은 앱 창을 맨 앞에 둔 상태의 캡처로 확인했다.
- **Windows `codex.cmd`(코드만):** npm으로 설치한 `codex`는 `codex.cmd`만 남긴다. `local::locate`가 Windows에서 `.exe`를 먼저, 없으면 `.cmd`를 찾고 npm 전역 폴더(`%APPDATA%\npm`)도 본다. `.cmd`는 Rust `Command`가 `cmd.exe`로 실행하고 안전하게 인용할 수 없는 인자는 거부한다(에이전트 인자는 고정값). 단위 테스트 `takes_an_executable_before_a_launcher_script` 통과. **Windows 실행은 대기**이고, `.cmd`로 띄운 경우 채팅을 닫으면 `cmd.exe`만 종료되고 `node`·`codex`는 입력이 닫혀 끝나는지 확인이 필요하다.
- **게이트(Mac, 미커밋 트리):** `cargo fmt --all --check`, clippy `-D warnings` 통과, `cargo test --workspace --locked` 680 통과(무시 4)+1. 프런트엔드 변경 없음.

## AC.6 전역 설정·시작 화면·세션별 열기 방식 (2026-12-02, `feat/ac6-settings`)

- **설정(설정 > 에이전트 > 채팅):** 세션 더블클릭 동작(터미널/채팅 시작 화면), 기본 에이전트, 프로그램별 권한·모델·추론 강도. 값은 `dachsterm.chatDefaults`(읽을 때 검증: 프로그램에 없는 모드, 백엔드가 받지 않는 모델·노력 이름은 버림). 기본 에이전트는 제목 줄 팝오버의 에이전트와 같은 값(`dachsterm.chatLaunch.program`)이며, 두 화면이 같은 창 안에서 바로 맞도록 `lib/storedValue.ts`(같은 창 리스너 + 다른 창 `storage` 이벤트)로 묶었다.
- **모델 목록:** `claude`는 `agentOptions.ts`의 별칭(`opus`, `sonnet`, `haiku`, `fable`)과 노력 `low`~`max`. `codex`는 채팅이 받은 `model/list`를 `dachsterm.chatModels`에 기억해 설정에 보인다. 채팅을 한 번도 열지 않았으면 "에이전트 기본값"만 있고 그 사실을 적는다. 설정 화면이 모델 목록만을 위해 `codex app-server`를 따로 띄우지는 않는다(결정, 아래).
- **새 채팅에 적용:** `chat_start`·`chat_start_local`이 `start { mode, model, effort }`를 받는다(새 명령 없음). Claude는 `initialize` 뒤 `set_model`·`apply_flag_settings`·`set_permission_mode`를 보내고 마지막에 `get_settings`로 실제 노력을 읽는다. Codex는 첫 `thread/start` 전에 모드를 정해 스레드 샌드박스(`read-only`/`workspace-write`/`danger-full-access`)와 승인 정책에 반영하고, 모델·노력은 첫 `turn/start`에 실린다. 받지 않는 값은 실행기를 띄우기 전에 거부한다.
- **시작 화면:** 시안의 "새 에이전트" 화면은 §9.7(채팅은 바로 탭으로 열림)과 겹치므로 기존 **채팅으로 열기…** 대화상자를 시작 화면으로 삼아 권한 모드 선택(설정의 기본값에서 시작, 위험 모드 경고)을 더했다. 첫 프롬프트 입력과 "이 폴더의 최근 대화"는 넣지 않았다(최근 대화는 AC.9의 재시작 후 목록에서 다룬다).
- **세션별 열기 방식:** 프로필 `openAs`(`terminal`/`chat`, 없으면 전역 설정 따름, SSH만). 설계안의 `open_as`(`terminal` 기본)와 달리 값이 없을 때 전역 설정을 따르게 했다. 시안의 "세션마다 따로 정할 수 있습니다"를 전역 기본과 함께 두려면 세 번째 상태가 필요해서다. 세션 편집의 **더블클릭하면 열기**, 연결 트리의 더블클릭·Enter, 우클릭 메뉴의 `Enter` 표시가 이 값을 따른다. 채팅으로 열면 시작 화면(폴더·에이전트·권한)이 뜬다. 이관 형식에는 넣지 않고(내보내기에서 지움), 가져오기 병합은 저장된 값을 유지한다. DB 스키마 변경 없음(프로필 JSON의 `serde(default)` 필드, `user_version` 4 그대로).
- **게이트(Windows, 미커밋 트리):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/chat src/features/agents src/features/sessions src/lib/i18n` 16파일 81 통과. Playwright `chat-settings`(새 3건), `chat`, `chat-launcher`, `connection-enter`, `session-form`, `agent-launch`, `server-scope` 46건 중 45 통과 후 새 검사 하나의 선택자(폴더 칸은 datalist라 combobox)를 고쳐 `chat-settings` 3 통과, `dialog-layout`·`ui-consistency` 60 통과. `cargo test -p dachsterm --lib --locked -- chat:: storage::open_as settings::tests::a_session_file` 42 통과(무시 1), `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo fmt --all --check` 통과.
- **새 검사:** `chatDefaults.test.ts`(검증·열기 판정·Codex 모델 기억), `program.rs`(Claude 시작 줄 순서와 거부, Codex 스레드 샌드박스·첫 턴 인자·Codex에 없는 모드 거부), `storage/open_as.rs`(SSH만, 직렬화), `settings.rs`(내보내기 제외·병합 유지), `chat-settings.spec.ts`(설정 저장과 팝오버 동기화, 세션별·전역 더블클릭, 시작 화면 모드), `chat.spec.ts`의 Codex 채팅(`start` 인자, 모델 기억).
- **대기:** 실제 CLI에서 시작 설정이 먹는지(`claude`의 시작 직후 `set_model`·`set_permission_mode`, `codex`의 `thread/start` `sandbox`와 첫 턴 모델) — 로그인한 CLI가 필요해 실행하지 않았다. Mac 실기기 화면.

## AC.9 재시작 복원·이어가기·터미널로 열기·로그 상한 (2026-12-02, `feat/ac9-restore`)

- **채팅 기록(DB):** `storage/chats.rs`의 `chats` 테이블, `PRAGMA user_version` 4→5. 열은 `id`, `profile_id`(이 PC는 NULL, 세션 삭제 시 CASCADE), `program`, `folder`, `session`(에이전트가 알린 UUID), `runner`(서버 실행기 폴더), `stop`, `hidden`, `created_at`, `used_at`. 설계안 §9.1의 `title`은 두지 않았다(프로필 이름·폴더로 매번 만든다. 대화 내용은 저장하지 않는다). `profile_id NOT NULL`과 달리 이 PC 채팅도 이어가기 위해 NULL을 허용했다. 실행기가 없는 행은 최근 100개만 남기고, 실행기가 남았을 수 있는 행은 정지될 때까지 지우지 않는다. 테이블 생성은 `chats::SCHEMA` 한 곳이며 IX.9의 `named_workspaces`(버전 미변경)와 겹치지 않는다.
- **목록:** 제목 줄 채팅 팝오버의 **지난 채팅**(열 때 `chat_history`로 읽음, 열린 탭은 제외, 세션이 지워진 행은 숨김). 클릭하면 같은 채팅 ID로 탭을 연다. 서버 실행기가 남은 채팅은 `chat_reopen`이 출력 로그를 0바이트부터 다시 읽어 화면을 복원하고(답하지 않은 승인 카드 포함) 이어서 붙는다. 실행기가 없거나 이 PC 채팅이면 `chat_start`의 `start.resume`으로 같은 세션을 새 에이전트에서 잇는다(Claude `--resume <id>`, Codex `thread/resume`). 이 경우 이전 대화는 화면에 다시 나오지 않는다(CLI 기록이 원본). 우클릭 **목록에서 제거**는 `chat_forget`.
- **재생:** Claude는 항상 `--replay-user-messages`로 시작해 사용자 메시지가 출력에 남게 했다. 리더는 이 탭에서 보낸 메시지의 메아리는 버리고, 재생 중 처음 보는 사용자 메시지만 `UserText`로 보인다(`event::Sent`). Codex는 `item/started`의 `userMessage`를 같은 방식으로 다루고, 앱이 보낸 적 없는 요청 ID의 응답 중 `thread.id`가 있으면 그 스레드를 대화로 삼으며, 새 요청 ID는 읽은 ID 뒤에서 시작한다.
- **이어가기:** 에이전트가 끝난 채팅에 세션이 있으면 **대화 이어서 시작** 버튼이 나온다(기존 **다시 연결** 자리, 상태가 있을 때만). 남은 실행기를 닫고 같은 탭에서 `resume`으로 다시 시작한다.
- **로그 상한:** 서버 `out.jsonl`이 64MiB(`runner::LOG_CAP`)를 넘은 뒤 턴이 끝나면 `LogFull`을 보내고 읽기를 멈춘다. 탭은 알림을 남기고 위의 이어가기를 자동으로 한다. 새 실행기 이전의 출력은 다음 재시작 복원에서 다시 읽히지 않는다(새 로그만 남음).
- **서버 정리:** 연결이 끊긴 채 닫은 채팅과 목록에서 지운 채팅은 `stop=1`로 남고, 그 세션으로 다음 채팅을 시작하거나 다시 열 때 백그라운드 작업이 실행기를 멈추고 행을 정리한다. 실행 스크립트는 시작할 때마다 pid가 죽었고 7일 동안 쓰인 파일이 없는 실행기 폴더를 지운다(설계 §2.1).
- **터미널로 열기:** 서버 채팅 탭 헤더 우클릭에 둔다. 세션이 있고 턴이 진행 중이 아닐 때(준비·끝남)만 활성. 채팅(실행기)을 닫고 같은 세션의 새 터미널 탭에서 `cd <폴더> && claude --resume <id>`(Codex는 `codex resume <id>`)를 실행한다. 세션 ID가 UUID일 때만 명령을 만든다. 이 PC 채팅은 대상이 아니다(로컬 셸 종류 선택이 따로 있어 결정 보류).
- **결정:** 새 IPC는 `chat_history`, `chat_forget`, `chat_reopen` 셋이다. 이어가기는 새 명령 대신 `chat_start`·`chat_start_local`의 `start.resume`(UUID만 허용)으로 했다. 앱 재시작 때 열려 있던 탭을 자동으로 다시 열지는 않는다(목록에서 고른다). 실행기 프로필은 `chat_start`가 연결의 `Control.profile`에서 읽어 프런트엔드 인자를 늘리지 않았다. `useChatTabs`가 `snapshot`·`openTab`을 받도록 바꿔 `App.tsx`는 5줄 줄었다.
- **게이트(Windows, 미커밋 트리):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/chat src/app/tabMenu.test.ts` 10파일 62 통과, `npx vitest run src/lib/i18n` 1파일 2 통과. Playwright `chat-restore`(새 3건), `chat`, `chat-launcher`, `chat-settings` 17건 중 16 통과 후 새 검사의 호출 순서 단정(턴 끝의 `chat_context`·`chat_usage` 포함)을 고쳐 `chat-restore` 3 통과. `cargo test -p dachsterm --lib --locked chat` 46 통과(무시 1, `storage::chats` 3건 포함), `cargo test -p dachsterm --lib --locked storage::` 28 통과(이행 버전 5 단정), `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과.
- **새 검사:** `storage/chats.rs`(목록 조건, 세션 유지, 나중 정지와 제거, 세션 삭제 CASCADE), `program.rs`(Claude `--resume`·`--replay-user-messages`, Codex `thread/resume`, UUID 아닌 세션 거부, 재생 메시지 표시와 메아리 제거, 재생 후 요청 ID), `runner.rs`(오래된 실행기 정리가 시작 전에 오고 살아 있는 pid는 건너뜀), `chatState.test.ts`, `chatHistory.test.ts`(열기 방식, 터미널 명령의 UUID 검사), `tabMenu.test.ts`, `chat-restore.spec.ts`(재시작 후 다시 읽기·승인·이어가기, 로그 상한 회전, 지난 채팅 목록과 제거).
- **대기:** 실제 CLI·SSH 왕복(로그인한 `claude`·`codex`와 실제 서버 필요): `--replay-user-messages` 메아리 모양과 `--resume` 시 세션 ID 유지, Codex `thread/resume` 응답과 재생 출력, 승인 대기 중 끊김 뒤 앱 재시작 복원, 64MiB 회전, 7일 정리 스크립트의 실제 셸(BusyBox `find` 포함), 터미널로 열기의 `codex resume` 화면. Mac 실기기 화면.

## AC.4 채팅 독립 창·알림 (2026-12-02, `feat/ac4-window-notify`)

- **독립 창:** 채팅 탭 헤더 우클릭의 **새 창으로 분리**(터미널과 같은 문구·자리). `chat_detach`가 메인 창에서만 받아 `chat-<채팅 ID>` 창을 `index.html?chat=<id>`로 연다. 창 생성은 `windows.rs`에서 꺼낸 `open_window`를 터미널 분리와 함께 쓴다(기존 `#[cfg(windows)]`·`#[cfg(target_os = "macos")]` 블록을 옮겼고 내용은 바꾸지 않음). 새 창은 `chat_detached_info`로 인계 정보(장소·폴더·프로그램·시작 설정·화면 상태·연결 ID·신뢰 폴더)를 한 번 받아 검증한 뒤 `ChatSession.adopt`로 이어 받는다. 서버 채팅은 같은 연결로 `chat_attach`해 탭이 멈춘 오프셋부터 읽고, 이 PC 채팅은 옮기는 동안 백엔드가 쥐고 있던 이벤트(`chat/outlet.rs`, 최대 10000개)를 순서대로 흘린다.
- **종료:** 독립 창을 닫으면(Ctrl+W 포함) 채팅이 끝난다. 탭을 닫을 때와 같고 터미널 독립 창과도 같다. 창의 `Destroyed`에서 `chat_close`와 같은 정리를 하고, 그 채팅이 직접 연 로그인 연결이면 연결도 끊는다(터미널과 공유한 연결은 유지). 창이 열리지 못하면 출력 경로를 탭으로 되돌린다.
- **알림·상태:** 독립 창은 승인·질문 대기와 턴 완료를 IX.3 활동 목록(`chat` 출처)과 OS 알림(설정 `os` 허용 시)으로 보낸다. 메인 창의 활동 목록과 에이전트 상태판이 받도록 `detachedWindowLabel`을 `(terminal|chat)-…`로 넓혔고, 상태판 행은 `useChatStatusReport`가 `useAgentStatusReport`와 같은 경로(`agent-status` 이벤트, 창 파괴 시 행 제거)로 보낸다. 항목을 누르면 그 창을 앞으로 가져온다. 메인 창 탭의 OS 알림은 이전 작업에서 이미 있었다.
- **결정:** 인계 정보는 백엔드 메모리에만 두는 불투명 JSON이고 창이 한 번 가져가면 지운다(64MiB 상한). 연결이 끊긴 서버 채팅은 새 창에서 재접속을 기다린다. 독립 창에는 탭이 없으므로 **같은 위치에서 새 채팅** 버튼을 숨긴다. 탭으로 되돌리는 기능은 터미널 독립 창과 같이 두지 않았다. `chatSession.ts`가 400줄을 넘어 장소·이름·인계 타입을 `chatPlace.ts`로, 첨부 경로 계산을 `chatAttachments.ts`로 옮겼다.
- **게이트(Windows, 미커밋 트리):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/chat src/app/tabMenu.test.ts src/lib/i18n` 11파일 65 통과, 창 이름 확장 뒤 `npx vitest run src/app/agentRows.test.ts src/lib/activity.test.ts` 2파일 15 통과, `npx vitest run src/app` 23파일 255 통과. Playwright `chat-window`(새 2건), `chat`, `chat-restore`, `chat-launcher`, `ask-agent` 26 통과, 상태 보고 단정을 더한 뒤 `chat-window` 2 통과. `cargo test -p dachsterm --lib --locked chat::` 44 통과(무시 1, `chat::outlet` 2건 포함), `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과.
- **새 검사:** `chat/outlet.rs`(옮기는 동안 쥔 이벤트의 순서와 상한), `tabMenu.test.ts`(채팅의 새 창 분리 항목), `agentRows.test.ts`·`activity.test.ts`(`chat-` 창 이름 수용, 다른 이름 거부), `chat-window.spec.ts`(인계 화면, 같은 연결로 붙기, 새 채팅 버튼 숨김, 상태판 보고와 턴 완료 뒤 행 제거, 읽을 수 없는 인계 오류).
- **대기:** 실제 앱의 창 분리(WebView2·WKWebView 창 생성, 창 닫기로 채팅 종료, 메인 창 상태판·활동 목록 수신, OS 알림 표시)는 네이티브 검사가 없어 Windows 실제 앱과 Mac 실기기 확인이 남았다. 실제 서버의 분리 중 출력 유실 여부는 로그인한 CLI와 SSH 서버가 필요하다.

## AC.7 실행 그래프 (2026-12-02, `feat/ac7-run-graph`)

- **백엔드:** `chat/graph.rs`의 `Subagents`가 실행 중인 서브에이전트(Claude는 시작 도구 호출, Codex는 스레드 기준)와 서브가 만든 도구 호출의 주인을 기억한다. 서브가 만든 호출로 시작한 서브는 그 서브의 자식이다(`AgentStarted.parent`). 서브 자신의 출력은 새 이벤트 `AgentStep`(도구 호출)과 `AgentStepDone`(성공 여부)으로만 바뀌고, 서브의 본문·생각·프롬프트는 대화에 넣지 않는다. Claude는 `parent_tool_use_id`가 있는 `assistant`·`user` 줄을, Codex는 메인이 아닌 스레드의 `item/started`·`item/completed`를 이 경로로 읽는다(`userMessage`는 보낸 메시지 메아리 대기열을 건드리지 않게 건너뜀). 주인 기록은 4096개까지이고 서브가 끝나면 지운다. `program::Reader::Claude`도 `Box`로 바꿨다(clippy `large_enum_variant`).
- **화면:** 입력창의 서브에이전트 칩을 누르면 기존 목록 대신 실행 그래프가 열린다. 첫 줄은 대화(메인 에이전트) 레인이고, 서브마다 시작 행(부모 레인에서 갈라짐)과 끝 행(부모 레인으로 합쳐짐)을 그린다. 동시에 실행 중인 서브는 빈 레인을 하나씩 차지해 나란히 놓이고, 끝난 레인은 다시 쓴다(`runLanes.ts`). 행을 고르면 그 서브의 단계(도구 이름·요약·상태)를 보여 주고, 고르지 않았으면 가장 최근에 실행 중인 서브를 보인다. 실행 중이거나 끝난 서브는 경과 시간을 표시한다. 서브가 하나도 없으면 그래프 대신 기존 안내(쓸 수 있는 에이전트)를 보인다.
- **결정:** 단계는 서브마다 최근 200개만 상태에 둔다(`keptSteps`). 단계에는 도구 출력을 싣지 않는다(서브의 결과는 기존처럼 시작한 도구 호출 아래 요약으로 보임). 앱이 시작을 보지 못한 부모(재생 중 잘린 로그 등)는 대화의 자식으로 그린다. 서브가 끝날 때 결과가 오지 않은 단계는 서브의 성공 여부를 따른다. 그래프는 별도 패널이 아니라 기존 서브에이전트 팝오버 안에 두었다(상시 버튼을 늘리지 않음). 파일 이름은 대소문자만 다른 `RunGraph.tsx`·`runGraph.ts`가 Windows에서 충돌해 배치 계산을 `runLanes.ts`로 지었다.
- **게이트(Windows, 미커밋 트리):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/chat src/lib/i18n src/themes` 14파일 106 통과(새 `runLanes.test.ts` 3건 포함), `npx vitest run src/themes` 3파일 56 통과(토큰 검사). Playwright `chat-run-graph`(새 2건)과 `chat` 11 통과, 진단 코드를 뺀 뒤 `chat-run-graph`, `chat-window`, `chat-restore` 7 통과. `cargo test -p dachsterm --lib --locked chat::` 47 통과(무시 1, 새 3건: `graph`, Claude·Codex의 중첩·병렬), `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과.
- **대기:** 실제 CLI 왕복(로그인한 `claude`·`codex` 필요): Claude 서브 메시지의 `parent_tool_use_id`와 중첩 서브의 `task_started` 모양(설계안의 `spawn_depth`는 쓰지 않고 호출 주인으로 판단), Codex 서브 스레드 안의 `collabAgentToolCall`과 중첩 `subAgentActivity`가 어느 스레드로 오는지는 기록된 모양이 없어 기존 모양을 조합해 검사했다. 실제 앱과 Mac 실기기 화면.

## AC.8 터미널 탭의 서브에이전트 표시 (2026-12-02, `feat/ac8-terminal-subagents`)

- **훅 문서 확인(2026-12-02, Claude Code hooks 참조 원문):** `SubagentStart` 입력은 공통 필드와 `agent_id`, `agent_type`, `SubagentStop`은 여기에 `stop_hook_active`, `agent_transcript_path`, `last_assistant_message` 등이 더 온다. 두 이벤트 모두 `agent_type`으로 matcher를 건다. JSON 출력의 `terminalSequence`는 모든 이벤트에서 쓸 수 있고 OSC 0/1/2/9/99/777과 BEL만 허용하며, 대화형 화면에서만 쓰인다(`-p`·SDK에서는 무시, async 훅 불가). `SubagentStop`은 종료 코드 2면 서브의 종료를 막으므로 예시 명령은 항상 0으로 끝난다.
- **신호:** `OSC 777;DachsTerm;agent;start|stop;<id>;<type>`. `id`와 `type`은 OSC 7501의 ID 규칙(`programIds.ts`로 옮겨 함께 씀)으로 검사한다. 형식이 틀린 `DachsTerm;agent;` 보고도 이 처리기가 삼켜 일반 알림으로 넘어가지 않는다. 프로그램 상태 표시 설정이 꺼져 있으면 무시한다.
- **수명:** 탭당 64개(`maxSubagents`)까지 두고 넘치면 끝난 것부터 지운다. 같은 ID의 시작은 새로 시작한 것으로 본다. 본 적 없거나 이미 끝난 ID의 종료는 무시한다. 셸 프롬프트(OSC 133;A, 1337 CurrentDir), 연결 종료, 전체 초기화(`ESC c`) 때 `ProgramStatus.programEnded()`·`reset()`과 함께 비운다(`ProgramStatus.subagents`). `session.ts`는 늘리지 않았다.
- **표시:** 실행 중인 서브가 있을 때만 탭 이름 뒤(독립 터미널 창은 상태 배지 옆)에 `서브 N`을 보인다. 탭의 접근성 이름에도 같은 말을 넣었다. 마우스를 올릴 때 종류·실행 중/끝남·경과 시간을 최신 순으로 툴팁에 채운다. 단계는 채팅 탭에서만 보인다(설계 §5).
- **훅 예시:** `AgentHookGuide`의 복사용 예시에 `SubagentStart`·`SubagentStop`을 더했다. 앱은 훅을 설치하지 않는다. 입력 JSON을 `cat`으로 읽어 `sed`로 `agent_id`·`agent_type`만 꺼내고(허용 문자만 남김), 플러그인 에이전트 이름의 `:`는 `tr`로 `/`로 바꿔 ID 규칙을 지킨다. `jq`는 쓰지 않는다. 안내 문단을 한 줄 더했다.
- **결정:** 표시 대상은 설계대로 종류·경과 시간·상태뿐이다. `type`이 비어도 받아 "에이전트"로 표시한다(문서상 matcher가 빈 `agent_type`과 맞지 않는다는 언급이 있어 빈 값이 올 수 있음). 툴팁 시각은 렌더 대신 포인터가 올라올 때 계산해 렌더를 순수하게 두었다.
- **훅 명령 실행(Windows Git Bash, 로그인 CLI 없이):** 문서 예시 모양의 입력을 `sh -c`와 `bash -c`로 넣어 `start;agent-abc123;Explore`, `stop;def456;my-plugin/reviewer`가 나오고 종료 코드 0임을 확인했다. `last_assistant_message` 안의 `"agent_type"` 문자열이 결과를 바꾸지 않는 것도 확인했다. 같은 검사를 `agentHookShell.test.mjs`로 두었고, Node가 `/bin/sh`를 쓸 수 없는 Windows에서는 건너뛰며 macOS·Linux 게이트에서 BSD·GNU `sed`로 돈다.
- **게이트(Windows, 미커밋 트리):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/terminal src/app/SessionTab.test.tsx src/lib/i18n` 37파일 통과·1파일 건너뜀, 298 통과·1 건너뜀(새 `subagents.test.ts` 4건, `integrations.test.ts`·`agentHooks.test.ts`·`SessionTab.test.tsx` 각 1건). Rust 변경 없음.
- **대기:** 훅 실측(로그인한 `claude`가 대화형 화면에서 `SubagentStart`·`SubagentStop`을 실제로 보내는지, tmux 안에서 OSC 777이 탭까지 오는지, 실제 `agent_id` 길이가 ID 규칙의 32자 안인지), macOS 게이트에서 `agentHookShell.test.mjs` 실행, 실제 앱과 Mac 실기기 화면.

## AC.11 채팅의 SSH 키 서명·Git 자격 증명 전달 (2026-12-02, `feat/ac11-sign-forward`)

- **러너(설계 §9.3):** 세션 설정에 agent 전달이 켜져 있으면 새 러너의 에이전트는 `SSH_AUTH_SOCK=<러너 폴더>/agent.sock`으로, Git 자격 증명 전달이 켜져 있으면 `GIT_CONFIG_PARAMETERS`(터미널과 같은 `protocol::tmux_export`)의 소켓 경로를 `<러너 폴더>/git.sock`으로 시작한다. 분리 실행된 에이전트는 시작한 연결보다 오래 살기 때문에 고정 링크를 주고, 매 attach가 pid 확인 직후 `ln -sfn`으로 그 연결의 소켓을 가리키게 바꾼다(agent는 `[ -S "$SSH_AUTH_SOCK" ]`일 때만). `git.sock` 절대 경로에는 서버 사용자의 `$HOME`이 필요해 Git 전달이 켜진 경우에만 `printf '%s\n' "$HOME"`으로 한 번 묻고, `usable_path` 규칙(평범한 문자, 소켓 길이)에 맞지 않으면 Git 링크 없이 시작한다.
- **연결:** agent는 채널마다 요청해야 하므로 attach의 읽기 채널에서 `agent_forward::request`를 보낸 뒤 실행한다(`remote_exec::stream_forwarding`). 채팅 자체 로그인(`login_only`)에 `Start.forward`를 더해 채팅만 켠다(네트워크 도구 소스는 계속 끔). 켜면 로그인 때 agent 전달을 준비하고 `git_credential::start`로 streamlocal 소켓을 열며, 중지·유휴 종료 때 연결이 남아 있는 동안 서버의 소켓 파일을 지운다. 터미널 연결을 함께 쓰는 채팅은 그 연결의 agent·Git 소켓을 링크하고 서명·자격 증명 카드는 기존처럼 그 터미널 탭에 뜬다.
- **동작 변경:** 같은 연결에서 앞 채널이 agent 전달을 받은 뒤 뒤 채널이 거절되면 이제 로그인 키를 잊지 않고 알림도 내지 않는다(앞 채널이 계속 씀). 처음 요청이 거절된 경우는 그대로다.
- **화면:** 서명 대기열과 요청 타입을 `src/lib/signRequests.ts`(`SignRequests`)로 내리고 터미널의 `AgentSignQueue`는 이를 상속해 알림만 더한다(`agentSign.ts`·`sessionTypes.ts`는 다시 내보냄). `LoginLink`는 채널의 `agentSign`·`gitCredential`을 `signs`에, `agentNotice`를 생성자의 `told`로 보낸다. 전에는 이 이벤트가 상태 이벤트로 처리돼 링크 상태를 깨뜨릴 수 있었다. 채팅은 알림을 대화에 정보 알림으로 남기고, 현재 로그인 ID의 요청이 있으면 `ChatState.signing`을 채워 탭 배지·채팅 목록·에이전트 목록·활동 알림이 "키 서명 승인 요청"/"Git 자격 증명 승인 요청"으로 입력 대기를 보인다. 카드는 터미널과 같은 `AgentSignCard`·`GitCredentialCard`를 앱 계층의 `ChatCell`이 `ChatPane`의 `cards` 자리에 넣는다(기능 간 import 없음). `chatSession.ts`는 400줄, `useChatTabs.tsx`는 399줄로 상한 안이다.
- **결정:** 채팅을 독립 창으로 옮기면 자체 로그인의 채널은 메인 창에 남으므로, 옮긴 뒤 그 로그인에서 온 서명·자격 증명 요청은 카드가 뜨지 않고 백엔드 시간 제한으로 거절된다(후속 과제: 창 이동 때 링크 이벤트도 새 창으로 넘기기). 옮길 때 `signing`은 비워 넘긴다. 저장 형식 변경 없음.
- **게이트(Windows, 미커밋 트리):** `cargo fmt --all --check` 통과, `cargo test -p dachsterm --lib --locked -- chat:: login_only remote_exec agent_forward git_credential` 88 통과(무시 1, 새 2건: 고정 링크와 attach 재지정, Git이 이름 붙일 수 없는 홈), `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src/features/chat src/features/terminal/agentSign.test.ts src/features/tools/sourceLink.test.ts src/app src/lib` 47파일 396 통과(새 `chatSign.test.ts` 3건), `npx vitest run src/features/terminal` 35파일 통과·1 건너뜀, 291 통과·1 건너뜀. Playwright `chat-sign`(새 1건), `chat`, `chat-window` 12 통과.
- **대기:** 실제 SSH 서버에서 채팅 에이전트의 `ssh -T git@…` 서명과 `git push` 자격 증명, 연결이 끊긴 뒤 다시 attach했을 때 링크가 새 소켓을 가리키는지, BusyBox `ln -sfn`·`[ -S ]`, 로그인한 `claude`·`codex`가 `SSH_AUTH_SOCK`·`GIT_CONFIG_PARAMETERS`를 자식 명령에 넘기는지, Mac 실기기.

## AC.3 나머지: 샌드박스 실패 안내·Windows 실행과 종료 정리 (2026-12-02, `feat/ac3-codex-rest`)

- **샌드박스 실패 안내(설계 §2.2):** SSH 서버의 Codex 채팅에서 샌드박스 모드(기본·읽기 전용·자동)일 때 처음 실패한 명령(`status`가 `declined`가 아니고 `completed`·종료 코드 0이 아님) 뒤에 한 번, "출력에 bwrap이나 namespace 오류가 보이면 이 서버에서는 Codex 샌드박스를 쓸 수 없다, 권한 모드를 '권한 확인 생략'으로 바꾸거나 관리자에게 사용자 네임스페이스·bubblewrap을 요청하라"는 안내를 `Problem`으로 붙인다. 출력 문자열은 보지 않는다(규칙 §6). 이 PC의 채팅과 '권한 확인 생략' 모드에는 붙이지 않는다. 서버 여부는 `Program::prepare(start, server)`·`server_reader()`로 정하고 기록에서 다시 연 서버 채팅도 같다(`prepare`는 `chat.rs`에서 `program.rs`로 옮김).
- **결정:** 실패 원인을 구조적으로 알 수 있는 필드가 없어(bwrap 실패도 일반 종료 코드 1) 안내는 조건부 문장으로 쓰고 채팅마다 한 번만 낸다. 일반 명령 실패 뒤에도 한 번은 보일 수 있다.
- **종료 정리(Windows·macOS):** 이 PC의 에이전트를 시작할 때 Windows는 `KILL_ON_JOB_CLOSE` job에 넣고(`chat/tree.rs`, `windows-sys`의 `Win32_System_JobObjects` 기능 추가, 새 크레이트 없음), macOS는 `process_group(0)`으로 자기 프로세스 그룹을 만든다. 채팅을 닫으면 job 종료 또는 `/bin/kill -KILL -- -<그룹>`으로 에이전트가 시작한 `node`·셸·도구까지 끝낸다. 앱 종료(`RunEvent::Exit`)에서도 남은 로컬 채팅을 멈추고(`Chats::shutdown`), Windows에서는 앱이 어떻게 끝나든 job 핸들이 닫히며 정리된다. 에이전트가 job에 들어가기 전 아주 짧은 순간에 띄운 프로세스는 job 밖에 남을 수 있다.
- **실제 CLI 왕복(Windows, 이 PC, `codex-cli 0.155.1`, 미커밋 트리):** `cargo test -p dachsterm --lib --locked real_codex -- --ignored --nocapture` 통과(8.83초, `codex.exe` 탐색, 정지 뒤 프로세스 트리 4개 모두 종료). `DACHSTERM_REAL_CODEX=%APPDATA%\npm\codex.cmd`로 npm 실행기를 직접 띄운 같은 검사도 통과(8.98초, `cmd.exe`→`node`→`codex` 트리 6개 모두 종료). 대화 내용과 계정 정보는 기록하지 않았고, 실패 메시지는 이벤트 종류만 출력하게 바꿨다.
- **실측으로 고친 검사:** 0.155.1에서는 `model/list` 응답이 `thread/start`보다 먼저 와 `Capabilities`가 `Started`보다 앞설 수 있어 두 이벤트를 순서 없이 기다리게 했다. 이 계정에서는 Codex가 고른 기본 모델이 "ChatGPT 계정으로 쓸 수 없는 모델"로 거절돼(턴 `ok:false`) 검사는 `model/list`가 준 첫 모델로 턴을 보낸다. 앱에서도 Codex 설정의 기본 모델을 쓸 수 없는 계정이면 첫 턴이 그 오류로 끝나며, 사용자가 모델 메뉴에서 고르면 된다.
- **게이트(Windows, 미커밋 트리):** `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과, `cargo test -p dachsterm --lib --locked chat::` 51 통과(무시 1, 새 2건: 서버 샌드박스 안내, 프로세스 트리 종료). `tree.rs`의 macOS 경로는 같은 툴체인(1.99.1)으로 이 파일과 `tokio`만 담은 임시 크레이트를 `cargo check --tests --target aarch64-apple-darwin`으로 검사해 통과(앱 전체는 objc 빌드 스크립트 때문에 Windows에서 교차 검사 불가). `npx vitest run src/lib/i18n` 2 통과, `npm run typecheck` 통과.
- **대기:** SSH 서버의 Codex 왕복과 샌드박스 안내 실측(서버 컨테이너 안에 로그인한 `codex`가 필요한데 사용자 로그인 정보를 컨테이너로 옮기지 않는다는 조건 때문에 진행하지 않음), macOS에서 프로세스 그룹 종료 실측과 `tree` 테스트 실행(Mac 실기기·macOS 게이트).

## 실제 CLI 검사 묶음 (2026-12-03, `43ba550` 위 `feat/ac10-docs`)

- **검사:** `src-tauri/src/chat/live_tests.rs`(모두 `#[ignore]`). 앱과 같은 `Program::prepare`·`arguments`·`local::start`·리더로 로그인한 CLI를 이 PC에서 띄운다. `npm run probe:chat-live`(`cargo test -p dachsterm --lib --locked chat::live_tests -- --ignored --test-threads=1 --nocapture`)로 돈다. 실패 메시지는 이벤트 종류만 출력하고 대화 내용은 남기지 않는다. 실행 파일은 `local::locate`가 찾고 `DACHSTERM_REAL_CLAUDE`·`DACHSTERM_REAL_CODEX`로 바꿀 수 있다. 기존 `codex/tests.rs`의 실제 Codex 검사는 이 파일로 옮겼다.
- **결과(Windows, `claude` 2.1.114, `codex-cli` 0.155.1, 동작마다 짧은 왕복 1회):**
  - `claude_round_trip_and_resume`(AC.6·AC.9): 모델 목록 3개, `haiku`로 한 턴, 정지 뒤 프로세스 트리 7개 종료, `--resume`으로 같은 세션 ID를 이어 앞 턴의 답을 기억함. 8.93초.
  - `codex_round_trip_and_resume`(AC.3·AC.6·AC.9): 모델 목록 6개, 첫 모델로 한 턴, 트리 4개 종료, `thread/resume`으로 같은 스레드를 이어 앞 턴을 기억함. 18.90초.
  - `claude_approvals`(AC.5, 권한 `default`): 거절하면 파일이 생기지 않고, **이번만 허용**하면 생김. 12.28초.
  - `codex_approvals`(AC.5, 권한 `readOnly`): 같은 결과. 23.77초. 처음 문구("거절되면 다시 시도하지 말 것")로는 Codex가 샌드박스 안에서 명령을 실행해 실패한 것을 거절로 보고 승인을 요청하지 않아 두 번 시간 초과(240초)했다. 샌드박스 밖 실행을 요청하라는 문구로 바꾼 뒤 통과. 앱 동작 문제가 아니라 모델이 승인을 요청할지 스스로 정하는 `on-request` 정책 때문이다.
  - `claude_subagent`(AC.7): 서브 시작 `agentStarted`(부모 없음, 호출 ID 있음)와 `agentFinished`가 도구 호출 사이에 옴. 7.19초. "Task 도구"라고만 쓴 첫 문구에서는 `haiku`가 도구를 부르지 않아 실패했고 현재 이름 `Agent`를 쓴 문구로 통과.
- **게이트:** `cargo fmt --all --check`, `cargo clippy -p dachsterm --all-targets --locked -- -D warnings` 통과(미커밋 트리).
- **실제 앱(Windows WebView2, `43ba550`로 빌드한 `target/debug/dachsterm.exe`, 스크립트만 미커밋):** `npm run test:chat-native`(`node scripts/test-local-native.mjs --chat-only`, `scripts/verify-chat-native.mjs`). 제목 줄 팝오버의 고정 위치(이 PC, 임시 폴더)로 연다.
  - 왕복(AC.3·AC.6): `claude`(설정 기본 모델 `haiku`)와 `codex`(모델 메뉴의 첫 모델) 모두 `pong` 답을 받음.
  - 승인(AC.5, `claude` 권한 `default`): **거부**하면 `note.txt`가 생기지 않고, 다시 요청해 **이번만 허용**하면 생김.
  - 독립 창(AC.4): 탭 우클릭 **새 창으로 분리** → 새 창에 앞 대화가 보이고 새 턴의 답을 받음. 창을 닫으면 채팅이 끝남.
  - 재시작(AC.9): 앱을 끄고 같은 데이터 폴더로 다시 켠 뒤 팝오버 **지난 채팅**의 첫 항목을 열어 새 에이전트가 같은 세션을 잇고, 분리 창에서 받은 답을 기억함.
  - 실행 횟수: 4회. 1회차는 팝오버를 단축키로 여는 단계가 실패(아이콘 클릭으로 바꿈), 2회차는 승인 카드 선택자(`group`)를 고친 뒤 허용 단계에서 같은 대화의 앞선 거부를 보고 모델이 다시 시도하지 않아 실패(두 번째 요청 문구를 바꿈), 3회차는 분리 창을 닫는 호출이 창과 함께 끝나 오류로 보고됨(무시하도록 고침), 4회차 통과. 왕복은 1·2회차에서 통과해 3·4회차는 `DACHSTERM_CHAT_SKIP_ROUND_TRIPS=1`로 건너뜀.
  - **터미널로 열기**는 서버 채팅 전용이라 이 PC 검사에 넣지 않았다.
- **AC.11 앱 경로(Windows WebView2, 실제 OpenSSH 픽스처, 가짜 `claude`):** `node scripts/run-engine-probe.mjs --native --agent-only --reuse-build`의 `AC.11 chat agent forwarding` 단계(`verify-agent-terminal.mjs` → `checkChatForwarding`). 설계 §9.6대로 서버의 `~/.local/bin/claude`를 stream-json을 말하고 메시지를 셸 명령으로 실행하는 대역(python)으로 두고 끝나면 지운다. SSH·러너·agent 전달은 실제다. agent 전달을 켠 세션을 연결 트리 **채팅으로 열기…**(자체 로그인, 터미널 공유 없음)로 열고:
  - 채팅의 `git push`(ssh 원격, `BatchMode`) → 채팅 탭에 **키 서명 요청** 카드 → **이번만 허용** → 푸시 성공. 러너의 `agent.sock`이 붙기 채널의 `SSH_AUTH_SOCK`을 가리키고 에이전트 환경의 `SSH_AUTH_SOCK`이 이 링크임을 진단 출력으로 확인.
  - 채팅 연결의 `sshd`만 끊고 **다시 연결** → 링크가 새 소켓으로 바뀌어 다음 푸시도 카드 허용 뒤 성공, 원격 마지막 커밋 `c4`.
  - 결과: 위 묶음 전체 `PASS` 51줄, 종료 코드 0(이 커밋의 코드로 다시 빌드한 앱).
- **실측으로 찾은 버그(수정):** 연결의 `sshd`가 끝나면 붙기 채널은 오류 없이 닫혀(종료 상태 없음) 채팅이 "에이전트가 종료되었습니다"로 끝나고 다시 연결을 내지 않았다(서버의 에이전트는 살아 있음). 붙기 스크립트는 항상 종료 상태를 남기므로, 종료 상태 없이 닫힌 채널은 연결 끊김(`Attached::Lost` → `EndReason::Disconnected`)으로 본다(`runner.rs`, 단위 테스트 `a_channel_closed_without_an_exit_status_lost_its_connection`). AC.1부터 있던 동작이다.
- **검사 쪽 수정:** 입력창은 에이전트가 시작하는 동안에도 열려 있고 그동안 Enter는 무시되므로, 검사는 입력창이 비워질 때까지 Enter를 다시 누른다. 실패하면 화면 글자, 러너 폴더, 에이전트의 `SSH_AUTH_SOCK`·`GIT_CONFIG_PARAMETERS`, 프로세스 목록을 출력한다(`test-native.mjs`가 `AC.` 단계의 오류 문구를 숨기지 않게 함). 실행 횟수 6회: 1회차 오류 숨김, 2회차 폴더 칸 선택자, 3·4회차 진단(메시지가 보내지지 않음), 5회차 위 버그, 6회차 통과.
- **게이트:** `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과, `cargo test -p dachsterm --lib --locked chat::` 52 통과(무시 5: 실제 CLI 검사).
- **대기:** 채팅의 Git 자격 증명(HTTPS) 전달 실측(이 단계는 agent 서명만 본다), 로그인한 실제 `claude`·`codex`가 서버에서 `SSH_AUTH_SOCK`을 자식 명령에 넘기는지, BusyBox 서버, Mac 실기기.
- **대기:** 중첩 서브(서브가 시작한 서브)의 실제 모양, Codex 서브 스레드(`collabAgentToolCall`) 실측, AC.8 훅(대화형 `claude`에 훅 설정이 필요해 이 PC 전역 설정을 바꾸지 않는다는 조건으로 하지 않음).
- **마지막 회귀(Windows, `32cd001` 위 문서만 미커밋):** `npm run typecheck`, `npm run lint`, `npm run format:check` 통과. `npx vitest run src` 171파일 통과·1 건너뜀, 1751 통과·1 건너뜀. Playwright `chat`, `chat-restore`, `chat-window`, `chat-run-graph`, `chat-launcher`, `chat-settings`, `ask-agent`, `chat-sign` 32 통과.

## AC.12 사용성 보강과 리뷰 결함 수정 (2026-12-22, `feat/ac12-chat-usability`)

- **기능:** 대화에서 찾기(`Ctrl/Cmd+F`, 탭 메뉴. `chatFind.ts`·`ChatFindBox.tsx`·`findHighlight.ts`), 보낸 메시지 다시 쓰기(`promptHistory.ts`), 대화 끝을 떠나면 따라가지 않고 **최신으로**를 보이는 스크롤과 최근 200개만 그리는 창(`useThreadView.ts`), 끝난 답의 코드 블록 복사(`MarkdownPreview`의 `copyCode`), 5초 넘는 턴의 경과 시간, 쓰다 만 글을 칸 이동·독립 창 분리 뒤에도 유지(`chatView.ts`).
- **고친 결함(채팅 코드 리뷰):**
  - 도구가 시작될 때마다 다른 실행 중 도구를 `실패`로, 답하지 않은 승인 카드를 `답하기 전에 끝남`으로 바꾸던 것(병렬 도구 호출). 생각 단계는 턴이 끝나도 닫히지 않았다.
  - 승인 답을 에이전트에 보내지 못해도 카드가 답한 것으로 남고 백엔드가 요청을 지워 다시 답할 수 없던 것. 이제 카드와 보관한 입력이 되돌아온다.
  - 서버 기록을 다시 읽은 채팅에서 이미 답한 승인이 대기 중으로 돌아오던 것. `approvalAsked`에 도구 호출 ID를 싣고 그 호출의 결과가 오면 카드와 보관한 입력을 정리한다. 턴이 끝나면 보관한 입력을 모두 버린다.
  - 스트리밍 중에 메시지를 보내거나 알림이 끼면 답이 두 번 그려지던 것.
  - 보내기 실패가 그 사이 바뀐 상태(연결 끊김 등)와 새로 쓴 글을 덮어쓰던 것.
  - 독립 창으로 옮긴 채팅이 **지난 채팅**에 나와 같은 ID로 다시 열리던 것(`chat_history`가 열린 채팅을 뺀다. 작업 공간 복원도 그런 채팅은 새 대화로 연다).
  - macOS에서 이 PC 채팅을 닫을 때 에이전트가 자기 그룹으로 띄운 명령이 남던 것(`tree.rs`: 프로세스 그룹과 함께 후손 프로세스를 `ps`로 찾아 끝낸다).
  - 서버 채팅의 메시지와 승인 답을 명령줄에 실어 보내던 것. 표준 입력으로 보내므로 큰 편집 승인(입력 전체를 되돌려 보냄)도 명령줄 길이 한도에 걸리지 않고, 서버의 프로세스 목록에 내용이 보이지 않는다.
  - Codex 질문 답을 `, `로 쪼개 쉼표가 든 선택지가 깨지던 것. 팝오버를 연 칩을 다시 누르면 닫혔다 바로 다시 열리던 것.
  - 다시 읽기에서 턴 끝마다 보내던 `chat_context`·`chat_usage`를 한 번에 하나로 줄였다(`lib/oneAtATime.ts`).
- **게이트(macOS, 미커밋 트리):** `bash scripts/verify-macos.sh --only web`(typecheck·lint·format, Vitest 277파일 2,502, build, npm 감사), `--only ui`(Playwright 1,156), `--only rust`(fmt, clippy `-D warnings`, `cargo test --workspace` 1,246+105+1, 의존성 감사) 통과. 게이트 뒤 `ChatPane.tsx`의 단축키 한 줄과 검사 스크립트를 바꿨고, typecheck·lint·format·Vitest 2,502와 Playwright 채팅 spec 42를 다시 돌려 통과했다.
- **새 자동 검사:** `chatFind.test.ts`, `promptHistory.test.ts`, `useThreadView.test.ts`, `oneAtATime.test.ts`, `chatState.test.ts`(병렬 도구, 호출로 닫히는 승인, 이어 쓰는 답, 턴 시간), `tests/ui/chat-usability.spec.ts` 8건(Chromium과 WebKit 모두: 창 내기와 위치 유지, 최신으로, 숨겼다 보인 칸, 찾기, 방향키, 코드 복사, 경과 시간, 승인 정리), Rust `approval`(대기 목록), `tree`(자기 그룹의 자식, 후손 찾기), `runner`(한 줄 스크립트).
- **실제 앱(Mac WKWebView, 미커밋 트리로 빌드한 `target/debug/dachsterm`, 로그인한 `claude`·`codex`):** `npm run test:chat-native` 6단계 통과. 왕복(`claude`·`codex`), 거부·허용, 방향키로 보낸 메시지 불러오기·탭 메뉴와 `Cmd+F`의 대화에서 찾기, 독립 창 이동(쓰다 만 글 유지 포함), 재시작 뒤 이어가기. Mac에서 이 검사가 통과한 것은 처음이다. 그 전에는 검사가 PATH 앞에 둔 가짜 `claude`가 실제 CLI 대신 실행돼 돌 수 없었고, 실제 CLI를 쓰는 검사에서는 그 대역을 두지 않게 고쳤다.
- **실제 CLI 백엔드(Mac):** `cargo test -p dachsterm --lib --locked chat::live_tests::claude_round_trip -- --ignored` 통과(모델 15개, 한 턴, 이어가기).
- **실제 OpenSSH(Mac, Docker):** `node scripts/run-engine-probe.mjs --native --agent-only --reuse-build` PASS 65줄, 종료 코드 0. 서버 채팅의 메시지가 표준 입력 경로로 가짜 `claude`에 닿아 `git push` 서명 단계 둘이 통과했다. 보내기 스크립트는 이 PC의 `sh`와 FIFO로 따옴표가 섞인 360KB 한 줄이 그대로 전달되고 에이전트가 없으면 종료 코드 3을 내는 것을 따로 확인했다.
- **`main` CI가 찾은 결함(수정):** Windows CI(51069762583)의 `chat-usability.spec.ts` 한 건이 실패했다. 대화 끝을 따라가던 상태에서 바로 맨 위로 올리면, 위에 그려 넣은 이전 항목을 새 출력으로 보고 화면이 끝으로 돌아갔다. 따라가기 여부를 그린 뒤의 효과가 아니라 스크롤을 처리하는 시점에 바꾸도록 고쳤다(`useThreadView.ts`). 같은 상황을 바로 만드는 검사를 더했고, 수정 전 Mac Chromium에서 3회 중 2회 실패, 수정 후 채팅 spec 전체를 3회씩 돌려 132 통과.
- **미확인:** Windows 게이트와 Windows 실제 앱(이번 변경은 Mac에서만 돌렸다. `tree.rs`의 Windows 경로는 바꾸지 않았다). 실제 서버의 큰 승인 답 왕복, 실제 CLI에서 병렬 도구 호출과 서버 기록 다시 읽기의 화면.
- **남긴 것:** 이 탭이 보내지 않은 턴(다른 곳에서 이어진 세션, 다시 읽기 직후)은 시작 신호가 없어 `준비됨`으로 보이고 중지할 수 없다. 다시 연 Codex 채팅은 모드·모델·추론 강도와 모델 목록을 잃는다. 서버 기록 다시 읽기는 지난 턴마다 활동 목록과 알림을 낸다. 독립 창으로 옮기는 순간의 이벤트 유실 가능성, 이미지와 글을 함께 붙여넣으면 글이 빠지는 것, WKWebView에서 한글 조합 중 Enter 처리는 확인하지 않았다.

## AC.13 작업 화면 (2026-12-23, `feat/ac13-chat-surface`)

- **기능:** 작업 폴더 칩과 이동(`ChatWork.tsx`, `chatMoves.ts`), 브랜치 칩과 전환·만들기(`chat/workplace.rs`의 `chat_git_refs`·`chat_checkout`), `@` 파일 지정(`chat_files`, `chatMention.ts`), 명령을 이름 일부·설명으로 찾기, 추론 강도 칩과 메뉴, 컨텍스트 막대, 할 일 목록(`chat/todos.rs`, `ChatTodos.tsx`), 도구 종류 아이콘·`+N −M`·줄 단위 diff(`chatDiff.ts`)·서브에이전트 지시·긴 명령 본문, 생각 내용, 계획 카드·거부 사유·직접 입력 답(`ChatApproval.tsx`, `chat/approval.rs`), 첨부 그림 미리보기(`chat_attachment_picture`), 메시지 전으로 되돌리기(`--resume-session-at`).
- **CLI 실측(Mac):**
  - `--resume <세션> --resume-session-at <assistant 줄의 uuid>`는 그 줄까지로 대화를 되돌린다(`message.id`가 아니라 줄의 `uuid`). 세션 ID는 그대로이고 그 뒤 메시지는 그 지점에서 갈라져 기록된다. 2.1.16과 2.1.354 모두 된다.
  - **다른 폴더에서 `--resume`:** 2.1.354는 대화를 잇고 기록도 원래 폴더의 세션 파일에 이어 쓴다. 2.1.16은 시작은 되지만 첫 메시지에서 `No conversation found with session ID`로 끝난다. 처음 실측은 셸의 2.1.354로 했고, 앱은 검사 환경의 로그인 셸 PATH에서 먼저 잡힌 `/opt/homebrew/bin/claude` 2.1.16을 실행해 결과가 달랐다. 그래서 옮긴 뒤 답이 오기 전에 에이전트가 끝나면 원래 폴더로 돌아가 대화를 잇게 했다.
  - **2.1.16의 거부 뒤 오류:** 승인을 거부하면(사유가 있든 없든) 그 턴의 다음 API 요청이 `400 tool_use ids must be unique`로 실패한다. 앱 없이 CLI만으로 재현된다(새 세션, 이어 간 세션 모두). 2.1.354는 거부 사유를 읽고 따른다(`hot`의 반대말을 답하라는 사유에 `cold`).
  - `thinking_delta`는 글 없이 오는 경우가 많다. 그때는 시간만 보인다.
  - 이 Mac의 CLI 설정은 `Bash`를 통째로 허용하고 기본 모드가 `auto`라, 2.1.354는 셸 명령에 승인을 묻지 않는다. 검사의 거부 단계는 설정과 무관하게 묻는 계획 카드로 한다.
- **리뷰에서 나와 고친 것(독립 리뷰 1회):** 되돌린 뒤 시작이 실패하거나 폴더를 옮기면 되돌린 위치를 잃고 잊은 대화가 돌아오던 것(되돌린 상태를 `rewound`로 두고 답이 올 때까지 모든 시작에 위치를 넘긴다), 닫는 동안 다시 시작·보내기가 겹치던 것(다시 시작 첫 줄에서 `시작 중`), Codex가 옮기지 못하면 원래 스레드를 잃던 것, 다시 시작한 뒤 갱신되지 않는 할 일 목록이 남던 것, 세션이 바뀌어도 옛 위치가 남던 것, 4MiB를 넘는 `git ls-files`가 `.gitignore`를 무시하는 폴더 훑기로 넘어가던 것(16MiB까지 읽고 넘으면 빈 목록과 잘림 표시), 홈 폴더에서 `@`가 문서·사진 폴더를 훑던 것(홈은 바로 아래만, 5초 제한), 조합을 끝내는 Enter가 브랜치 전환·거부로 처리될 수 있던 것(keyCode 229), Codex 서브에이전트의 계획이 대화의 할 일 목록을 바꾸던 것. 계획 승인은 제목 줄의 승인 목록에서 답하지 못하게 했고(계획을 읽어야 한다), 계획 카드에서 **이 채팅에서 묻지 않기**를 뺐다.
- **실제 앱에서 찾아 고친 것:** 막힌 브랜치 전환이 git 원문(`error: Your local changes…`)으로 나오던 것(전환이 실패하고 폴더에 변경이 있으면 미커밋 안내), 턴 실패 사유가 `error_during_execution`뿐이던 것(CLI의 `errors` 첫 줄을 보인다), 옛 CLI에서 폴더를 옮기면 채팅이 끝나던 것(위 폴백). Playwright에서 찾은 것: 작업 폴더 패널의 `<form>`이 입력창 폼 안에 들어가 Enter가 화면을 다시 읽던 것.
- **게이트(macOS, 미커밋 트리):** `bash scripts/verify-macos.sh --only web`(typecheck·lint·format, Vitest 279파일 2,538, build, npm 감사), `--only ui`(Playwright 1,181), `--only rust`(fmt, clippy `-D warnings`, `cargo test --workspace` 1,266+105+1, 의존성 감사) 통과.
- **새 자동 검사:** `chatSurface.test.ts`(줄 단위 diff, `@` 찾기, 브랜치 선택지, 도구 종류, 새 이벤트, 명령 찾기, 되돌리기와 `rewound`), `pendingApprovals.test.ts`(계획은 채팅에서만), `tests/ui/chat-surface.spec.ts` 14건(파일·명령 찾기, 브랜치 전환·만들기·막힘, 폴더 이동과 실패 시 복귀, 옮긴 폴더에서 잇지 못하는 에이전트, Codex, 컨텍스트 막대와 할 일, 도구 펼침, 계획·거부 사유·직접 입력, 그림, 되돌리기), Rust `workplace`(파일 목록·홈 깊이·시간 제한·그림), `todos`, `tool_input`, `approval`(거부 사유·계획), `claude`(위치 표시·생각·실패 사유), `codex`(계획·추론·폴더), `program`(`--resume-session-at` 검증).
- **실제 앱(Mac WKWebView, 미커밋 트리로 빌드한 `target/debug/dachsterm`, 로그인한 CLI):**
  - `DACHSTERM_TEST_AGENT_DIR=$HOME/.local/bin npm run test:chat-surface`(`claude` 2.1.354) 5단계 통과: 브랜치 만들기·미커밋 변경으로 막힘·전환, `@`로 파일 지정, 메시지 전으로 되돌린 뒤 에이전트가 그 앞만 기억, 다른 폴더로 옮겨 대화 이어가기, 계획 카드에서 사유를 적어 거부하면 에이전트가 그 말을 따름.
  - 같은 검사를 변수 없이(2.1.16) 돌리면 앞의 3단계와 "옮기지 못해 원래 폴더로 돌아와 이어감"까지 통과하고, 마지막 거부 단계는 위 CLI 오류로 실패한다(계획 카드 수정 전 빌드에서 확인).
  - `npm run test:chat-native`(기존 6단계, `claude` 2.1.16·`codex`) 통과: 왕복, 거부·허용, 방향키·찾기, 독립 창 이동, 재시작 뒤 이어가기.
- **미확인:** Windows 게이트와 Windows 실제 앱(이번 변경은 Mac에서만 돌렸다. `chat_pick_folder`의 Windows 대화상자와 Windows의 git 실행 포함). SSH 서버 채팅의 브랜치·파일 목록·폴더 이동(원격 `find` 스크립트는 단위 테스트, git은 기존 Git 기능의 경로만 확인). 실제 CLI에서 할 일 목록·생각 내용·서브에이전트 지시·그림 미리보기·직접 입력 답의 화면(Playwright와 단위 테스트로만 확인). Codex 실제 CLI의 계획·추론 요약·폴더 이동. 한글 조합 중 Enter(사람 확인).
- **남긴 것:** 그림이 도착하기 전에 보낸 메시지에는 미리보기가 붙지 않는다. 큰 그림 여러 장을 한 번에 붙이면 미리보기를 만드는 동안 메모리를 많이 쓴다(장당 12MiB까지 읽음). 되돌리기는 대화만 되돌리고 파일은 그대로다.

## AC.13 리뷰 2차 (2026-12-23, `fix/ac13-chat-review`)

독립 리뷰 3건(백엔드, 상태 로직, 화면)의 지적을 코드로 확인해 고쳤다.

- **브랜치 전환:**
  - 폴더에 변경이 있으면 어떤 실패든 "커밋하지 않은 변경" 안내로 바뀌던 것. 이제 대상이 있고, 폴더에 변경이 있고, Git의 전환 모의 실행(`read-tree -n -m -u`)이 막힐 때만 그 안내를 하고 나머지는 Git의 말을 보인다. 시간 초과는 따로 알린다.
  - 원격에만 있는 브랜치를 짧은 이름으로 전환해 Git이 원격을 추측하던 것. 고른 원격을 지정해 추적 브랜치를 만든다(`GitAction::BranchTrack`). 두 원격에 같은 이름이 있어도 고른 쪽을 따른다.
  - 현재 브랜치가 쓴 글자를 포함하면 `Enter`가 아무 일도 하지 않던 것. 쓴 이름의 브랜치, 없으면 전환할 수 있는 첫 행을 고른다. 방향키는 고를 수 없는 행을 건너뛰고, 고른 행을 `aria-activedescendant`로 알린다(`@`·`/` 목록도).
  - 목록을 닫은 뒤의 전환 실패가 어디에도 나오지 않던 것(대화에 남긴다). 전환 중 다시 누르면 성공으로 보고 목록을 닫던 것.
- **파일 목록:** `git ls-files`가 시간 초과하면 `.gitignore`를 무시하는 폴더 훑기로 넘어가던 것(잘림 표시만), 서버의 홈 폴더를 6단계까지 훑던 것(바로 아래만), 서버 훑기의 시간 초과가 오류가 되어 `@`마다 다시 훑던 것, UTF-8이 아닌 이름과 충돌 파일의 중복 이름이 나오던 것.
- **턴 상태:** 메시지를 보내는 사이 앞 턴이 끝나거나 에이전트의 백그라운드 작업이 돌아와 시작된 턴이 `대기`로 보여 중지할 수 없고 폴더 이동·되돌리기가 열리던 것. 대기 중에 글·생각·도구 실행이 오면 작업 중으로 본다.
- **CLI가 알리는 권한 모드:** `claude` 2.1.354는 모드가 바뀌면 `system`/`status` 줄에 `permissionMode`를 싣는다(실측: `set_permission_mode` 뒤). 이 줄을 읽어, 계획 승인 뒤 에이전트가 스스로 계획 모드를 나와도 모드 칩이 맞는다.
- **그 밖:** Codex가 `sh -c '`로 끝나는 명령을 보내면 읽는 쪽이 패닉하던 것(그 채팅의 잠금이 오염됨), diff 줄 수가 줄바꿈으로 끝나는 글에서 하나 많던 것, 캐럿이 이름 중간에 있을 때 `@` 선택이 뒷부분을 남기던 것, 저장소 조회가 턴마다 겹쳐 나가던 것, 닫는 중인 탭에 에이전트를 다시 띄우던 것, 독립 창으로 옮기면 첫 메시지로 되돌릴 수 없던 것, 되돌린 직후 **터미널로 열기**가 잊은 대화까지 잇던 것(답이 올 때까지 막음), 팝오버를 닫으면 포커스가 사라지던 것(입력창으로), 되돌리기 확인의 포커스와 `Esc`, **/** 버튼이 쓴 글을 지우던 것, 제안 목록이 답이 그려질 때마다 고른 행으로 되감기던 것, Ultracode 스위치의 `Enter`가 메시지를 보내던 것, 긴 이름이 목록을 넓히던 것, 좁은 칸에서 칩이 넘치던 것, 제목 줄 승인 목록에서 계획이 "에이전트가 묻습니다"로 보이던 것, Windows에서 같은 폴더가 작업 트리와 최근 폴더에 두 번 나오던 것, 폴더 이동 실패 문구(한국어)가 돌아온 폴더를 실패한 폴더로 적던 것.
- **게이트(macOS, 미커밋 트리):** `bash scripts/verify-macos.sh` 전체 통과. Vitest 279파일 2,545, Playwright 1,184, `cargo test --workspace` 1,268+105+1, fmt·clippy·의존성 감사.
- **새 자동 검사:** Rust `workplace`(실제 git 저장소: 막힌 전환과 없는 브랜치의 구분, 두 원격 중 고른 쪽 추적, UTF-8이 아닌 이름), `git_apply`(`BranchTrack` 인자), `codex`(잘린 명령), `claude`(모드 알림). Vitest `chatSurface`(줄 수, 이름 전체 교체, `Enter`가 고르는 행, 방향키, Windows 경로), `chatState`(스스로 시작한 턴). Playwright `chat-surface` 3건 추가(브랜치 `Enter`·방향키·포커스, 닫은 뒤 실패, 스스로 시작한 턴의 중지)와 기존 검사 보강.
- **실제 앱(Mac WKWebView, 미커밋 트리의 `target/debug/dachsterm`, `claude` 2.1.354):** `npm run test:chat-surface` 5단계 통과(막힌 전환의 안내는 실제 git으로 지난다). `npm run test:chat-native`는 왕복 2건과 방향키·찾기, 독립 창, 재시작 뒤 이어가기 통과. 승인 거부·허용 단계는 이 Mac의 CLI 설정이 셸 명령을 묻지 않고 실행해 건너뛰었다(스크립트가 그 경우를 `SKIP`으로 알린다. 2.1.16이 있던 때에는 통과했다).
- **미확인:** Windows 전부. SSH 서버 채팅의 추적 브랜치·홈 폴더 목록(스크립트 문자열만 단위 테스트). 실제 CLI에서 계획 승인 뒤 모드 칩이 바뀌는 화면(줄 형식은 실측, 화면은 단위 테스트).
- **고치지 않고 둔 것:** `@낱말`이 파일 경로의 글자 순서와만 맞아도 `Enter`가 파일을 고른다(`@types/node` 같은 글은 `Esc`로 목록을 닫고 보낸다). 이름에 `/`가 든 원격은 브랜치 이름을 잘못 자른다. Codex는 거부 사유를 받지 않는다(칸이 없다). 옮긴 뒤 답이 오기 전에 독립 창으로 옮기면 옛 CLI의 원래 폴더 복귀가 이어지지 않는다. 메인 입력창의 조합 중 `Enter`는 사람 확인이 남았다.

## AC.14 보기·보내기·작업 폴더 (2026-12-29, `feat/ac14-chat-output`)

- **기능:** 대화 폭과 보기 방식(`chatPrefs.ts`, `chatRows.ts`, `ChatSteps.tsx`, `ChatViewPanel.tsx`), `claude` 응답 스타일(`chat_set_output_style`, `chat/claude/answer.rs`), 앱 명령(`chatCommands.ts`), 보내기 방식과 대기 목록(`chatQueue.ts`, `chatSend.ts`, `ChatQueued.tsx`), 위치·폴더를 골라 여는 새 채팅(`PlaceFolderFields.tsx`, `useNewChat.tsx`), 채팅으로 여는 폴더 즐겨찾기(`folderFavorites.ts`, `FavoriteRows.tsx`, `FolderFavoriteDialog.tsx`).
- **CLI 실측(Mac, `claude` 2.1.358):** `apply_flag_settings {outputStyle}`은 시작 직후와 대화 중에 모두 적용되고, 다음 턴의 `init` 줄이 바뀐 이름을 알려 준다. `cargo test -p dachsterm --lib --locked chat::live_tests::claude_output_style -- --ignored`(`Concise`로 시작, `Explanatory`로 변경, 두 턴 모두 답함) 통과.
- **게이트(macOS):** `bash scripts/verify-macos.sh --only rust`(1,291+105+1, 18건 기본 제외, 커밋 전 트리)와 `--only web`(Vitest 286파일 2,583, `75bd93f1`) 통과. Playwright(Chromium·WebKit, `75bd93f1`)는 네 샤드로 나눠 1,192건 중 1,191건 통과. 실패한 `kube-tree.spec.ts`의 `0초 전`은 디버그 빌드와 겹쳐 느려져 1초를 넘긴 것이라(단독 15회 통과) 몇 초든 받도록 고쳤다. 첫 실행에서 나온 대기 결함 2건(새 즐겨찾기 테스트, `api-request.spec.ts`)도 고쳤다.
- **의존성:** 첫 검사는 `node_modules`가 잠금 파일보다 오래된 채(`@tauri-apps/api`·`cli` 2.12.4, 잠금 2.13.x) 돌렸다. `npm ci` 뒤 web·Playwright·실제 앱 검사를 다시 돌린 결과가 위와 아래의 값이다.
- **실제 앱(Mac WKWebView, `75bd93f1`로 빌드한 디버그 앱, 로그인한 CLI. `test:chat-approvals`만 커밋 전 빌드):**
  - `npm run test:chat-surface` 6단계 통과. 새 단계는 응답 스타일을 바꾼 뒤 에이전트가 그 이름을 알려 주는지, 작업 중에 `Cmd+Enter`로 보낸 메시지가 대기하다가 턴이 끝나면 저절로 전달되어 답을 받는지 본다.
  - `npm run test:chat-native` 통과(`claude`·`codex` 왕복, 방향키와 찾기, 독립 창, 재시작 뒤 이어가기). 승인 거부·허용은 이 Mac의 CLI 설정이 `Bash`를 통째로 허용해 건너뜀.
  - `npm run test:folder-favorites` 6단계 통과(터미널로 여는 즐겨찾기).
  - `npm run test:chat-approvals`는 실패했다. 같은 CLI 설정 때문에 승인 카드가 뜨지 않아 240초를 기다리다 끝난다. 제목 줄에서 답하는 승인은 이번 변경 뒤 Playwright로만 확인했다.
- **작업 중 보내기 설정 제거(2026-12-29, `feat/ac14-send-way`):** 기본 방식 설정을 빼고 키를 고정했다. macOS에서 `verify-macos.sh --only web`과 Playwright 1,192건(Chromium·WebKit, 나눠서 실행) 통과. 커밋 전 트리이며 실제 앱으로는 다시 돌리지 않았다.
- **미확인:** Windows 게이트와 실제 앱, SSH 서버 채팅의 실제 CLI(응답 스타일·대기 목록·폴더 고르기), 패키지 앱, 채팅으로 여는 즐겨찾기와 폴더 고르기의 실제 앱 동작(Playwright로만 확인), Codex 실제 CLI의 대기 목록.
