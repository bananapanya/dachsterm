# 에이전트 작업 흐름 — 설계안

- 상태: 구현 완료(2026-12-06, AW.1~AW.12). 구현하며 설계와 달라진 점은 각 절의 "구현에서 정한 것" 문단에 있다. Mac 실기기와 실제 CLI가 있는 SSH 서버 확인은 대기다([macos-readiness](../verification/macos-readiness.md) M.49~M.55, M.60). §11의 사용자 결정은 모두 확정됐다.
- 범위: roadmap §6.21 (AW). IDE 기능은 넓히지 않고, CLI 에이전트를 쓰는 흐름과 재시작 뒤 작업 복원을 강화한다. VS Code 수준의 Git 기능은 [Git 기능 보강 설계안](git-parity.md)(GV)에서 따로 다룬다.

## 1. 목표와 경계

지금 상태(2026-12-05 코드 확인):

- 탭 상태 표시는 OSC 7501과 훅이 보내는 `OSC 777;DachsTerm;status;<상태>`로 켜진다(`features/terminal/integrations.ts`, `programStatus.ts`). 앱은 OSC 7501 질의(`ESC]7501;?`)에 답한다. 훅 예시는 설정 → 터미널의 "tmux 안에서 CLI 에이전트 상태 표시"에 복사용으로만 있고 명령이 `printf`라 sh 전용이다.
- 이 PC의 PowerShell 탭에서 `claude`를 실행하면 탭에 아무 상태도 보이지 않았다. 원인은 §2.0의 실측대로 시스템 ConPTY가 앱의 질의 답을 Claude Code에 전달하지 못하기 때문이다. AW.0(8)을 통과해 최신 OpenConsole을 실었으므로(§2.1의 1) Windows 이 PC·WSL 탭에서도 Claude Code가 스스로 상태를 보고한다.
- 상태는 탭 헤더의 작은 배지(`StatusBadge`), 에이전트 현황판, 알림, 그리고 AW.3의 칸 테두리로 보인다.
- 에이전트 모니터(AM)는 살아 있는 세션만 보인다. 프로세스가 끝나면 다음 폴링에서 목록에서 빠진다(`crates/agent-monitor/src/monitor.rs`의 `retain`). 세션이 고친 파일(`SessionView.edited`, 최근 24개)은 충돌 감지에만 쓰이고 `#[serde(skip)]`이라 화면에 오지 않는다. 기록은 끝에서부터 일부만 읽는다(이 PC 16MiB, WSL·Mac 8MiB, SSH 2MiB).
- 특정 세션을 이어 하는 명령은 채팅의 "터미널로 넘기기"(`chatSession.ts`의 `resumeLine`, UUID 검사)에만 있다. 에이전트 시작 창의 `--resume`은 CLI의 고르기 화면을 띄운다.
- 리뷰 탭(DX.6)에는 줄 메모와 "프롬프트로 보내기"(원래 터미널에 Enter 없이 붙여넣기)가 이미 있다. 단 SSH 탭 전용이고(`git_diff_files`가 `GitHost::ssh`만 받음), 기준은 작업 트리 대 HEAD 또는 브랜치 분기점뿐이다.
- worktree는 목록 조회만 있다(`git_refs`). 시작은 `claude --worktree {name}`으로 되지만 만들기·삭제 경로가 없다.
- AM에는 Codex가 없다. `~/.codex`를 읽는 코드는 앱 전체에 없다.
- AM 사용 한도와 채팅 승인은 활동 목록·알림에 이어져 있지 않다. AM 폴링은 모니터 탭이 보일 때만 돈다.
- 앱에는 외부 프로그램이 접속하는 제어용 리스너(MCP, HTTP)가 없다.
- 재시작 뒤 복원은 이름 있는 작업 공간(IX.9)을 사용자가 열 때만 한다. 시작할 때 자동 복원하지 않고(IX 결정 7), 명령을 다시 실행하지 않으며, 채팅은 새 대화로 연다. 독립 창의 탭은 저장하지 않는다.

원칙:

- 앱은 모델을 직접 호출하지 않는다. 사용자의 CLI를 실행하거나 그 기록을 읽기만 한다.
- 서버에 프로그램을 설치하거나 상주시키지 않는다. 설정 파일을 바꾸는 것은 사용자가 고른 경우에만 하고, 바꾸기 전 내용을 보관해 해제할 때 되돌린다(AM 사용 한도 표시 설정과 같은 방식). 앱이 시작하는 에이전트에는 설정 파일 대신 시작 인자로 넘긴다.
- 넘겨받은 쪽은 값을 채운 화면만 연다. 실행·전송은 사용자가 한다. 예외는 사용자가 켠 재시작 복원의 에이전트 이어 하기 한 줄뿐이다(§9).
- 상시 버튼을 늘리지 않는다. 상태는 있을 때만 보이고, 조작은 대상의 우클릭 메뉴에 둔다.
- 대화 내용은 화면에 필요한 만큼만 메모리에 두고 저장하지 않는다.
- Git 쓰기는 기존 GE.9처럼 사용자가 누를 때만 한다. 앱이 스스로 Git을 바꾸지 않는다(2026-12-05 사용자 결정).

## 2. 탭 상태 표시 (AW.1~AW.3)

### 2.0 실측 결과 (AW.0, 2026-12-05, Windows 11 26300)

모델을 호출하지 않는 방법으로만 쟀다: `SessionStart` 훅, 시작 화면만 보고 종료, 프롬프트 없이 `--resume`. 도구는 시스템 `CreatePseudoConsole`을 직접 부르는 가상 터미널(앱의 `portable-pty`와 같은 경로)과 최신 OpenConsole을 함께 싣는 pywinpty.

| 항목 | 결과 |
|---|---|
| 훅 명령을 실행하는 셸(Claude Code 2.1.337, Windows) | `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "<명령>"`(Windows PowerShell 5.1). Git Bash가 있어도 같다. 지금 `printf` 예시는 Windows에서 실패한다 |
| 훅의 `terminalSequence` | PowerShell용 명령(`[Console]::Out.Write('{"terminalSequence":"\u001b]777;DachsTerm;status;done\u0007"}')`)으로 시스템 ConPTY를 지나 출력에 온다 |
| Claude Code의 OSC 7501 | 시작할 때 `ESC]7501;?`로 묻는다. 답을 받으면 훅 없이 스스로 `ESC]7501;state=idle:app=claude-code`를 보낸다(최신 OpenConsole에서 확인) |
| 시스템 ConPTY의 답 전달 | 질의는 밖으로 나오지만, 앱이 입력 쪽에 쓴 답(ST·BEL 끝 모두)은 Claude Code에 닿지 않아 상태 보고가 시작되지 않는다. 이 PC 탭에 상태가 안 보이는 원인이다 |
| `portable-pty` 0.9.0 | 실행 파일 옆의 `conpty.dll`(과 `OpenConsole.exe`)을 먼저 읽고, 없으면 시스템 ConPTY를 쓴다(`psuedocon.rs`). 플래그는 `RESIZE_QUIRK`·`WIN32_INPUT_MODE`, `PASSTHROUGH_MODE`는 쓰지 않는다 |
| 이 PC 탭의 프로세스 사슬 | 실행 중인 Claude 세션 셋 모두 `claude.exe` ← `powershell.exe` ← `dachsterm.exe` |
| Codex 0.155.1 시작 화면 | OSC 7501을 묻지 않는다. OSC 8 링크, 포커스 보고(`?1004`), win32 입력 모드(`?9001`)만 쓴다 |

AW.0(8), 2026-12-05: 디버그 빌드를 시스템 ConPTY와 실행 파일 옆에 `conpty.dll`·`OpenConsole.exe`(NuGet `Microsoft.Windows.Console.ConPTY` 1.25.261109001)를 둔 것으로 나눠 숨긴 창 + CDP로 같은 단계를 돌렸다. 회귀는 없고 판정은 통과다.

