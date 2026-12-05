# 에이전트 작업 흐름 — 설계안

- 상태: 설계안(2026-12-05). AW.3 구현(2026-12-05), 나머지는 구현 전이다. §10의 사용자 결정은 2026-12-05에 확정했다.
- 범위: roadmap §6.21 (AW). IDE 기능은 넓히지 않고, CLI 에이전트를 쓰는 흐름만 강화한다.

## 1. 목표와 경계

지금 상태(2026-12-05 코드 확인):

- 탭 상태 표시는 OSC 7501과 훅이 보내는 `OSC 777;DachsTerm;status;<상태>`로만 켜진다(`features/terminal/integrations.ts`, `programStatus.ts`). Claude Code는 둘 다 스스로 보내지 않는다. 훅 예시는 설정 → 터미널의 "tmux 안에서 CLI 에이전트 상태 표시"에 복사용으로만 있고 명령이 `printf`라 sh 전용이다. 그래서 이 PC의 PowerShell 탭에서 `claude`를 실행하면 탭에 아무 상태도 보이지 않는다.
- 상태는 탭 헤더의 작은 배지(`StatusBadge`), 에이전트 현황판, 알림으로만 보인다. 칸 테두리를 강조하는 표시는 없다.
- 에이전트 모니터(AM)는 살아 있는 세션만 보인다. 프로세스가 끝나면 다음 폴링에서 목록에서 빠진다(`crates/agent-monitor/src/monitor.rs`의 `retain`). 세션이 고친 파일(`SessionView.edited`, 최근 24개)은 충돌 감지에만 쓰이고 `#[serde(skip)]`이라 화면에 오지 않는다. 기록은 끝에서부터 일부만 읽는다(이 PC 16MiB, WSL·Mac 8MiB, SSH 2MiB).
- 특정 세션을 이어 하는 명령은 채팅의 "터미널로 넘기기"(`chatSession.ts`의 `resumeLine`, UUID 검사)에만 있다. 에이전트 시작 창의 `--resume`은 CLI의 고르기 화면을 띄운다.
- 리뷰 탭(DX.6)에는 줄 메모와 "프롬프트로 보내기"(원래 터미널에 Enter 없이 붙여넣기)가 이미 있다. 단 SSH 탭 전용이고(`git_diff_files`가 `GitHost::ssh`만 받음), 기준은 작업 트리 대 HEAD 또는 브랜치 분기점뿐이다.
- worktree는 목록 조회만 있다(`git_refs`). 시작은 `claude --worktree {name}`으로 되지만 비교·병합·삭제 경로가 없다.
- AM에는 Codex가 없다. `~/.codex`를 읽는 코드는 앱 전체에 없다.
- AM 사용 한도와 채팅 승인은 활동 목록·알림에 이어져 있지 않다. AM 폴링은 모니터 탭이 보일 때만 돈다.
- 앱에는 외부 프로그램이 접속하는 제어용 리스너(MCP, HTTP)가 없다.

원칙(기존과 같음):

- 앱은 모델을 직접 호출하지 않는다. 사용자의 CLI를 실행하거나 그 기록을 읽기만 한다.
- 서버에 프로그램을 설치하거나 상주시키지 않는다. 설정 파일을 바꾸는 것은 사용자가 고른 경우에만 하고, 바꾸기 전 내용을 보관해 해제할 때 되돌린다(AM 사용 한도 표시 설정과 같은 방식).
- 넘겨받은 쪽은 값을 채운 화면만 연다. 실행·전송은 사용자가 한다.
- 상시 버튼을 늘리지 않는다. 상태는 있을 때만 보이고, 조작은 대상의 우클릭 메뉴에 둔다.
- 대화 내용은 화면에 필요한 만큼만 메모리에 두고 저장하지 않는다.
- Git은 보이기만 한다. 이 영역은 Git 쓰기 동작(병합, 브랜치·worktree 삭제 등)을 새로 만들지 않는다. Git 제어는 사용자나 Claude Code·Codex가 한다(2026-12-05 사용자 결정). 기존 GE.9 쓰기는 그대로 둔다.

## 2. 탭 상태 표시 (AW.1~AW.3)

### 2.1 상태 훅 설정 (AW.1)

