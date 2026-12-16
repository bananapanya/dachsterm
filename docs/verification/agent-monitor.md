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

## Windows 실환경 확인 (2026-12-03, 브랜치 `verify/am-windows`)

사용자 요청으로 이 PC의 Claude Code 사용자 설정에 안내서의 PowerShell 상태 줄 스크립트를 등록했다(`~/.claude/settings.json`의 `statusLine`, 원래 파일은 `settings.json.before-agent-monitor`로 보관).

- 상태 줄 실제 값: 앱의 PowerShell 탭에서 실제 `claude` 2.1.114(`--model haiku`, 한 턴)를 실행했다. 상태 줄 파일의 첫 기록에는 `rate_limits`가 없고, 응답 뒤 다시 그려질 때 `rate_limits.five_hour`·`seven_day`(`used_percentage`, `resets_at`)가 들어왔다. `context_window`는 첫 기록부터 `context_window_size`, `used_percentage`, `remaining_percentage`, `current_usage`, `total_input_tokens`, `total_output_tokens`를 담았다. 모니터 맨 윗줄에 5h·7d 사용률과 리셋까지 남은 시간이 나왔다.
- VS Code 확장 2.1.335 세션은 설정 뒤에도 상태 줄 파일을 남기지 않았다. 사용률은 터미널에서 실행한 세션이 있을 때만 나온다(안내서에 적음).
- 실행하는 동안 `claude`가 사용자 설정(`autoUpdatesChannel: latest`)에 따라 2.1.335로 올라갔다. 새 버전은 처음 실행할 때 사용자 설정을 정하는 질문을 띄우므로 `npm run test:agent-monitor:live`는 키를 보내지 않고 요청을 인자로 넘긴다. 사용자 지시로 앱의 PowerShell 탭에서 `%TEMP%\dachsterm-am-live`의 `claude`를 한 번 실행해 화면을 보며 답했다: 폴더 신뢰 `Yes, I trust this folder`, 새 전체 화면 렌더러 `Yes, try it`. 브라우저 도구(Claude in Chrome) 질문은 이 실행과 다시 실행에서 나오지 않았다.
- 이 대화(Claude Code 세션) 안에서 띄운 앱은 `CLAUDE_CODE_CHILD_SESSION` 같은 표시를 셸에 물려주고, 2.1.335는 그 표시를 보면 대화 기록을 남기지 않는다(`Transcript saving is off`). 사람이 띄운 앱에는 없는 값이라 라이브 검사가 앱을 띄우기 전에 `CLAUDECODE`·`CLAUDE_CODE_*`를 지운다.
- 그 뒤 `npm run test:agent-monitor:live` PASS 4줄(2.1.335): 앱 탭에서 시작한 세션 표시, 상태 줄 키 `five_hour`·`seven_day`(`resets_at`, `used_percentage`)와 `context_window`, 모니터의 5h·7d와 대화 제목 이름, 프로세스 종료 뒤 퇴장.
- 이 PC·WSL 탭 메뉴: `node scripts/test-agent-monitor-native.mjs` PASS 9줄. 가짜 폴더를 `WSLENV`로 WSL Ubuntu-24.04에도 넘기고 WSL 안 대리 프로세스로 세션을 만들어, 두 기계 모두 세션 표시, `이 폴더에서 터미널 열기`(PowerShell은 `Get-Location`, WSL은 `$PWD`로 폴더 확인), 같은 기계의 탭으로 이동, 프로세스 종료 뒤 퇴장을 확인했다.
- SSH 서버: `npm run test:agent-monitor:ssh` PASS 4줄. Docker OpenSSH 서버에 가짜 폴더와 대리 프로세스를 두고 앱의 SSH 탭 연결로 세션 표시, 증분 읽기, 서버 폴더에서 터미널 열기(새 연결이 셸을 띄운 뒤 `cd`), 종료 뒤 퇴장을 확인했다. 서버에서 실제 Claude Code를 돌린 것은 아니다.
- 실제 화면에서 고친 것:
  - 대화 제목: 세션 이름이 Claude Code가 폴더로 만든 이름(`nameSource: derived`, 예 `dachsterm-workspace-76`)이라 같은 저장소의 세션들이 구분되지 않았다. 사용자 이름 → 대화 제목(`ai-title`) → 자동 이름 → 폴더 순으로 바꿨다.
  - `⇧F10`의 `⇧`처럼 글꼴이 한 칸보다 넓게 그리는 기호가 다음 글자와 겹쳤다. 한 칸에 맞춰 줄인다(`grid.test.ts`).
  - play 구역에서 긴 이름끼리 겹쳤다. 캐릭터 간격에 맞춰 자른다.
  - 화살표 선택이 순환해 마지막에서 처음으로 가는데, 처음으로 바로 갈 키가 없었다. `Home`·`End`를 넣었다.
- 실제 데이터에서 같은 저장소의 두 세션(이 대화와 메인 트리의 다른 세션)에 같은 폴더 충돌 표시가 떴다.