| 항목 | 시스템 ConPTY | OpenConsole |
|---|---|---|
| PowerShell·cmd·WSL(Ubuntu-24.04) 탭 열기·명령·`exit` 종료, PowerShell 안 Git Bash(앱에 Git Bash 대상은 없다) | 통과 | 통과 |
| 한글 IME(`Input.imeSetComposition`·`insertText`), ASCII와 한글 위로 `←` 뒤 조합(PowerShell·Git Bash·WSL) | 통과 | 통과 |
| 붙여넣기 `✓ 😀 漢字`(PowerShell 5.1) | `✓`·`😀`가 빈칸 | 그대로 |
| 여러 줄 붙여넣기(WSL bash, 괄호 붙여넣기 켜짐) | Enter 뒤에도 실행되지 않음 | Enter 전에는 보류, Enter에 두 줄 실행 |
| `Ctrl+C`(PowerShell 반복, cmd `ping`, WSL·Git Bash `sleep` → 130) | 통과 | 통과 |
| 조합 키: PSReadLine `Ctrl+Home`·`Alt+.`·`Ctrl+Backspace`, bash `Alt+B`·`Ctrl+A`·`Ctrl+W` | 통과 | 통과 |
| 크기 변경 5회(넓게·좁게): `stty size`와 그린 칸 일치, 250자 줄 접힘 행 수, 되풀이 변경 뒤 중복 없음, `less`·Claude Code 시작 화면 다시 그리기 | 통과 | 통과(화면 같음) |
| 대량 출력 + ACK: cmd `type` 40MB / WSL `cat` 40MB / WSL `seq 1 3000000`(26MB) | 36.7초 / 22.9초 / 18.2초 | 29.3초 / 21.8초 / 15.9초 |
| 색(24비트·256)과 OSC 8·7·133·777·9·1337·7501(PowerShell·WSL), 프롬프트 훅의 1337·133 | 전달 | 전달 |
| 마우스 SGR 보고 / 포커스 보고(`?1004`, WSL `read`) | 전달 / 오지 않음 | 전달 / 오지 않음 |
| Claude Code 2.1.337(PowerShell): `ESC]7501;?` 질의, 앱의 답, `state=idle:app=claude-code` 보고 | 질의·답만, 보고 없음 | 셋 다 |
| Claude Code 2.1.258(WSL) | 질의도 보이지 않음 | 셋 다 |
| 탭 닫기·`exit`·앱 종료 뒤 콘솔 호스트 | 남지 않음 | 남지 않음 |
| 앱 리소스 표시(RM) | `conhost.exe`는 `기타 하위 프로세스` | `OpenConsole.exe`도 `기타 하위 프로세스`(셸 탭에 묶이지 않는 것은 전과 같다) |

`OpenConsole.exe`는 탭마다 `dachsterm.exe`의 자식으로 뜨고, 셸도 지금처럼 `dachsterm.exe`의 자식이다. 쿠버네티스 파드 터미널(`kube/terminal.rs`)도 같은 `portable-pty` 경로라 OpenConsole을 쓰지만 실측하지 않았다. 기존 로컬 탭 네이티브 검사 `scripts/test-local-native.mjs` 전체(PowerShell·cmd·WSL, 에이전트 파이프, WSL 자격 증명 포함)도 OpenConsole을 실은 빌드에서 통과했다.

OpenConsole 뒤 보고(긴 시작 줄의 프롬프트 일부가 공백으로 보임), 2026-12-05 재실측: 원인은 크기 변경이다. OpenConsole은 크기가 바뀌면 커서 줄까지 스스로 다시 접고 화면을 다시 그리지 않는다(시스템 호스트는 전체를 다시 그린다). xterm은 기본값으로 커서 줄을 다시 접지 않아, 새 폭보다 긴 프롬프트의 뒷부분이 화면에서 잘린 채 다음 입력이 접힌 끝 뒤에 이어졌다. 명령 프롬프트 탭이 맞추기 전 크기(80×24)로 열려 첫 프롬프트 직후 좁게 맞춰질 때 나타나, 경로 즐겨찾기 검사가 OpenConsole 6/8, 시스템 ConPTY 0/8 실패했다. 콘솔 호스트 아래 터미널(Windows의 이 PC·파드 탭)에 xterm `reflowCursorLine`을 켜 고쳤고(`transport.consoleHost`) 고친 뒤 8/8·4/4 통과, 회귀 검사는 `test-local-conpty-native.mjs`에 더했다. 남은 차이 하나: 명령 프롬프트에서 한 글자씩 입력할 때 행에 한 칸 남은 자리의 넓은 글자(한글)가 그려지지 않는다(그런 줄 32/32, 시스템 0). 명령은 그대로 실행되고 다음 크기 변경 때 바로 그려지며, 한 번에 보내는 시작 줄·붙여넣기와 PowerShell·Git Bash에는 없다. 앱에서 피할 수 없고 영향이 작아 OpenConsole을 유지한다. ASCII 긴 줄(1.5·2·3배, 즉시·대기·크기 변경 직후, 줄·붙여넣기·한 글자씩)은 두 호스트가 같다. 상세는 `src-tauri/conpty/DACHSTERM-CONPTY.md`.

남은 실측: Mac·Linux의 훅 셸(`sh`로 예상), SSH 탭에서 Claude Code가 앱의 답을 받아 스스로 보고하는지(ConPTY가 없으므로 될 것으로 예상, 실제 앱으로 확인), tmux 안, Codex `tui.notifications`의 OSC 9(턴 하나가 필요해 재지 않음), 쿠버네티스 파드 터미널의 OpenConsole 동작.

### 2.1 상태 신호 받기 (AW.1)

경로가 셋이다. 위에서부터 쓸 수 있는 것을 쓴다.