훅 예시를 복사하는 대신, 앱이 그 기계의 Claude Code 설정에 상태 훅을 넣는다.

- 대상: 이 PC, 실행 중인 WSL 배포판, 연결된 SSH 탭의 서버. 기계를 고르는 방식과 쓰는 경로는 AM의 `agent_monitor/statusline_setup.rs`(이 PC Windows는 파일 직접, 그 밖은 `sh`)를 그대로 쓴다. 설정 쓰기 로직은 `crates/agent-monitor`의 `setup`에 훅 항목을 더한다.
- 쓰는 것: `~/.claude/settings.json`의 `hooks`에 `agentHooks.ts`와 같은 이벤트(UserPromptSubmit·PostToolUse → working, PermissionRequest·AskUserQuestion·권한 Notification → blocked, Stop → done, StopFailure → error, SubagentStart·SubagentStop)를 더한다. 훅의 JSON 출력 `terminalSequence`로 신호를 보낸다. 신호를 Claude Code가 자기 화면에 쓰므로 셸 종류와 무관하게 탭까지 온다.
- 명령: sh는 지금 예시와 같은 고정 출력이다. Windows는 셸에 기대지 않게 `~/.claude/agent-monitor/` 아래 스크립트 하나를 두고 상태를 인자로 부른다(상태 줄 설정의 `.ps1`과 같은 방식). 어떤 셸이 훅 명령을 실행하는지는 AW.0(1)에서 정한다.
- 기존 훅 보존: 사용자의 훅 배열에 항목을 더할 뿐 바꾸거나 지우지 않는다. 앱이 넣은 항목은 명령 문자열의 고정 표지로 알아보고, 해제하면 그 항목만 지운다. 읽은 뒤 파일이 바뀌었으면 쓰지 않는다(`SetupError::ChangedMeanwhile`). 해석할 수 없는 설정 파일은 고치지 않고 오류로 알린다.
- 입구:
  - 터미널 탭 헤더 우클릭 `에이전트 상태 표시 설정…`: 그 탭의 기계를 대상으로 한다.
  - AM 세션 우클릭의 기존 상태 줄 항목 옆.
  - 설정 → 터미널의 기존 안내는 "설정한 기계 목록과 해제"로 바꾸고, 복사용 예시는 접은 채로 남긴다.