### 끝난 세션의 마지막 사용 한도 (브랜치 `feat/am-usage-last`)

사용자 요청: 사용률을 남기는 세션이 없을 때 마지막 값을 몇 분 전 기준인지와 함께 보인다. 상태 줄 사본은 세션이 끝나도 남으므로, 기계마다 가장 최근에 바뀐 사본 4개(`ls -t`, 시각은 `stat -c %Y` 또는 BSD `stat -f %m`, Windows는 직접 읽기)에서 사용률이 있는 가장 새 것을 기억한다. 화면은 가장 새 사본의 값을 쓰고, 1분 넘게 지난 값에 `36m 전 기준`을 붙인다. 리셋 시각이 지난 창은 `정보 없음`이다. 5시간 속도 추정은 사본이 쓰인 시각으로 표본을 찍고 같은 사본은 한 번만 센다.

- 크레이트 시험 28개 통과(사본 파싱, 숫자 없는 새 사본 건너뛰기, 지난 리셋 제외). `sh` 스크립트를 실제로 돌리는 `cfg(unix)` 시험에 사본 두 개를 더했으나 Windows에서는 돌지 않는다. 같은 DISCOVER 스크립트를 WSL Ubuntu-24.04의 `dash`로 돌려 새 사본 4개만, 공백 있는 경로, 초 단위 시각이 나오는 것을 확인했다. BSD `stat -f %m` 분기는 Mac 대기.
- 실제 앱(디버그 빌드, 이 PC의 실제 `~/.claude`): 터미널 세션 없이 VS Code 세션 둘만 실행 중일 때 맨 윗줄에 `5h 38% 리셋 1m │ 7d 5% 리셋 6d14h  36m 전 기준`이 나왔다.

## 자원 사용과 세션이 많을 때 (2026-12-16, 브랜치 `feat/am-resource`)

커밋 직전 소스로 검사했고, 그 뒤 문서만 고쳤다.

화면 그리기(Chromium, d3d11, 1600×1000, 움직이는 fixture). 값은 한 코어를 100%로 본 화면 프로세스 + GPU 프로세스 CPU다. 잰 뒤 캐릭터 자리 잡기만 조금 고쳤다.

| 세션 | 전 | 후 |
|---|---|---|
| 1 | 25.6 + 39.6 | 12.6 + 8.2 |
| 4 | 34.6 + 60.1 | 15.2 + 8.1 |
| 12 | 50.5 + 94.3 | 20.2 + 10.3 |
| 24 | 49.5 + 92.0 | 22.6 + 10.2 |
| 40 | 54.4 + 103.4 | 23.1 + 10.7 |

- 읽기: 이 PC의 실제 `~/.claude`에서 세션 찾기가 한 번에 약 65ms → 9ms(릴리스 빌드, 첫 번째는 160ms). 서브에이전트 파일 목록 `sh` 구문은 파일 0·1·2·100개에서 옛 구문과 출력이 같았고, 100개일 때 WSL `dash`에서 142ms → 6ms다. 세션이 없는 WSL 배포판과 서버는 10초마다 읽으므로, 그곳에서 새로 시작한 세션은 최대 10초 늦게 나온다.
- 자동 검사: vitest 2,466, `cargo test --workspace` 1,184 + 103, Playwright 1,129, typecheck·prettier·clippy·fmt·빌드·의존성 감사 통과. `verify-windows.ps1`은 git이 무시하는 `.tools/promo/capture-agent-monitor.mjs`의 eslint 오류에서 멈춰, 그 폴더를 빼고 나머지 단계를 하나씩 돌렸다.
- 실제 앱(디버그 빌드): `test-agent-monitor-native.mjs`(이 PC·WSL Ubuntu-24.04), `test:agent-monitor:ssh`(Docker OpenSSH) 통과. 세션이 많을 때의 화면은 브라우저 fixture(4·12·24·40개)로만 확인했다.
- 가끔 실패하던 `agent-messages.spec.ts`: 새 값이 화면에 반영되기 전 프레임까지 기록해 옛 로그 줄과 섞였다. fixture의 `__setSnapshot`이 바로 반영하게 고쳤고, 두 스펙을 30번씩 반복해 330개가 모두 통과했다.

대기:

- Claude Code가 있는 실제 SSH 서버. 읽기 경로(앱의 SSH 연결, `sh` 스크립트, 증분 읽기, 생존 확인)는 위 OpenSSH 검사로 확인했다.
- Mac: 빌드, `/bin/sh` 로컬 읽기, 프로세스 생존 확인(`kill -0`), 사본 시각의 BSD `stat -f %m`, WKWebView의 캔버스 글꼴 폭.
- Mac: 바뀐 그리기(WKWebView의 `putImageData`·`destination-over`)의 모양과 CPU, 서브에이전트 목록 구문의 `/bin/sh`·BSD `wc`.