1. **Claude Code의 OSC 7501(설정 없음).** SSH 탭은 앱이 이미 답하므로 추가 작업 없이 동작할 것으로 본다(실제 앱 확인 필요). Windows 이 PC·WSL 탭은 시스템 ConPTY가 답을 막는다. 그래서 AW.0(8)을 통과한 최신 `conpty.dll`·`OpenConsole.exe`(MIT, Microsoft 서명 NuGet 배포본)를 실행 파일 옆에 싣는다(§11 #9). `portable-pty`가 그것을 쓰고 답이 전달된다. 파일·버전·해시·갱신 절차는 `src-tauri/conpty/`(`DACHSTERM-CONPTY.md`, `conpty.json`, `scripts/fetch-conpty.mjs`), 놓는 곳은 `tauri.windows.conf.json`의 `bundle.resources`(개발 실행·디버그 빌드·NSIS 모두 실행 파일 옆, macOS는 읽지 않음)다. `conpty.dll`이 읽히지 않으면 `portable-pty`가 시스템 ConPTY로, `OpenConsole.exe`가 없으면 `conpty.dll`이 시스템 `conhost.exe`로 내려간다. 회귀 검사는 `npm run test:local-conpty`.
2. **앱이 시작하는 에이전트의 훅(설정 파일 변경 없음).** 에이전트 시작·경로 즐겨찾기·재시작 복원으로 띄우는 `claude`에 `--settings '<JSON>'`으로 상태 훅을 넘긴다. 사용자의 `settings.json`은 건드리지 않는다. tmux 안처럼 OSC 7501이 닿지 않는 곳을 이 경로가 채운다.
3. **사용자가 손으로 띄우는 `claude`의 훅(설정 파일에 씀, 사용자가 고를 때만).** 이 PC, 실행 중인 WSL 배포판, 연결된 SSH 탭의 서버에 상태 훅을 설치·해제한다. 기계를 고르는 방식과 쓰는 경로는 AM의 `agent_monitor/statusline_setup.rs`를 그대로 쓰고, 설정 쓰기 로직은 `crates/agent-monitor`의 `setup`에 훅 항목을 더한다.

훅 내용(2와 3 공통):

- 이벤트: `agentHooks.ts`와 같다(UserPromptSubmit·PostToolUse → working, PermissionRequest·AskUserQuestion·권한 Notification → blocked, Stop → done, StopFailure → error, SubagentStart·SubagentStop). 여기에 `SessionStart`를 더해 세션 ID를 `OSC 777;DachsTerm;agent;session;claude;<UUID>`로 보낸다(§9의 재시작 복원이 쓴다. 입력 JSON의 `session_id`).
- 명령: Windows는 PowerShell 5.1 한 줄(`[Console]::Out.Write(...)`, 세션 ID는 표준 입력의 JSON에서 읽음. `-Command` 아래에서 읽는 방법은 AW.1에서 확인), 그 밖은 지금 예시와 같은 `sh`. 기계의 OS로 고른다.
  - AW.1 구현 기록: Claude Code 2.1.337은 Git Bash가 PATH에 있으면 훅을 `/usr/bin/bash -c`로 실행했다(위 실측표와 다름). 그래서 Windows 훅마다 `"shell": "powershell"`을 넣었고, 그러면 PowerShell 5.1로 돌며 `[Console]::In.ReadToEnd()`로 입력을 읽는다. 표지는 명령 끝 주석 `#dachsterm-status-hook`. 이 PC는 PowerShell 5.1이 인자 안 따옴표를 지우므로 JSON 대신 앱 데이터의 `agent-hooks/claude-status-hooks.json` 경로를 넘기고, WSL·SSH는 bash·zsh·fish 공통 따옴표로 JSON을 한 줄에 넣는다(서버에 파일을 남기지 않음). bash 4.2 이상은 `printf` 서식의 `\u001b`를 ESC로 바꾸므로 `sh` 명령은 역슬래시를 `%s` 인자에만 둔다.
- 기존 훅 보존(3): 사용자의 훅 배열에 항목을 더할 뿐 바꾸거나 지우지 않는다. 앱이 넣은 항목은 명령 문자열의 고정 표지로 알아보고, 해제하면 그 항목만 지운다. 읽은 뒤 파일이 바뀌었으면 쓰지 않는다(`SetupError::ChangedMeanwhile`). 해석할 수 없는 설정 파일은 고치지 않고 오류로 알린다.
- 입구(3): 터미널 탭 헤더 우클릭 `에이전트 상태 표시 설정…`(그 탭의 기계), AM 세션 우클릭의 기존 상태 줄 항목 옆, 설정 → 터미널의 기존 안내를 "설정한 기계 목록과 해제"로 바꾸고 복사용 예시는 접은 채 남긴다.
- tmux: 신호가 tmux를 지나려면 기존 "tmux 설정 복사"가 그대로 필요하다. 앱은 tmux 설정을 바꾸지 않는다.
- roadmap AT의 제외 "서버 설정·훅 자동 변경"은 2026-12-05 사용자 결정으로 "사용자가 고른 경우에만, 보관 후 복원"만큼 좁혔다(§11 #1).
- 같은 탭에 OSC 7501 보고와 훅 보고가 함께 오면 기존 `ProgramStatus`가 기록 ID(훅은 `hook`)로 나눠 우선순위대로 보인다. 새 규칙은 없다.

Codex: OSC 7501을 쓰지 않고 상태 훅도 없다. 이 PC 탭은 AW.2의 프로세스 사슬과 AW.7의 기록(`task_started`·`task_complete`)으로 상태를 추정한다. Codex의 `tui.notifications`(OSC 9)가 ConPTY를 지나 오면 기존 OSC 9 처리(활동 목록)가 받는다(미확인).

### 2.2 설정 없는 추정 (AW.2)

훅도 OSC 7501도 없는 이 PC 탭에서 대략의 상태를 보인다. §11 #9대로 OpenConsole을 실으면 Claude Code는 1번 경로로 넘어가고, 이 추정은 Codex와 OSC 7501을 모르는 에이전트용으로 남는다.

- Claude: AM이 이미 읽는 `~/.claude/sessions/<pid>.json`의 `status`(busy·idle·waiting)를 쓴다. Codex: AW.7이 읽는 rollout 기록의 턴 경계.
- 세션과 탭 잇기: 에이전트 프로세스에서 부모를 따라 올라가 탭의 셸 프로세스를 만나면 그 탭이다(실측: `claude.exe` ← `powershell.exe` ← `dachsterm.exe`). 탭은 `portable-pty`의 `Child::process_id()`로 셸 pid를 기억한다. Windows는 Toolhelp 스냅숏, Mac은 `ps -o ppid=`.
- Codex는 프로세스(`codex.exe`)의 부모로 탭을 찾고, 그 탭 폴더에서 잠긴 rollout(§6) 중 가장 최근 것을 그 세션으로 본다. 같은 폴더에 Codex가 둘이면 추정하지 않는다.
  - 구현(AW.7): 백엔드는 탭의 폴더를 모르므로 폴더 대신 잠금을 쥔 프로세스로 잇는다. Windows는 Restart Manager로, Mac은 `/usr/sbin/lsof`로 각 잠금 파일을 연 프로세스를 찾고, 그 프로세스의 부모 사슬로 탭을 찾는다. 한 프로세스가 잠금을 여럿 쥐면 rollout을 가장 늦게 쓴 세션을 쓴다. 한 탭 아래 Codex가 둘이면 기존 규칙대로 추정하지 않는다. rollout이 아직 없는 세션(시작 화면)은 잇지 않는다.
- 대상은 이 PC 탭(Windows PowerShell·cmd·Git Bash, Mac 로컬 셸)만이다. WSL은 세션 파일의 pid가 Linux 쪽 번호(`pidDomain`)라 Windows 프로세스와 이을 수 없고, SSH는 셸 pid를 알 방법이 없다. 둘은 AW.1을 쓴다.
- 갱신: 이 PC에 로컬 탭이 하나라도 있을 때만 2초마다 읽는다. 이전 읽기가 끝나기 전에 다음을 보내지 않는다. AM 화면 폴링과는 따로 돈다.
- 상태 옮기기: busy → working, waiting → blocked, busy에서 idle로 바뀌면 done. 같은 탭에 OSC 7501이나 훅 보고가 있으면 추정은 쓰지 않는다. 추정임을 배지 설명에 적는다.
- 구현(Claude 부분): 백엔드 `local_tab_agents.rs`의 `local_tab_agents` 명령이 WSL이 아닌 로컬 탭마다 셸 아래의 Claude 세션(`program`, `sessionId`, `status`, `waitingFor`)을 돌려준다. 프로세스 목록과 시작 시각은 RM의 `resources::processes`·`started_ms`(Windows Toolhelp, Mac libproc)를 쓴다. 부모가 자식보다 늦게 시작했으면 재사용된 ID로 보고 사슬을 끊고, 한 탭에 여럿이면 셸에 가장 가까운 것, 같은 거리면 추정하지 않는다. 화면은 `localTabAgents.ts`가 연결된 탭이 있을 때만 읽고(`LocalAgentLink`), 옮기기 규칙은 `estimateStep`, 보고와의 우선순위와 done 지우기는 `ProgramStatus.estimate`가 맡는다. done은 에이전트가 끝나도 남고 기존 규칙대로 지운다. 추정은 배지·테두리·현황판에만 쓰고 알림(활동 목록·OS 알림)은 보내지 않는다. 세션 ID는 `ProgramStatus.agentSession()`으로 읽는다(AW.12). Codex는 `Program`에 종류를 더하고 실행 중 프로세스를 `Running`으로 돌려주는 함수만 더하면 탭 잇기를 함께 쓴다.

### 2.3 칸 테두리와 탭 강조 (AW.3, 구현됨)

| 상태 | 보이는 칸 | 보이지 않는 탭 |
|---|---|---|
| blocked(질문·권한) | `status.warning` 테두리, 느린 깜빡임 | 탭 이름 경고색 |
| done | `status.success` 테두리(탭 배지의 완료 색) | 탭 이름 완료색 |
| error | `status.error` 테두리 | 탭 이름 오류색 |
| working | 테두리 없음(배지만) | 변화 없음 |

- done·error 표시는 기존 배지 규칙을 그대로 따른다(§11 #2): 다른 탭에 있다가 그 탭을 열거나 터미널에 초점이 들어오면 지우고, 쓰고 있던 칸에 도착한 결과는 사용자가 키를 누를 때까지 남는다. blocked는 상태가 바뀔 때까지 남는다. 강조색(`action.primary`)은 초점 칸의 윗줄과 겹쳐 쓰지 않았다.
- 구현: 테두리는 `features/terminal/PaneAttention.tsx`가 `TerminalPane` 안에 겹쳐 그린다(`SessionTerminal`이 넣으므로 독립 창에도 나온다). 셀 클래스로 하지 않은 것은 `App.tsx`가 탭마다 상태를 구독하지 않기 때문이다. 탭 이름 색은 `SessionTab`의 `attention-*` 클래스와 `workspaceGrid.css`. 배지와 같은 "보일 상태"(서명 요청 우선, 연결된 탭만)는 `useShownProgram`으로 함께 쓴다.
- 색은 테마 토큰만 쓴다. OS의 움직임 줄이기 설정이면 깜빡임 없이 색만 둔다. 기존 `programStatus` 설정이 꺼져 있으면 테두리도 없다.

## 3. 지난 세션 이어 하기 (AW.4)

- AM에 "최근 끝난 세션"을 더한다. 기계마다 `~/.claude/projects/*/*.jsonl` 중 최근에 바뀐 것을 최대 20개, 7일 안에서 고른다(§11 #4). 살아 있는 세션은 빼고, 파일마다 시작 부분의 `cwd`·`gitBranch`와 첫 요청 한 줄, 수정 시각만 읽는다. 대화 본문은 읽지 않는다.
- 읽기는 AM 폴링과 같은 출처 경로를 쓰되, 모니터를 열 때와 30초마다만 한다. SSH 출처는 연결된 탭이 있을 때만 읽는다(지금 AM과 같음).
- 화면: sessions 구역 표 아래에 흐린 행으로 둔다. play·context 구역에는 그리지 않는다.
- 우클릭 `이 세션 이어서`: 그 기계에 새 탭을 열고 **그 세션의 `cwd`에서** `claude --resume <세션 ID>`를 입력한다. 실측: 다른 폴더에서 `--resume <ID>`를 실행해도 대화는 불러오지만 세션은 실행한 폴더에서 이어진다. 그러므로 폴더를 반드시 맞춘다. 처음 쓰는 폴더면 Claude Code의 폴더 신뢰 질문이 먼저 나온다(사용자가 답한다).
- 명령 줄은 채팅의 `resumeLine`을 `lib`로 내려 함께 쓴다(UUID 검사 포함). 탭 열기와 입력은 경로 즐겨찾기의 `launch`를 쓴다. 이 PC·WSL은 탭이 없어도 새로 열고, SSH는 그 연결의 프로필로 연다.
- 폴더가 사라졌으면 열지 않고 이유를 보인다. 같은 세션이 이미 살아 있으면 메뉴 대신 `탭으로 이동`을 보인다.
- Codex 세션은 AW.7 뒤에 `codex resume <ID>`로 같은 메뉴를 쓴다(`resume`은 UUID 또는 세션 이름을 받는다).
- 구현에서 정한 것(AW.4): 끝난 세션 목록은 별도 명령이 아니라 `agent_monitor_poll`의 `ended` 인자로 같은 왕복에 붙는다. 파일마다 앞 64KiB만 읽고, 한 번 읽은 앞부분은 기억해 다시 보내지 않는다. 폴더 유무는 목록을 읽을 때 함께 확인한다(sh는 `sed`로 뽑은 폴더를 `[ -d ]`로 보며, `"`·`\`가 든 폴더는 모름으로 두고 열기를 막지 않는다). 지금 실행 중인 세션은 다음 2초 폴링에서 바로 행에서 빠지므로 `탭으로 이동`은 메뉴를 연 순간에 다시 살아난 경우에만 보인다. SSH는 연결된 탭이 있고 tmux에 붙기만 하는 프로필이 아닐 때만 연다.

## 4. 검토 루프 (AW.5)

DX.6 리뷰 탭을 넓힌다. 새 화면을 만들지 않는다.

- 로컬·WSL 탭: `git_diff_files`·`git_diff_file`이 `git_run`처럼 SSH·WSL·이 PC를 모두 받게 한다. 리뷰 탭을 여는 조건에서 SSH 전용 검사를 뺀다.
- 세션 범위: 리뷰 탭에 "이 세션이 바꾼 파일만" 거르기를 더한다.
  - Claude: `SessionView.edited`를 화면으로 보낸다. 지금은 최근 24개이고 기록 끝부분만 읽으므로, 거르기를 켤 때 그 세션 기록에서 편집 대상만 다시 모은다(상한 500개). 기록이 잘려 다 모으지 못하면 "일부만 확인됨"을 보인다.
  - Codex: 파일 수정이 셸 도구(`exec`)로 일어나 도구 기록으로는 알 수 없다. 대신 `session_meta.git.commit_hash`를 기준으로 쓴다. `DiffBase`에 `Commit { hash }`를 더하고 40자리 16진수만 받는다.
- 입구: AM 세션 우클릭 `이 세션의 변경 검토`. 그 기계·폴더로 리뷰 탭을 열고 세션 범위를 켠다.
- 보내는 곳: 리뷰 탭의 "프롬프트로 보내기"는 지금 "리뷰 탭을 연 터미널"로만 간다. AM에서 열었으면 그 세션이 도는 탭(AW.2 연결 또는 훅이 보고한 탭)으로 보낸다. 탭을 모르면 복사만 한다. 채팅 세션이면 IX.5의 `askAgent`로 입력창에 채운다.
- 파일 크기: `ReviewPane.tsx`는 346줄이다. 범위 선택 UI는 새 파일로 뺀다.
- 구현에서 정한 것(AW.5): 편집 대상 다시 모으기는 `agent_session_changes`(크레이트 `session_changes`)가 한다. 세션 기록과 그 서브에이전트 기록을 함께 읽고, 이 PC는 끝에서 최대 128MiB를 직접, WSL·SSH는 `grep`으로 편집 도구 줄만 골라 16MiB·4MiB까지 보낸다. 잘라 읽었거나 500개를 넘으면 `partial`이다. 거르기는 켤 때와 새로 고칠 때 다시 읽는다. Codex는 체크 상자 대신 기준 목록의 `세션 시작 커밋부터`(작업 트리 대비, 미추적 파일 포함)로 켜고 끈다. 시작 전부터 있던 미추적 파일도 함께 보인다. 보내는 곳은 보낼 때 정한다: 그 기계에서 `agentSession()`이 그 세션인 탭, 없으면 그 세션 ID로 열린 채팅(`askAgent`에 `session`을 주면 고르기 창 없이 그 채팅에 채움), 둘 다 없으면 클립보드 복사. 이 PC·WSL은 탭이 없어도 열고(첫 셸 대상으로 Git 실행), SSH는 연결된 탭이 있어야 연다.

## 5. worktree (AW.6)

GE.9처럼 사용자가 누를 때만 쓴다(§11 #7).

- 보기: Git 사이드바에 `작업 트리` 묶음을 둔다. worktree가 둘 이상일 때만 보인다. 행마다 경로, 브랜치, 미커밋 변경 수, 현재 브랜치 대비 앞선·뒤진 커밋 수, 그 안에서 도는 AM 세션(세션 `cwd`가 그 경로 아래). 데이터는 기존 `git_refs`의 worktree 목록에 worktree별 상태 조회를 더하고, Git 보기의 기존 규칙대로 사건이 있을 때만 조회한다.
- 행 우클릭: `이 폴더에서 터미널 열기`, `여기서 에이전트 시작…`(기존 에이전트 시작 창을 그 폴더로), `변경 검토`(리뷰 탭의 작업 폴더를 그 경로로), `경로 복사`, AM 세션이 있으면 `세션으로 이동`, `작업 트리 삭제…`.
- 만들기: `작업 트리` 묶음 머리와 브랜치 행 우클릭의 `새 작업 트리…`. 창에서 새 브랜치(현재 커밋에서) 또는 기존 브랜치를 고르고, 경로는 기본값 `<저장소 폴더>-<브랜치>`(저장소 옆)를 쓴다. 경로가 이미 있으면 막는다. 만든 뒤 창의 체크 상자로 `터미널 열기`·`에이전트 시작`을 이어서 한다.
- 삭제: 확인 창을 거친다. 미커밋 변경(추적·미추적)이 있거나 그 안에서 AM 세션이 돌거나 그 경로를 연 탭이 있으면 막고 이유를 보인다. `--force`는 쓰지 않는다. 병합된 브랜치면 `git branch -d`도 함께 할지 체크 상자로 고른다(기본 꺼짐).
- **junction 안전(실측):** Git for Windows 2.51.2에서 무시된 `node_modules`가 다른 폴더를 가리키는 junction인 worktree를 `git worktree remove`(`--force` 없이)로 지우자 **junction 대상 폴더의 파일까지 지워졌다.** 그래서 이 PC Windows 저장소는 지우기 전에 worktree 안의 재분석 지점(junction·심볼릭 링크)을 찾고, 있으면 목록을 보여 준 뒤 링크만 끊고(디렉터리 링크 제거, 대상은 건드리지 않음) 나서 지운다. 링크를 끊지 못하면 지우지 않는다. WSL·SSH 저장소는 Linux Git이라 해당하지 않는다.
- 실행: `GitAction`에 `WorktreeAdd`, `WorktreeRemove`, `BranchDelete`를 더해 `git_apply`의 exec 경로로 한다. 네트워크가 필요 없어 터미널을 거치지 않는다.
- 구현에서 정한 것(AW.6): `BranchDelete`는 GV.5의 것을 그대로 쓴다. 조회는 `git_worktree_list`(worktree마다 `status`와 보이는 HEAD 대비 `rev-list --left-right --count`, worktree가 하나면 묻지 않음)와 삭제 창이 열릴 때의 `git_worktree_check`(변경 수, 폴더 링크 목록) 두 명령이다. 삭제는 백엔드도 목록에 있는 연결 worktree인지, 보고 있는 worktree가 아닌지, 변경이 없는지를 다시 확인한 뒤 한다. 찾는 링크는 디렉터리 junction·디렉터리 심볼릭 링크(이름 대리 재분석 지점)이고 파일 링크는 Git에 맡긴다. 200만 항목을 넘거나 읽지 못하는 폴더가 있으면 지우지 않는다. macOS·Linux의 이 PC 저장소는 링크를 끊지 않는다(`cfg`, Mac 미확인). AM 세션은 모니터 탭이 보이는 동안만 `lib/agentSessions`로 공유되고, 삭제 막기는 그 세션과 같은 기계에서 그 폴더 안을 연 터미널 탭으로 한다. AW.2 추정은 따로 쓰지 않는다: 에이전트를 띄운 탭은 그 폴더를 연 탭으로 이미 잡힌다. `세션으로 이동`은 AW.2가 그 세션을 이어 둔 탭, 없으면 모니터 탭으로 간다. 브랜치 함께 삭제 체크 상자는 그 worktree의 앞선 커밋이 0일 때만 보인다. `변경 검토`는 `reviewable`(지금 SSH 탭만)을 따른다.

## 6. Codex를 AM에 (AW.7)

이 PC의 `~/.codex` 실측(2026-12-05, 세션 40개, 레코드 구조만 확인, Codex CLI 0.155.1):

- 위치: `~/.codex/sessions/YYYY/MM/DD/rollout-<시각>-<ID>.jsonl`. 목록용 `session_index.jsonl`에 `{id, thread_name, updated_at}`가 있다.
- `session_meta`: `id`, `cwd`, `git.{commit_hash, branch, repository_url}`, `cli_version`, `context_window`, `originator`(`Codex Desktop`, `dachsterm` 등), `source`.
- `turn_context`: `model`, `effort`, `approval_policy`, `sandbox_policy`.
- `event_msg`의 `token_count`: `info.total_token_usage`·`last_token_usage`, `model_context_window`, 그리고 `rate_limits.{primary, secondary}.{used_percent, window_minutes, resets_at}`. 사용 한도가 기록 안에 있어 상태 줄 설정이 필요 없다. 관찰한 파일에서는 `secondary`가 비어 있었다.
- `task_started`·`task_complete`로 턴 경계를 안다. 도구는 `function_call`·`custom_tool_call`이고 이름은 `exec`, `js`, `wait` 등이다. 파일 수정 도구가 따로 없어 고친 파일은 §4의 Git 기준으로만 안다.
- 실행 중 판정: 쓰는 중인 세션은 `~/.codex/thread-writer-locks/<세션 ID>.lock`을 배타적으로 잡고 있다(이 PC에서 읽기가 "사용 중"으로 실패). Windows는 공유 없이 열어 보고 실패하면 실행 중으로 본다. Linux·Mac에서 같은 잠금이 `flock`인지는 미확인이다.
  - 구현(AW.7): Codex는 `File::try_lock`(Unix `flock`, Windows `LockFileEx`)을 쓴다. 이 PC는 공유 잠금 시도가 막히는지로 본다. sh 스크립트(WSL·SSH·Mac)는 Linux면 `/proc/locks`의 FLOCK과 inode를, 없으면 `lsof`를, 둘 다 없으면 최근 10분 안에 쓴 rollout과 `codex` 프로세스가 있는지로 본다(마지막은 근사라서 끝난 세션이 잠시 실행 중으로 보일 수 있다). WSL Ubuntu 24.04에서 `flock`이 `/proc/locks`에 FLOCK으로 보임을 확인했다. CLI 0.155.1 시작 화면은 잠금 파일을 만들지만 rollout은 첫 요청 전까지 쓰지 않으므로 세션으로 보이지 않는다.
- Codex 자체의 세션 기능: `codex agents`(공유 app-server 데몬의 세션 목록), `codex queue --thread <ID> --message <글>`(실행 중 세션에 메시지 넣기), `codex resume <ID>`.
- 모르는 것: 버전별 형식 차이(이 PC CLI는 0.155.1, 최신 0.174.0), 큰 파일(관찰한 최대 13MiB)의 증분 비용.

구현:

- `crates/agent-monitor`에 Codex 해석 모듈을 더하고 화면 구조(`SessionView`)는 함께 쓴다. 세션마다 프로그램 종류(`claude`·`codex`)를 둔다.
- 사용 한도는 기록의 `rate_limits`에서 읽어 Claude 한도와 따로 보인다.
- 캐릭터는 Codex 세션에 다른 모양을 쓴다(§11 #5). 화면의 제품명 표시는 engineering-rules §3의 연동 대상 예외에 든다.

## 7. 알림과 승인 (AW.8)

- 사용 한도: AM 결과에서 5시간 한도 90% 넘음(attention), 한도 도달(error), 도달 뒤 리셋(info)을 활동 목록에 넣고 OS 알림을 보낸다. 모니터 탭이 닫혀 있으면 이 PC·WSL의 상태 줄 사본과 Codex 기록만 60초마다 읽는다. SSH는 모니터가 열려 있을 때만 반영한다.
- 채팅 승인 모아 보기: 제목 줄의 채팅 표시(`ChatLauncher`)는 대기 수만 보인다. 이 표시의 펼침에 대기 중인 승인을 채팅별로 나열하고 `허용`·`거부`를 둔다. 파일 편집 승인은 변경 미리보기를 펼쳐 볼 수 있을 때만 허용 버튼을 켠다. "이 채팅 동안 허용"은 채팅 탭에만 둔다(§11 #6).
- 터미널 에이전트의 승인은 앱이 대신 답하지 않는다(AM 제외 유지). 그 탭으로 이동만 한다.
- 구현(AW.8): 독립 창 채팅의 승인은 표시 문자열만 `chat-approvals` 이벤트로 기본 창에 보내 목록에 보이고, 답은 그 창에서 한다(행은 창으로 이동만). 창 간 승인 응답 경로와 편집 내용 전달을 만들지 않기 위해서다. 한도의 첫 읽기는 기준으로만 삼아 알리지 않고(넘는 것을 본 적이 없다), 도달 뒤 리셋은 읽은 값이 없어도 알려진 리셋 시각이 지나면 알린다. 모니터가 1분 넘게 읽지 않으면 창이 보이지 않을 때도 가벼운 읽기(`agent_monitor_usage`)를 계속한다(전송·터널 알림 폴링과 같은 규칙). Codex 한도는 `useLimitActivity.ts`의 `windowsOf`에 출처 `{program: 'codex', machine: ''}`로 더한다(구현: `windowMinutes` 300인 창). 가벼운 읽기는 7일 안에 쓴 최근 rollout 2개의 끝 256KiB에서 마지막 `rate_limits`를 읽고, `agent_monitor_usage`가 `{usage, codexUsage}`를 돌려준다.

## 8. 에이전트 간 소통

### 8.0 실측 결과 (AW.0, 2026-12-05)

- Claude Code에는 같은 기계의 세션 사이 통신이 이미 있다. 세션 파일의 `messagingSocketPath`는 `\\.\pipe\LOCAL\cc-msg-<hex>`(Windows named pipe, 같은 로그인 세션 안), `peerProtocol: 1`, `peerFeatures: ["notify_idle", "artifact_yield"]`.
- 보내는 쪽 기록: `SendMessage` 도구 호출. 입력은 `{to, message, summary}` 또는 `{to, recipient, recipient_kind, type, content, message, summary}`이고 `recipient_kind`는 `agent`·`name`·`session`이 보였다.
- 받는 쪽 기록: `queue-operation` 레코드(`operation: enqueue|dequeue|remove`)의 `content`가 `<cross-session-message from="…">`(다른 세션에서), `<agent-message from="<에이전트 ID>">`(팀 에이전트에서), `<task-notification>`으로 시작한다.
- `~/.claude/teams`는 이 PC에서 비어 있었다.

### 8.1 소통 표시 (AW.9)

- 출처: 보낸 쪽은 `SendMessage` 호출(받는 쪽 `to`, 종류 `recipient_kind`, `summary`), 받은 쪽은 `queue-operation` `enqueue`의 `<cross-session-message from>`·`<agent-message from>` 머리. 서브에이전트 시작(`Agent`)은 AM이 이미 읽는다. AW.10 채널의 메시지도 같은 표시를 쓴다.
- 보관: 보낸 쪽, 받는 쪽, 시각, `summary`(없으면 메시지 첫 줄) 200자. 본문은 두지 않는다. 세션마다 최근 30개, 메모리에만.
- 받는 쪽 `to`·`from`을 AM의 세션·서브에이전트와 맞추지 못하면 이름 그대로 보인다(캐릭터 없이 로그 줄만).
- 화면:
  - play 구역: 칸이 넉넉하면 보낸 캐릭터에서 받는 캐릭터로 점선이 잠깐 이어지고 말풍선에 요약 한 줄이 뜬다. 칸이 모자라면 그리지 않는다.
  - log 구역: `보낸 쪽 → 받는 쪽: 요약` 한 줄. 줄 폭이 모자라면 요약을 줄인다.
  - 상세: 선택한 세션이 주고받은 최근 메시지 목록. 상세 칸이 없으면 보이지 않는다.
- 크기 기준은 AM 격자의 기존 구역 배치 계산에 맡긴다. 새 구역을 늘리지 않는다.
- 구현(AW.9): 받는 쪽은 세션 파일의 `messagingSocketPath`(`uds:` 뗀 값), 세션 이름, 서브에이전트 ID, 그다음 머리의 `from-session`·`from-name` 순으로 맞춘다. 양쪽 기록은 본문 해시가 같고 2분 안이면 한 번만 보이고 보낸 쪽 요약을 쓴다(해시만 두고 본문은 버린다). 끝난 서브에이전트는 그 세션 캐릭터에 잇는다. play는 구역 폭 100칸 이상, 두 캐릭터가 4칸 이상 떨어졌을 때 새 메시지(처음 본 지 4.5초 안, 보낸 지 15초 안)를 최대 2개 그린다. 화면 읽기 요약 끝에 최근 메시지 3개를 같은 줄 모양으로 둔다. 화면 쪽 입구는 `agentMessages.ts`의 `MessageFeed.add(origin, messages, now)`이고 출처는 `'transcript'`·`'channel'`이다.

### 8.2 소통 채널 MCP (AW.10)

같은 기계의 Claude Code끼리는 §8.0의 자체 통신이 있으므로, 이 채널은 그것이 닿지 않는 곳을 잇는다: Claude Code ↔ Codex, 이 PC ↔ SSH 서버, 서버 ↔ 서버. 사용자 결정(2026-12-05): 에이전트 사이의 소통 용도라면 진행한다. 앱 기능을 에이전트에게 내주는 일반 제어 API는 아니다.

- 도구 셋만 둔다.
  - `peers`: 채널에 참여한 세션 목록. 이름, 기계, CLI 종류, 상태, `cwd`, 브랜치, 최근 고친 파일(AM이 가진 값).
  - `send(to, message)`: 다른 참여 세션에 메시지를 보낸다.
  - `inbox`: 받은 메시지를 읽는다.
  - 파일·로그·터미널·터널·비밀에 닿는 도구는 두지 않는다.
- 참여: 앱이 시작하는 에이전트(에이전트 시작, 경로 즐겨찾기, 채팅, 재시작 복원)에 `에이전트 채널 참여` 선택을 둔다. 사용자의 설정 파일은 바꾸지 않는다. 손으로 시작한 세션은 참여하지 않는다. 시작 인자(실측, 둘 다 시작할 때 `initialize`·`tools/list`까지 접속):
  - Claude: `--mcp-config '<JSON>'`, 서버 항목 `{"type":"http","url":…,"headers":{"Authorization":"Bearer ${DACHSTERM_MCP_TOKEN}"}}`. 헤더의 `${…}`를 환경 변수로 바꾼다.
  - Codex: `-c mcp_servers.dachsterm.url="…" -c mcp_servers.dachsterm.bearer_token_env_var="DACHSTERM_MCP_TOKEN"`.
  - 토큰은 명령 인자나 화면에 나오지 않게 환경 변수로 넘긴다. 이 PC·WSL 탭은 앱이 시작 줄 앞에 셸에 맞는 방식으로 넣는다(앱이 띄운 셸이라 셸 환경을 쓸 수 있다). SSH 탭은 채널의 `env` 요청을 채널을 열 때만 보낼 수 있으므로, 토큰을 SFTP로 서버의 `~/.dachsterm/mcp-<탭>`(0600)에 올리고 시작 줄을 `DACHSTERM_MCP_TOKEN=$(cat ~/.dachsterm/mcp-<탭>) claude …`로 입력한다. 화면과 셸 기록에는 파일 경로만 남는다. 파일은 탭이 닫히거나 채널에서 빠질 때 지운다(AT.5 첨부 업로드와 같은 경로).
- 전달: 받는 쪽이 `inbox`를 부를 때만 전달한다. 앱이 터미널에 글을 입력하거나 대화에 끼워 넣지 않는다(Codex의 `codex queue`, Claude의 자체 통신처럼 대화에 바로 넣는 방식은 쓰지 않는다). 메시지가 오면 받는 세션의 탭에 AW.3 표시와 활동 목록 항목을 남겨 사용자가 알 수 있게 한다.
- 연결:
  - 앱이 이 PC의 `127.0.0.1` 임의 포트에 MCP(streamable HTTP)를 연다.
  - SSH 서버의 세션은 그 연결의 원격 포워드로 서버의 `127.0.0.1` 포트를 앱으로 잇는다(기존 터널의 `tcpip_forward`). 서버에 설치하는 것은 없다.
  - 세션마다 임의 토큰을 만들고 `Authorization` 헤더로 받는다. 같은 서버의 다른 사용자가 포트에 닿아도 토큰이 없으면 거부한다.
  - 연결이 끊기거나 탭이 닫히면 그 세션은 채널에서 빠진다.
- 안전:
  - 메시지는 8KiB 상한. 세션마다 분당 10개.
  - 두 세션이 사용자 입력 없이 계속 주고받으면(기본 20개) 채널을 멈추고 AM과 활동 목록에 알린다. 사용자가 다시 켠다.
  - `inbox` 결과는 보낸 세션을 밝히고 "다른 에이전트가 보낸 메시지"임을 표시한다. 받는 에이전트의 권한 설정과 승인은 그대로 적용된다.
  - 모든 메시지는 AW.9 표시에 보이고 저장하지 않는다. AM 세션 우클릭으로 그 세션을 채널에서 뺄 수 있다(앱 채널의 조작이며 에이전트 세션 조작이 아니다).
- roadmap §6.5 AT의 제외 "외부 제어 API"와는 별개다. 채널은 앱 화면·연결을 조작하지 못한다.

구현에서 정한 것(위 설계와 다른 곳 포함, 코드는 `src-tauri/src/agent_channel/`, `src/lib/agentLine.ts`의 `channelLine`):

- 토큰 전달:
  - 이 PC 탭은 시작 줄 앞에 넣지 않고 `local_open`이 셸 환경 변수로 준다. 셸을 띄우기 전에 참여하므로 줄에는 토큰이 전혀 없다.
  - 이 PC의 Claude는 `--mcp-config`에 JSON 대신 앱 데이터 폴더의 `agent-channel/mcp-<참여 ID>.json`을 준다. Windows PowerShell 5.1이 인자 속 큰따옴표를 지우기 때문이다. 파일에는 토큰이 아니라 `${DACHSTERM_MCP_TOKEN}`만 있다.
  - WSL(NAT 모드)은 Windows의 루프백에 닿지 못한다. 그래서 MCP 서버 항목을 stdio로 두고 interop로 `dachsterm.exe mcp-relay <포트>`를 실행한다. 토큰은 wsl.exe가 받은 환경을 Windows 프로그램이 물려받는 방식으로 가며, WSLENV에는 넣지 않는다.
  - 서버 파일 이름은 탭 ID가 아니라 참여 ID(`~/.dachsterm/mcp-<12자리 hex>`)다. 연결을 끊기 전에 지우고, 7일 넘은 같은 이름 파일은 다음 참여 때 지운다.
- tmux 프로필은 참여하지 않는다. 에이전트가 연결보다 오래 살아 채널 자리를 지킬 수 없기 때문이다. 시작 창에서 체크박스가 꺼지고 이유가 보인다.
- 고리 판정: 두 참여자 쌍마다 보낸 수를 센다. 둘 중 한 탭에 사용자가 키를 입력하면(xterm `onData`, 3초에 한 번 `agent_channel_input`) 그 쌍의 수를 0으로 되돌린다. 20번째에 채널 전체를 멈추고 `send`는 거부한다. 멈춤 알림 활동 항목은 AM을 열고, AM 우클릭(세션이나 빈 곳)의 "에이전트 채널 다시 켜기"로 켜면 모든 수가 0이 된다.
- 요청 검사 순서: `Origin` 헤더가 있으면 403 → `Host`가 `127.0.0.1:<포트>`·`localhost:<포트>`가 아니면 403 → 토큰이 없거나 틀리면 401(본문 없음). 토큰은 SHA-256 다이제스트를 상수 시간으로 비교한다. 요청 상한은 헤더 16KiB, 본문 64KiB, 요청 10초, 연결 32개(포워드당 8개)다. 실제 Claude Code·Codex는 `Origin` 없이 접속했다(Windows 실측).
- 재시작 복원(AW.12): 저장한 `agent`에 `channel`(참여 여부만)을 두고, 복원한 탭은 새 토큰으로 다시 참여한다. 채팅·AM 이어 하기·즐겨찾기는 에이전트별로 기억한 선택을 따른다.

## 9. 재시작 뒤 복원 (AW.12)

사용자 요청(2026-12-05): 앱이 강제 종료되든 X로 닫히든 열려 있던 창·탭을 다시 띄우고, Claude Code를 쓰던 탭은 이어서 접속한다.

- 바탕: IX.9 작업 공간의 저장 모양(`app/workspaceSnapshot.ts`, `storage/named_workspaces.rs`)과 복원 경로(탭 열기, 인증 창 대기열, 금고 재시도, 폴더 `cd`, 터널, 채팅)를 그대로 쓴다. 새로 만드는 것은 자동 저장, 에이전트 이어 하기, 독립 창이다.
- 자동 저장: 탭·배치·폴더가 바뀔 때마다(2초 모아서) 이름 없는 예약 행 하나(`지난 작업`)에 덮어쓴다. 이름 있는 작업 공간 목록에는 나오지 않는다. 정상 종료 때도 마지막으로 한 번 쓴다. 강제 종료는 마지막 자동 저장이 남는다. 그래서 둘을 구분할 필요가 없다.
- 저장 모양 `v: 2`: `v: 1`에 다음을 더한다. `v: 1` 행은 그대로 읽는다.
  - 터미널 탭의 `agent?: { program: 'claude' | 'codex', session?: UUID }`.
  - 독립 창: 창마다 탭 하나와 창 위치·크기.
- 에이전트 세션 알기(탭마다, 위에서부터):
  - 훅이 보낸 `OSC 777;DachsTerm;agent;session;claude;<UUID>`(§2.1). SSH·WSL 탭도 된다.
  - 이 PC 탭: AW.2의 프로세스 사슬로 찾은 Claude 세션 파일의 `sessionId`, Codex는 잠긴 rollout의 ID.
  - 모르면 프로그램만 기억한다(OSC 7501 `app=claude-code` 보고, 또는 시작 줄이 앱이 입력한 에이전트 명령).
- 복원할 때(탭마다):
  - 탭을 열고 저장한 폴더에서 시작한다(IX.9와 같음).
  - 에이전트가 있었으면 그 폴더에서 이어 하는 명령 한 줄을 입력하고 실행한다. 세션 ID를 알면 `claude --resume <ID>`·`codex resume <ID>`, 모르면 그 폴더의 가장 최근 대화인 `claude --continue`·`codex resume --last`이고, 모르는 경우는 탭에 "그 폴더의 가장 최근 대화로 이었습니다"를 알린다. 사용자가 말한 `--continue`보다 `--resume <ID>`를 먼저 쓰는 것은 같은 폴더에 세션이 여럿일 때 다른 대화가 열리지 않게 하기 위해서다.
  - 같은 세션이 아직 살아 있으면(AM이 보는 세션, 또는 tmux 세션에 다시 붙은 탭) 입력하지 않는다. tmux 프로필은 에이전트가 tmux 안에서 계속 돌므로 다시 붙기만 한다.
  - 앱이 시작한 에이전트였으면 시작할 때의 모드 인자(예: `--permission-mode`)를 그대로 붙인다. 손으로 띄운 것은 모드를 모르므로 붙이지 않는다.
  - 채팅 탭은 새 대화가 아니라 AC.9의 `이어가기`로 연다.
  - 인증·OTP·호스트 키 확인은 평소대로 묻는다. 비밀은 저장하지 않는다.
- 시작할 때: 설정 → 일반 `시작할 때 지난 작업` = `바로 복원 | 묻기 | 안 함`(§11 #10). `묻기`는 시작 화면에 "지난 작업 복원(탭 N개, 에이전트 M개)" 카드를 두고 모달을 띄우지 않는다. `에이전트 이어 하기`는 따로 끌 수 있다(끄면 탭과 폴더만 복원).
- 저장하지 않는 것: 스크롤백, 입력한 명령, 셸 환경, 대화 내용, 비밀. 파드 셸·파일·비교·검토·도구·게임·미리보기 탭은 IX.9처럼 저장하지 않는다.
- IX 결정 7("시작할 때 자동 복원하지 않는다")과 IX.9의 "명령을 다시 실행하지 않는다"를 이 기능이 바꾼다. 바꾸는 범위는 이 설정을 켠 경우의 `지난 작업`과 에이전트 이어 하기 한 줄뿐이고, 이름 있는 작업 공간을 여는 동작은 그대로다.
- 구현에서 정한 것:
  - `지난 작업`은 `named_workspaces` 표의 예약 행이 아니라 행 하나만 두는 `last_work` 표다(`storage/last_work.rs`). 이름 목록·이름 중복 검사에 섞이지 않고, 표를 더하는 것이라 `user_version`을 올리지 않는다. 쓰기는 메인 창만 하고(`last_work_save`), 앱이 닫히기 시작한 뒤의 쓰기는 버린다(연결 정리 중에 에이전트가 지워지지 않게).
  - 복원 실패 반복 막기: 복원 전에 `tries`를 하나 올리고 첫 자동 저장이 0으로 되돌린다. 자동 저장은 복원한 탭이 모두 열릴 때까지(최대 1분) 멈춘다. `tries`가 2 이상이면 바로 복원하지 않고 시작 화면 카드로 묻는다.
  - 저장 모양 `v: 2`의 `agent`에 앱이 시작한 에이전트의 모드 ID(`mode`)를, 채팅에 AC.9 이어가기용 기록 ID(`history`)를 더했다. 이름 있는 작업 공간 저장에도 에이전트가 들어가고, 여는 창에 `에이전트 N개 이어 하기` 확인란이 있다(기본값은 설정을 따름). 독립 창은 `지난 작업`에만 들어간다.
  - 독립 창은 SSH·텔넷·시리얼 터미널 탭만 복원한다(분리가 되는 종류). 채팅 독립 창은 복원하지 않는다. 복원한 탭은 메인 창에서 연결·폴더 이동·이어 하기 줄을 마친 뒤 저장한 위치·크기의 창으로 옮긴다. 위치가 지금 화면 밖이면 크기만 쓴다.
  - 에이전트를 정상 종료하면 프롬프트(OSC 133;A·CurrentDir)가 `agentRun`을 지우므로 다음 자동 저장에 에이전트가 빠진다. 강제 종료는 직전 저장이 남는다.

## 10. 작업 ID와 순서

| ID | 내용 | 선행 |
|---|---|---|
| AW.0 | 실측. Windows 부분 완료(§2.0, §5, §6, §8.0). 남은 것: (1) Mac·Linux 훅 셸, SSH·WSL·tmux 탭에서 OSC 7501 답과 `terminalSequence` 도달(실제 앱) (3) Codex 잠금의 Linux·Mac 동작, `tui.notifications` (8)은 통과(§2.0) | — |
| AW.1 | 상태 신호 받기: 시작 인자 훅, 설정 파일 훅 설치·해제, OpenConsole 싣기(구현됨) | AW.0(1) |
| AW.2 | 이 PC 탭의 설정 없는 추정(Claude·Codex) | — |
| AW.3 | 칸 테두리와 탭 강조(구현됨) | — |
| AW.4 | 지난 세션 이어 하기 | — |
| AW.5 | 검토 루프(로컬·WSL 리뷰 탭, 세션 범위, 보내는 곳) | AW.2 또는 AW.1(보내는 곳), Codex 범위는 AW.7 |
| AW.6 | worktree 보기·만들기·삭제(junction 안전) | — |
| AW.7 | Codex를 AM에 | AW.0(3) |
| AW.8 | 사용 한도 알림, 채팅 승인 모아 보기 | 사용 한도의 Codex 부분은 AW.7 |
| AW.9 | 에이전트 간 소통 표시 | — |
| AW.10 | 에이전트 소통 채널 MCP | AW.9 |
| AW.12 | 재시작 뒤 복원(자동 저장, 에이전트 이어 하기, 독립 창) | AW.1(SSH 세션 ID), AW.2(이 PC 세션 ID). 탭·폴더 복원만은 선행 없음 |
| AW.11 | 사용 안내서, 회귀, Mac 실기기 | 전부 |

순서: AW.2 → AW.1 → AW.12 → AW.4 → AW.5 → AW.6·AW.7·AW.8·AW.9는 서로 독립 → AW.10 → AW.11. AW.12를 앞으로 당긴 것은 사용자가 바로 체감하는 요청이고 AW.1·AW.2가 만드는 세션 ID를 그대로 쓰기 때문이다.

다른 열린 ID와의 관계:

- AM 후속 "미커밋 변경 수, AT.3·IX.3 알림 연결"은 AW.6·AW.8이 일부 맡는다. AM 후속 "Codex 등은 후속 후보"는 AW.7이다.
- IX.9 작업 공간의 저장 모양을 `v: 2`로 올린다. 이름 있는 작업 공간도 같은 모양을 쓰므로 이름 있는 작업 공간에도 에이전트 이어 하기가 생긴다(여는 확인 창에서 끌 수 있게 한다).
- `App.tsx`에 줄을 더하지 않는다. 새 우클릭 항목은 `sessionMenu.ts`, 탭 메뉴 구성, Git 사이드바 쪽에, 자동 저장은 `useNamedWorkspaces` 옆 새 훅에 둔다.

## 11. 사용자 결정

2026-12-05 사용자가 모두 확정했다. #1~#6·#9·#10은 제안대로이고, 굵은 글씨는 제안과 달라진 것이다.

| # | 결정할 것 | 확정 |
|---|---|---|
| 1 | 앱이 사용자가 고른 기계의 Claude Code 설정에 상태 훅을 써도 되는지(AT 제외 항목 좁히기) | 허용. 사용자가 고를 때만, 보관 후 해제 시 앱 항목만 삭제 |
| 2 | done 테두리를 언제 지울지 | 그 칸에 초점이 갈 때 |
| 3 | 설정 없는 추정(AW.2)을 할지 | 이 PC 탭만 한다 |
| 4 | 끝난 세션 표시 수와 기간 | 기계마다 20개, 7일 |
| 5 | Codex 세션 캐릭터 | Claude 캐릭터와 구별되는 별도 모양 |
| 6 | 채팅 승인을 목록에서 바로 허용할지 | 허용과 거부만. 편집은 미리보기를 펼친 뒤에만 |
| 7 | worktree 만들기·삭제 | **push처럼 사용자가 누를 때만 한다. 앱이 스스로 Git을 바꾸지 않는다**(처음엔 "만들지 않음"으로 정했다가 같은 날 사용자가 고침) |
| 8 | 세션 간 소통 | **Claude Code의 에이전트 간 소통을 칸이 넉넉할 때 표시한다(AW.9). MCP는 에이전트 간 소통 채널로 진행한다(AW.10)** |
| 9 | 최신 `conpty.dll`·`OpenConsole.exe`를 앱에 실을지(이 PC 탭 전체의 콘솔 호스트가 바뀜) | AW.0(8)을 통과하면 싣는다. 통과 전에는 훅(AW.1의 2·3)과 추정(AW.2)으로 채운다. 통과하지 못하면 싣지 않고 이 상태를 유지한다. → 2026-12-05 AW.0(8) 통과(회귀 없음, §2.0), 1.25.261109001을 실었다 |
| 10 | 재시작 복원의 기본값 | `바로 복원`, 에이전트 이어 하기 켬. 설정에서 `묻기`·`안 함`으로 바꿀 수 있다 |

## 12. 검증

- 단위(vitest): 상태 옮기기 규칙(추정과 보고의 우선순위, done 지우기), 끝난 세션 고르기(개수·기간·살아 있는 세션 제외), `resumeLine` 공용화, 이어 하기 명령 고르기(ID 유무, tmux, 살아 있는 세션), 저장 모양 `v: 1`→`v: 2` 읽기, 리뷰 세션 범위 거르기, worktree 행 상태와 삭제 막기 조건, 소통 표시의 칸 부족 시 생략.
- 크레이트·Rust(cargo test): 훅 설정 병합·해제(기존 훅 보존, 표지 인식, 바뀐 파일 거부, 해석 불가 파일, PowerShell·sh 명령), Codex 레코드 해석(알 수 없는 레코드 건너뛰기, 쓰는 중인 마지막 줄 보류, `rate_limits` 비어 있음, 잠금 판정), `DiffBase::Commit` 검사, `SendMessage`·`queue-operation` 해석, MCP 채널(토큰 거부, 상한, 고리 멈춤, 연결 끊김 때 빠짐), worktree 삭제 전 재분석 지점 처리(임시 폴더에 junction을 만들어 대상이 남는지).
- UI(Playwright): 칸 테두리(구현됨), 보이지 않는 탭 이름 색(구현됨), 승인 펼침, worktree 만들기·삭제 창, 시작 화면의 복원 카드.
- 실환경: AW.1은 이 PC PowerShell·cmd·Git Bash, WSL, Docker OpenSSH, tmux 각각에서 실제 `claude`로 상태가 탭에 오는지 본다. AW.2는 이 PC 탭에서 실제 `claude`·`codex`로 본다. AW.12는 디버그 앱을 강제 종료한 뒤 다시 띄워 탭·폴더·독립 창과 Claude 세션 이어 하기를 본다(프롬프트를 보내지 않고 대화가 불러와지는지만). AW.10은 이 PC의 Claude Code와 Docker OpenSSH 서버의 Codex가 채널로 메시지를 주고받는지 본다. 새 네이티브 검사는 `launchNativeApp`을 쓰고 `verify-windows.ps1 -Native`에 연결한다.
- Mac: 훅 실행 셸, 로컬 탭 부모 사슬, 칸 깜빡임과 움직임 줄이기, 강제 종료 뒤 복원을 실기기에서 확인하고 macos-readiness에 M 항목으로 더한다.
- 완료 기준: 각 ID는 자동 검사와 해당 실환경 확인이 끝나야 완료다. 구현만 끝나면 검증 대기다.