- tmux: 신호가 tmux를 지나려면 기존 "tmux 설정 복사"가 그대로 필요하다. 앱은 tmux 설정을 바꾸지 않는다.
- roadmap AT의 제외 항목 "서버 설정·훅 자동 변경"과 충돌한다. 2026-12-05 사용자 결정으로 "사용자가 고른 경우에만, 보관 후 복원"만큼 좁혔다(§10 #1).

### 2.2 설정 없는 추정 (AW.2)

훅을 설정하지 않은 이 PC 탭에서도 대략의 상태를 보인다.

- AM이 이미 읽는 `~/.claude/sessions/<pid>.json`의 상태(working·waiting·idle)를 쓴다.
- 세션과 탭 잇기: 세션 파일의 `pid`에서 부모 프로세스를 따라 올라가 탭이 띄운 셸 프로세스를 만나면 그 탭이다. Windows는 Toolhelp 스냅숏, Mac은 `ps -o ppid=`. ConPTY 아래 실제 부모 사슬은 AW.0(2)에서 확인한다.
- 대상은 첫 구현에서 이 PC 탭(Windows PowerShell·cmd·Git Bash, Mac 로컬 셸)만이다. WSL은 세션 파일의 pid가 Linux 쪽 번호라 Windows 프로세스와 이을 수 없고, SSH는 셸 pid를 알 방법이 없다. 둘은 AW.1을 쓴다.
- 갱신: 이 PC에 로컬 탭이 하나라도 있을 때만 `sessions` 폴더를 2초마다 읽는다. 이전 읽기가 끝나기 전에 다음을 보내지 않는다. AM 화면 폴링과는 따로 돈다.
- 상태 옮기기: working → working, waiting → blocked, working에서 idle로 바뀌면 done. 같은 탭에 훅이나 OSC 7501 보고가 있으면 추정은 쓰지 않는다. 추정임을 배지 설명에 적는다.

### 2.3 칸 테두리와 탭 강조 (AW.3)

| 상태 | 보이는 칸 | 보이지 않는 탭 |
|---|---|---|
| blocked(질문·권한) | `status.warning` 테두리, 느린 깜빡임 | 탭 이름 경고색 |
| done | `status.success` 테두리(탭 배지의 완료 색) | 탭 이름 완료색 |
| error | `status.error` 테두리 | 탭 이름 오류색 |
| working | 테두리 없음(배지만) | 변화 없음 |

- done·error 표시는 기존 배지 규칙을 그대로 따른다(§10 #2): 다른 탭에 있다가 그 탭을 열거나 터미널에 초점이 들어오면 지우고, 쓰고 있던 칸에 도착한 결과는 사용자가 키를 누를 때까지 남는다. blocked는 상태가 바뀔 때까지 남는다. 강조색(`action.primary`)은 초점 칸의 윗줄과 겹쳐 쓰지 않았다.
- 구현(AW.3): 테두리는 `features/terminal/PaneAttention.tsx`가 `TerminalPane` 안에 겹쳐 그린다(`SessionTerminal`이 넣으므로 독립 창에도 나온다). 셀 클래스로 하지 않은 것은 `App.tsx`가 탭마다 상태를 구독하지 않기 때문이다. 탭 이름 색은 `SessionTab`의 `attention-*` 클래스와 `workspaceGrid.css`. 배지와 같은 "보일 상태"(서명 요청 우선, 연결된 탭만)는 `useShownProgram`으로 함께 쓴다.
- 색은 테마 토큰만 쓴다. 테두리 두께는 기초 토큰에서 고른다. OS의 움직임 줄이기 설정이면 깜빡임 없이 색만 둔다.
- 기존 `programStatus` 설정이 꺼져 있으면 테두리도 없다. 이것만 따로 끄는 설정은 두지 않는다.
- 기존 신호(OSC 7501, tmux 훅)만으로도 동작하므로 AW.1·AW.2보다 먼저 할 수 있다.

## 3. 지난 세션 이어 하기 (AW.4)

- AM에 "최근 끝난 세션"을 더한다. 기계마다 `~/.claude/projects/*/*.jsonl` 중 최근에 바뀐 것을 최대 20개, 7일 안에서 고른다(§10 #4). 살아 있는 세션은 빼고, 파일마다 시작 부분의 `cwd`·`gitBranch`와 첫 요청 한 줄, 수정 시각만 읽는다. 대화 본문은 읽지 않는다.
- 읽기는 AM 폴링과 같은 출처 경로를 쓰되, 모니터를 열 때와 30초마다만 한다. SSH 출처는 연결된 탭이 있을 때만 읽는다(지금 AM과 같음).
- 화면: sessions 구역 표 아래에 흐린 행으로 둔다. play·context 구역에는 그리지 않는다.
- 우클릭 `이 세션 이어서`: 그 기계에 새 탭을 열고 그 폴더에서 `claude --resume <세션 ID>`를 입력한다. 명령 줄은 채팅의 `resumeLine`을 `lib`로 내려 함께 쓴다(UUID 검사 포함). 탭 열기와 입력은 경로 즐겨찾기의 `launch`를 쓴다. 이 PC·WSL은 탭이 없어도 새로 열고, SSH는 그 연결의 프로필로 연다.
- 폴더가 사라졌으면 열지 않고 이유를 보인다. 같은 세션이 이미 살아 있으면 메뉴 대신 `탭으로 이동`을 보인다.
- Codex 세션은 AW.7 뒤에 `codex resume <ID>`로 같은 메뉴를 쓴다.

## 4. 검토 루프 (AW.5)

DX.6 리뷰 탭을 넓힌다. 새 화면을 만들지 않는다.

- 로컬·WSL 탭: `git_diff_files`·`git_diff_file`이 `git_run`처럼 SSH·WSL·이 PC를 모두 받게 한다. 리뷰 탭을 여는 조건에서 SSH 전용 검사를 뺀다.
- 세션 범위: 리뷰 탭에 "이 세션이 바꾼 파일만" 거르기를 더한다.
  - Claude: `SessionView.edited`를 화면으로 보낸다. 지금은 최근 24개이고 기록 끝부분만 읽으므로, 거르기를 켤 때 그 세션 기록에서 편집 대상만 다시 모은다(상한 500개). 기록이 잘려 다 모으지 못하면 "일부만 확인됨"을 보인다.
  - Codex: 파일 수정이 셸 도구(`exec`)로 일어나 도구 기록으로는 알 수 없다. 대신 `session_meta.git.commit_hash`를 기준으로 쓴다. `DiffBase`에 `Commit { hash }`를 더하고 40자리 16진수만 받는다.
- 입구: AM 세션 우클릭 `이 세션의 변경 검토`. 그 기계·폴더로 리뷰 탭을 열고 세션 범위를 켠다.
- 보내는 곳: 리뷰 탭의 "프롬프트로 보내기"는 지금 "리뷰 탭을 연 터미널"로만 간다. AM에서 열었으면 그 세션이 도는 탭(AW.2 연결 또는 훅이 보고한 탭)으로 보낸다. 탭을 모르면 복사만 한다. 채팅 세션이면 IX.5의 `askAgent`로 입력창에 채운다.
- 파일 크기: `ReviewPane.tsx`는 346줄이다. 범위 선택 UI는 새 파일로 뺀다.

## 5. worktree 보기 (AW.6)

- Git 사이드바에 `작업 트리` 묶음을 둔다. worktree가 둘 이상일 때만 보인다. 행마다 경로, 브랜치, 미커밋 변경 수, 현재 브랜치 대비 앞선·뒤진 커밋 수, 그 안에서 도는 AM 세션(세션 `cwd`가 그 경로 아래).
- 데이터는 기존 `git_refs`의 worktree 목록에 worktree별 상태 조회를 더한다. 조회는 Git 보기의 기존 규칙대로 사건이 있을 때만 하고 폴링하지 않는다.
- 행 우클릭은 보기와 이동만 둔다: `이 폴더에서 터미널 열기`, `변경 검토`(리뷰 탭의 작업 폴더를 그 경로로), `경로 복사`, AM 세션이 있으면 `세션으로 이동`.
- 병합·삭제·브랜치 정리는 두지 않는다. 사용자가 터미널에서 하거나 에이전트에게 맡긴다.

## 6. Codex를 AM에 (AW.7)

이 PC의 `~/.codex` 실측(2026-12-05, 세션 40개, 레코드 구조만 확인):

- 위치: `~/.codex/sessions/YYYY/MM/DD/rollout-<시각>-<ID>.jsonl`. 목록용 `session_index.jsonl`에 `{id, thread_name, updated_at}`가 있다.
- `session_meta`: `id`, `cwd`, `git.{commit_hash, branch, repository_url}`, `cli_version`, `context_window`, `originator`(`Codex Desktop`, `dachsterm` 등), `source`.
- `turn_context`: `model`, `effort`, `approval_policy`, `sandbox_policy`.
- `event_msg`의 `token_count`: `info.total_token_usage`·`last_token_usage`, `model_context_window`, 그리고 `rate_limits.{primary, secondary}.{used_percent, window_minutes, resets_at}`. 사용 한도가 기록 안에 있어 상태 줄 설정이 필요 없다. 관찰한 파일에서는 `secondary`가 비어 있었다.
- `task_started`·`task_complete`로 턴 경계를 안다. 도구는 `function_call`·`custom_tool_call`이고 이름은 `exec`, `js`, `wait` 등이다. 파일 수정 도구가 따로 없어 고친 파일은 §4의 Git 기준으로만 안다.
- 모르는 것: 실행 중 판정(Claude의 `sessions/<pid>.json` 같은 파일이 없다), 버전별 형식 차이, 큰 파일(관찰한 최대 13MiB)의 증분 비용. AW.0(3)에서 확인한다.

구현:

- `crates/agent-monitor`에 Codex 해석 모듈을 더하고 화면 구조(`SessionView`)는 함께 쓴다. 세션마다 프로그램 종류(`claude`·`codex`)를 둔다.
- 사용 한도는 기록의 `rate_limits`에서 읽어 Claude 한도와 따로 보인다.
- 캐릭터는 Codex 세션에 다른 모양을 쓴다(§10 #5). 화면의 제품명 표시는 engineering-rules §3의 연동 대상 예외에 든다.

## 7. 알림과 승인 (AW.8)

- 사용 한도: AM 결과에서 5시간 한도 90% 넘음(attention), 한도 도달(error), 도달 뒤 리셋(info)을 활동 목록에 넣고 OS 알림을 보낸다. 모니터 탭이 닫혀 있으면 이 PC·WSL의 상태 줄 사본과 Codex 기록만 60초마다 읽는다. SSH는 모니터가 열려 있을 때만 반영한다.
- 채팅 승인 모아 보기: 제목 줄의 채팅 표시(`ChatLauncher`)는 대기 수만 보인다. 이 표시의 펼침에 대기 중인 승인을 채팅별로 나열하고 `허용`·`거부`를 둔다. 파일 편집 승인은 변경 미리보기를 펼쳐 볼 수 있을 때만 허용 버튼을 켠다. "이 채팅 동안 허용"은 채팅 탭에만 둔다(§10 #6).
- 터미널 에이전트의 승인은 앱이 대신 답하지 않는다(AM 제외 유지). 그 탭으로 이동만 한다.

## 8. 에이전트 간 소통

AW.1~AW.8만으로는 세션끼리 서로를 모른다. 이 절은 (1) Claude Code가 이미 하는 에이전트 간 소통을 보이고, (2) 서로 다른 세션·CLI·기계 사이의 소통 채널을 만든다.

### 8.1 소통 표시 (AW.9)

- 출처: Claude Code 기록의 `SendMessage` 도구 호출. 이 PC 기록(2026-12-05)에서 입력은 `{to, message, summary}`와 `{to, recipient, recipient_kind, type, content, message, summary}` 두 모양이 보였다. 서브에이전트 시작(`Agent`)은 AM이 이미 읽는다. 받는 쪽 기록 형식(`queue-operation`·`attachment` 레코드에 들어오는지)과 `~/.claude/teams` 구조는 AW.0(4)에서 확인한다. AW.10 채널의 메시지도 같은 표시를 쓴다.
- 보관: 보낸 쪽, 받는 쪽, 시각, `summary`(없으면 메시지 첫 줄) 200자. 본문은 두지 않는다. 세션마다 최근 30개, 메모리에만.
- 화면:
  - play 구역: 칸이 넉넉하면 보낸 캐릭터에서 받는 캐릭터로 점선이 잠깐 이어지고 말풍선에 요약 한 줄이 뜬다. 칸이 모자라면 그리지 않는다.
  - log 구역: `보낸 쪽 → 받는 쪽: 요약` 한 줄. 줄 폭이 모자라면 요약을 줄인다.
  - 상세: 선택한 세션이 주고받은 최근 메시지 목록. 상세 칸이 없으면 보이지 않는다.
- 크기 기준은 AM 격자의 기존 구역 배치 계산에 맡긴다. 새 구역을 늘리지 않는다.

### 8.2 소통 채널 MCP (AW.10)

서로 다른 세션 사이(이 PC의 Claude Code ↔ 서버의 Codex 등)에 메시지를 주고받게 한다. 사용자 결정(2026-12-05): 에이전트 사이의 소통 용도라면 진행한다. 앱 기능을 에이전트에게 내주는 일반 제어 API는 아니다.

- 도구 셋만 둔다.
  - `peers`: 채널에 참여한 세션 목록. 이름, 기계, CLI 종류, 상태, `cwd`, 브랜치, 최근 고친 파일(AM이 가진 값).
  - `send(to, message)`: 다른 참여 세션에 메시지를 보낸다.
  - `inbox`: 받은 메시지를 읽는다.
  - 파일·로그·터미널·터널·비밀에 닿는 도구는 두지 않는다.
- 참여: 앱이 시작하는 에이전트(에이전트 시작, 경로 즐겨찾기, 채팅)에 `에이전트 채널 참여` 선택을 둔다. 앱은 시작 명령에 MCP 설정을 인자로 넘긴다(Claude `--mcp-config`, Codex는 `-c` 설정 덮어쓰기. AW.0(7)). 사용자의 설정 파일은 바꾸지 않는다. 손으로 시작한 세션은 참여하지 않는다.
- 전달: 받는 쪽이 `inbox`를 부를 때만 전달한다. 앱이 터미널에 글을 입력하거나 대화에 끼워 넣지 않는다. 메시지가 오면 받는 세션의 탭에 AW.3 표시와 활동 목록 항목을 남겨 사용자가 알 수 있게 한다. CLI가 MCP 알림을 받아 스스로 확인하는 방식이 있는지는 AW.0(7)에서 본다.
- 연결:
  - 앱이 이 PC의 `127.0.0.1` 임의 포트에 MCP(streamable HTTP)를 연다.
  - SSH 서버의 세션은 그 연결의 원격 포워드로 서버의 `127.0.0.1` 포트를 앱으로 잇는다(기존 터널의 `tcpip_forward`). 서버에 설치하는 것은 없다.
  - 세션마다 임의 토큰을 만들고 요청 헤더로 받는다. 같은 서버의 다른 사용자가 포트에 닿아도 토큰이 없으면 거부한다. 토큰은 명령 인자가 아니라 환경 변수로 넘겨 프로세스 목록에 보이지 않게 한다(헤더의 환경 변수 치환 지원은 AW.0(7)).
  - 연결이 끊기거나 탭이 닫히면 그 세션은 채널에서 빠진다.
- 안전:
  - 메시지는 8KiB 상한. 세션마다 분당 10개.
  - 두 세션이 사용자 입력 없이 계속 주고받으면(기본 20개) 채널을 멈추고 AM과 활동 목록에 알린다. 사용자가 다시 켠다.
  - `inbox` 결과는 보낸 세션을 밝히고 "다른 에이전트가 보낸 메시지"임을 표시한다. 받는 에이전트의 권한 설정과 승인은 그대로 적용된다.
  - 모든 메시지는 AW.9 표시에 보이고 저장하지 않는다. AM 세션 우클릭으로 그 세션을 채널에서 뺄 수 있다(앱 채널의 조작이며 에이전트 세션 조작이 아니다).
- Claude Code 세션 파일의 `messagingSocketPath`·`peerProtocol`·`peerFeatures`가 Claude Code 자체의 세션 간 통신이면(AW.0(6)), 같은 기계의 Claude Code끼리는 그 기능을 보이고 AW.10은 다른 CLI·다른 기계 사이에 집중한다.
- roadmap §6.5 AT의 제외 "외부 제어 API"와는 별개다. 채널은 앱 화면·연결을 조작하지 못한다.

## 9. 작업 ID와 순서

| ID | 내용 | 선행 |
|---|---|---|
| AW.0 | 실측. (1) Windows·Mac·Linux에서 Claude Code 훅 명령을 실행하는 셸과, `terminalSequence`가 PowerShell·cmd·Git Bash·WSL·SSH·tmux 탭에 오는지 (2) ConPTY·Mac 로컬 탭에서 `claude` pid의 부모 사슬 (3) Codex 실행 중 판정, 증분 읽기, 버전 차이, Codex 화면이 보내는 알림 신호 (4) Claude Code의 `SendMessage` 받는 쪽 기록 형식과 `~/.claude/teams` 구조 (5) `claude --resume <ID>`를 다른 폴더에서 실행할 때 (6) Claude Code 세션 파일의 `messagingSocketPath`·`peer*` 필드가 무엇인지(§8.2) (7) Claude·Codex에 시작 인자로 HTTP MCP를 넘기는 방법, 헤더의 환경 변수 치환, MCP 알림으로 받은 메시지를 스스로 확인하는지 | — |
| AW.1 | 상태 훅 설정·해제 | AW.0(1) |
| AW.2 | 이 PC 탭의 설정 없는 추정 | AW.0(2) |
| AW.3 | 칸 테두리와 탭 강조 | — |
| AW.4 | 지난 세션 이어 하기 | AW.0(5) |
| AW.5 | 검토 루프(로컬·WSL 리뷰 탭, 세션 범위, 보내는 곳) | AW.2 또는 AW.1(보내는 곳), Codex 범위는 AW.7 |
| AW.6 | worktree 보기 | — |
| AW.7 | Codex를 AM에 | AW.0(3) |
| AW.8 | 사용 한도 알림, 채팅 승인 모아 보기 | 사용 한도의 Codex 부분은 AW.7 |
| AW.9 | 에이전트 간 소통 표시 | AW.0(4) |
| AW.10 | 에이전트 소통 채널 MCP | AW.0(6)(7), AW.9 |
| AW.11 | 사용 안내서, 회귀, Mac 실기기 | 전부 |

순서: AW.3(기존 신호만으로 바로 효과) → AW.0 → AW.1 → AW.2 → AW.4 → AW.5 → AW.6·AW.7·AW.8·AW.9는 서로 독립 → AW.10 → AW.11.

다른 열린 ID와의 관계:

- AM 후속 "미커밋 변경 수, AT.3·IX.3 알림 연결"은 AW.6·AW.8이 일부 맡는다. AM 후속 "Codex 등은 후속 후보"는 AW.7이다.
- `App.tsx`에 줄을 더하지 않는다. 새 우클릭 항목은 `sessionMenu.ts`, 탭 메뉴 구성, Git 사이드바 쪽에 둔다.

## 10. 사용자 결정

2026-12-05 사용자가 제안대로 확정했고, 아래 굵은 글씨는 제안과 달라진 것이다.

| # | 결정할 것 | 확정 |
|---|---|---|
| 1 | 앱이 사용자가 고른 기계의 Claude Code 설정에 상태 훅을 써도 되는지(AT 제외 항목 좁히기) | 허용. 사용자가 고를 때만, 보관 후 해제 시 앱 항목만 삭제 |
| 2 | done 테두리를 언제 지울지 | 그 칸에 초점이 갈 때 |
| 3 | 설정 없는 추정(AW.2)을 할지 | 이 PC 탭만 한다 |
| 4 | 끝난 세션 표시 수와 기간 | 기계마다 20개, 7일 |
| 5 | Codex 세션 캐릭터 | Claude 캐릭터와 구별되는 별도 모양 |
| 6 | 채팅 승인을 목록에서 바로 허용할지 | 허용과 거부만. 편집은 미리보기를 펼친 뒤에만 |
| 7 | worktree 병합·삭제 | **만들지 않는다. Git은 표시만 하고 제어는 사용자나 에이전트가 한다** |
| 8 | 세션 간 소통 | **Claude Code의 에이전트 간 소통을 칸이 넉넉할 때 표시한다(AW.9). MCP는 에이전트 간 소통 채널로 진행한다(AW.10)** |

## 11. 검증

- 단위(vitest): 상태 옮기기 규칙(추정과 보고의 우선순위, done 지우기), 끝난 세션 고르기(개수·기간·살아 있는 세션 제외), `resumeLine` 공용화, 리뷰 세션 범위 거르기, worktree 행 상태 계산, 소통 표시의 칸 부족 시 생략.
- 크레이트(cargo test): 훅 설정 병합·해제(기존 훅 보존, 표지 인식, 바뀐 파일 거부, 해석 불가 파일), Codex 레코드 해석(알 수 없는 레코드 건너뛰기, 쓰는 중인 마지막 줄 보류, `rate_limits` 비어 있음), `DiffBase::Commit` 검사, `SendMessage` 해석, MCP 채널(토큰 거부, 상한, 고리 멈춤, 연결 끊김 때 빠짐).
- UI(Playwright): 칸 테두리가 상태별로 나오고 초점에서 done이 지워지는지, 보이지 않는 탭 이름 색, 테마 16종 토큰 게이트(기존 테스트), 승인 펼침.
- 실환경: AW.1은 이 PC PowerShell·cmd·Git Bash, WSL, Docker OpenSSH, tmux 각각에서 실제 `claude`를 실행해 상태가 탭에 오는지 본다. AW.2는 이 PC 탭에서 실제 `claude`로 본다. AW.7은 실제 `codex`로 본다. AW.10은 이 PC의 Claude Code와 Docker OpenSSH 서버의 Codex가 채널로 메시지를 주고받는지 본다. 새 네이티브 검사는 `launchNativeApp`을 쓰고 `verify-windows.ps1 -Native`에 연결한다.
- Mac: 훅 실행 셸, 로컬 탭 부모 사슬, 칸 깜빡임과 움직임 줄이기를 실기기에서 확인하고 macos-readiness에 M 항목으로 더한다.
- 완료 기준: 각 ID는 자동 검사와 해당 실환경 확인이 끝나야 완료다. 구현만 끝나면 검증 대기다.
