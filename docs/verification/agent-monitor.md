# 에이전트 모니터(AM) 검증 기록

roadmap §6.19. 작업이 끝나 더 참조하지 않으면 지운다.

## AM.0 실측 (2026-12-03, Windows 11 + WSL Ubuntu-24.04)

대상: Windows의 Claude Code 2.1.335(VS Code 확장 내장 실행 파일, 실행 중 세션 3개), 같은 PC의 CLI 2.1.114, WSL의 2.1.37. Mac과 Linux 서버의 실제 Claude Code는 이 환경에 없어 확인하지 못했다(대기).

### 세션 파일 `~/.claude/sessions/<pid>.json`

- 2.1.335 필드: `pid`, `sessionId`, `cwd`, `startedAt`, `procStart`, `kind`(`interactive`), `entrypoint`(`claude-vscode` 등), `name`, `nameSource`, `nameSince`, `status`, `statusUpdatedAt`, `updatedAt`, `version`, `pidDomain`, `peerProtocol`, `peerFeatures`, `messagingSocketPath`, `asksForConvertedSkills`.
- `status`: 실행 파일 문자열로 `busy`·`idle`·`waiting`을 확인했다. `waiting`이면 `waitingFor`에 이유 문구가 들어간다(`input needed`, `worker request`, `sandbox request`, `dialog open`, 그리고 맨 위 대화상자의 문구). 권한 대기는 이 경로로 알 수 있다.
- 2.1.37(WSL)은 `pid`, `sessionId`, `cwd`, `startedAt`, `kind`, `entrypoint`만 있고 `status`가 없다. 상태는 기록 파일로 추정해야 한다.
- 끝난 프로세스의 파일이 남는다(WSL 7개 중 살아 있는 프로세스 0개). 프로세스 생존을 직접 확인해야 한다. Windows는 `procStart`(프로세스 시작 FILETIME)로 PID 재사용을 가릴 수 있다.
- 같은 폴더에 `<pid>.<hex>.key` 파일이 있다. 세션 간 메시지용 비밀로 보이므로 읽지 않는다.

### 기록 파일 `~/.claude/projects/<인코딩된 cwd>/<sessionId>.jsonl`

- 최근 12개 파일의 레코드 종류: `assistant`, `user`, `attachment`, `system`(`compact_boundary`, `local_command`), `last-prompt`(`lastPrompt`), `ai-title`(`aiTitle`), `cost-state`(`totalCostUSD`, 모델별 누적 토큰), `queue-operation`, `api-request`·`api-request-blob`·`api-request-shape`, `data-flow-records`, `file-history-*`, `mode`, `tools-used`, `session-owner`, `atis-latch`, `derived-from`. 해석 실패 줄 0.
- `api-request-blob`에도 `tool_use` 블록이 들어 있어, 도구 집계는 `assistant` 레코드만 센다.
- 한 응답(`message.id`)이 여러 레코드로 나뉜다(738개 중 487개가 중복). 토큰은 `message.id`마다 한 번만 센다.
- `usage`: `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens` 등. 컨텍스트 사용량 = 마지막 응답의 세 입력 값 합.
- 컨텍스트 창 크기는 기록에 없다. 관측된 최대 컨텍스트가 469,820(`claude-opus-5-5`)으로 200k를 넘으므로 창 크기는 상태 줄 값이 없으면 추정으로 표시한다. `compact_boundary`의 `compactMetadata`에 `preTokens`·`postTokens`가 있다.
- `assistant.quotaLimits`는 한도에 걸렸을 때만 기록된다(전체 기록에서 9건, 모두 `status: rejected`, `rateLimitType: five_hour`, `resetsAt`). 사용률(%)은 없다.
- 파일 크기: 이 PC 204개, 최대 99.5MB, 합계 1.49GB. 처음 열 때 끝부분만 읽고 이후 늘어난 만큼 읽는다.
- 서브에이전트: `<sessionId>/subagents/agent-<id>.jsonl`과 `.meta.json`(`agentType`, `description`, `finished`, `spawnDepth`, `parentAgentId`, `model`, `toolUseId` 등). 122개 확인.

### 사용 한도

- 2.1.335 실행 파일에서 상태 줄 입력 JSON의 `rate_limits.five_hour`·`seven_day`(`used_percentage`, `resets_at`)와 `context_window`(`context_window_size`, `used_percentage`, `total_input_tokens`)를 만드는 코드를 확인했다. 실제 상태 줄 출력으로는 아직 확인하지 않았다(이 PC에 상태 줄 설정이 없고, 앱은 설정을 바꾸지 않는다).
- 사용률은 사용자가 안내서의 상태 줄 스크립트를 붙였을 때만 표시한다. 스크립트는 받은 JSON을 `~/.claude/agent-monitor/<session_id>.json`에 쓴다.

### 결정

- Windows 로컬은 파일을 직접 읽고, Mac 로컬·WSL·SSH 서버는 같은 POSIX `sh` 스크립트로 읽는다. 스크립트는 세션 파일과 생존 여부, 기록·서브에이전트 파일 크기를 내보내고, 두 번째 호출에서 요청한 위치부터 정해진 양만 읽는다. 출력은 호출마다 다른 끝 표시로 나눈다.
- WSL은 실행 중인 배포판만 읽는다(멈춘 배포판을 깨우지 않는다).

## 구현 검증 (2026-12-03, Windows 11, 브랜치 `feat/am-agent-monitor`)

실행한 것:

- 크레이트(`crates/agent-monitor`): `cargo test -p dachsterm-agent-monitor` 25 통과, clippy 경고 0. `sh` 스크립트를 실제로 돌리는 테스트(`cfg(unix)`)는 Windows에서 컴파일되지 않아 실행하지 않았다(macOS CI·Mac 대기).
- 실제 데이터: 이 PC의 실행 중 세션 3개를 읽었다(기록 24MB, 78ms). 같은 파일 반복 수정 경고가 실제 작업에서 6번 수정에 떠서 기준을 15분 안 8번으로 올렸다.
- WSL: 읽기 스크립트를 WSL Ubuntu-24.04의 `dash`와 가짜 `HOME`으로 돌려 세션·기록·서브에이전트 출력과 증분 읽기를 확인했다. 앱에서는 `wsl --list --running --quiet`(30초 보관) 뒤 `wsl --distribution <이름> --exec sh -s`로 읽는다.
- 화면: `tests/ui/agent-monitor.spec.ts` 3(가짜 스냅숏, 키보드 선택·세션 퇴장·작은 창·세션 메뉴), vitest(`src/features/agentMonitor` 17, 테마 어댑터, `src/app/agentSources.test.ts` 3, 전체 1,845). 1400×900 스크린샷으로 구역·한글 폭·충돌 표시를 눈으로 확인했다.
- 실제 앱: `node scripts/test-agent-monitor-native.mjs`(`verify-windows.ps1 -Native`에 연결) PASS 3줄. `CLAUDE_CONFIG_DIR`로 만든 가짜 폴더와 살아 있는 대리 프로세스로 세션 표시, 기록 추가 반영, 프로세스 종료 뒤 퇴장을 확인했다. `.key` 파일을 같은 폴더에 두고 읽지 않음을 전제로 한다(읽기 목록에 없음).
- 상태 줄 예시 스크립트(안내서 `사용 한도 표시`): 같은 표본 JSON으로 Git Bash `sh`, PowerShell 5.1, WSL `dash`에서 파일이 `~/.claude/agent-monitor/<session_id>.json`에 쓰이고 모델 이름이 출력됨을 확인했다.

대기:

- Claude Code가 상태 줄 명령에 `rate_limits`·`context_window`를 실제로 넘기는지(이 PC에 상태 줄 설정이 없고 앱은 설정을 바꾸지 않는다). 사람이 안내서 스크립트를 붙여 확인한다.
- 실제 SSH 서버의 Claude Code 세션 읽기(서버에 Claude Code가 있는 환경 필요). 같은 `sh` 스크립트이므로 WSL 결과로 대신하지 않는다.
- Mac: 빌드, `/bin/sh` 로컬 읽기, 프로세스 생존 확인(`kill -0`), WKWebView의 캔버스 글꼴 폭.
- 이 PC·WSL 탭의 `이 폴더에서 터미널 열기`와 탭 이동은 실제 앱에서 눌러 보지 않았다(SSH 탭 경로는 기존 FX.2의 `openHere`).
