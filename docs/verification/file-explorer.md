# 파일 탐색(FX) 검증 기록

[설계안](../design/file-explorer.md)의 FX.0 실측과 FX 구현의 검증을 둔다. progress에는 결론만 적는다.

- 실측 환경: MacBook(Apple Silicon, macOS, Darwin 27.2.0, 10코어), Rust 1.99.1(저장소 고정), Docker Desktop, 2026-11-30. Windows 실측은 하지 않았다.
- 실측 코드는 제품에 남기지 않았다. 크레이트 시험은 세션 임시 폴더의 별도 크레이트에서, 실행 파일 크기는 `git archive`로 만든 소스 사본(저장소 밖)에서 했다.
- 측정 중 다른 세션의 Docker 컨테이너(kind 클러스터 등)가 Docker VM에서 CPU를 약 480% 쓰고 있었고 macOS 부하 평균이 130~310이었다. 시간 숫자는 이 부하 아래 값이다. 측정마다 부하를 적었다.

## FX.0 실측 요약

| # | 항목 | 결과 | 설계 변경 |
|---|---|---|---|
| 1 | 크레이트 빌드·감사·크기 | macOS arm64 빌드 통과. 제품 그래프에 13개 추가, 기존 버전 변경 없음, 감사 게이트 0건. 릴리스 실행 파일 +1,239,184바이트(+2.9%). Windows 빌드는 **대기** | §5.2·§6: `zip`은 기본 기능을 끄고 `deflate-flate2`만 켠다 |
| 2 | 이 PC 검색 시간 | 이 저장소에서 무시 적용 시 이름 5~20ms, 내용 16~53ms. 무시 미적용(15만 항목, 64GiB)은 이름 0.13~0.5초, 내용 9.1~11.7초 | §5.2: 병렬 걷기, 상한 초기값 유지 |
| 3 | 서버 `find`·`grep` | BusyBox 1.37은 `grep -Z`·`--exclude-dir`·`find -printf`가 없고 `grep -I`가 이진 파일을 건너뛰지 않는다. 출력이 없는 `grep`은 채널을 닫아도 연결이 끊겨도 서버에 남는다. 표준 입력 EOF 래퍼로 두 서버 모두 1~5초 안에 정리됨. russh·systemd 호스트는 **대기** | §5.2: 래퍼 필수, GNU·BusyBox 판별과 명령, BusyBox 출력 해석. `rg` 없는 서버는 `.gitignore`를 적용할 수 없어 숨김만 빼고 옵션 옆에 알린다(2026-12-01 사용자 결정) |
| 4 | WSL 공유 경로와 배포판 안 실행 | Windows 전용이라 **대기** | 없음(§5.2의 "FX.0에서 확정"은 그대로 둔다) |
| 5 | 새 탭 첫 프롬프트 `cd`, 로컬 셸 시작 폴더 | bash·zsh·fish에서 공백·한글·따옴표·`$` 폴더로 이동. **fish는 연속·끝 역슬래시 폴더에서 실패**(`posixQuote`). 테마 프롬프트는 안내로 감. 과부하로 fish·Debian은 대기 시간을 늘린 진단 결과. macOS 로그인 셸은 시작 폴더에 머묾(`PWD` 필요). Windows 셸과 Windows OpenSSH 서버는 **대기** | §3: SSH 인용을 fish 공용으로, `PWD` 전달. §5.2: 실행 채널의 바깥 인용도 같게 |
| 6 | 편집기로 폴더 열기 | VS Code는 Finder와 같은 `PATH`로 폴더 창을 연다. 나머지는 설치돼 있지 않아 **대기**. 패키지 앱 안에서의 확인은 FX.2 구현 뒤 | §3: `folders` 표시는 확인한 편집기부터 |
| 7 | 압축 이름 인코딩, 큰 `tar.gz` | 표시 없는 CP949 이름은 zip 크레이트가 CP437로 읽어 깨진다. macOS 압축(ditto)과 Info-ZIP은 **UTF-8 이름에 표시를 하지 않는다**. 2만7천 항목 `tar.gz` 목록 2.1~3.0초 | §6: 표시 없으면 UTF-8 → CP949 → CP437 순, `__MACOSX/` 처리 |
| 8 | 주소줄 한글 조합(WKWebView) | 사람 입력이 필요해 **대기** | 없음 |

## 1. 크레이트 빌드, 의존성 감사, 실행 파일 크기

빌드(macOS arm64): 임시 크레이트에 아래를 넣고 `cargo build --release`가 통과했다(경고는 측정 코드 자체의 1건). 이름·내용 검색, ZIP 읽기, `tar.gz` 목록을 실제로 호출하는 코드다.

```toml
ignore = "0.4.35"
grep-searcher = "0.1.18"
grep-regex = "0.1.15"
grep-matcher = "0.1.10"
zip = { version = "9.9.0", default-features = false, features = ["deflate-flate2"] }
tar = "0.4.46"        # 이미 제품 Cargo.lock에 있음(간접 의존)
flate2 = "1.1.11"     # 제품의 직접 의존성
```

- `zip` 9.9.0의 기본 기능은 AES, bzip2, LZMA, xz, zstd, PPMd, deflate64, zopfli를 모두 켠다. ZIP·JAR·WAR 읽기에는 저장(stored)과 deflate만 있으면 되므로 기본 기능을 끈다. deflate64(Windows 탐색기가 큰 파일에 쓰는 경우가 있다)는 FX.6에서 필요하면 더한다.
- Windows(`x86_64-pc-windows-msvc`) 빌드는 **대기**. `cargo metadata --filter-platform`으로 본 Windows 그래프의 새 크레이트는 macOS와 같고, 13개 모두 `cc`(C 빌드)에 의존하지 않는다(사본 `Cargo.lock`의 의존 목록으로 확인).

의존성 감사: `git archive`로 만든 사본의 `src-tauri/Cargo.toml`에 위 의존성을 더해 `cargo build --release -p dachsterm`으로 잠금 파일을 만들고 저장소의 게이트를 그대로 돌렸다.

- 제품 `Cargo.lock` 716개 → 729개. 새 크레이트 13개: `bstr` 1.14.0, `constant_time_eq` 0.6.2, `crossbeam-deque` 0.8.8, `crossbeam-epoch` 0.9.21, `encoding_rs_io` 0.1.8, `globset` 0.4.22, `grep-matcher` 0.1.10, `grep-regex` 0.1.15, `grep-searcher` 0.1.18, `ignore` 0.4.35, `memmap2` 0.9.12, `typed-path` 0.13.0, `zip` 9.9.0. 기존 크레이트의 버전 변경과 제거는 없다.
- 라이선스: MIT OR Apache-2.0, Unlicense OR MIT(ripgrep 계열), CC0-1.0 OR MIT-0 OR Apache-2.0(`constant_time_eq`), MIT(`zip`).
- `node scripts/audit-dependencies.mjs`(cargo-audit 0.22.2, 공지 1,590건): `0 findings, 1 excepted, 0 exception problems`. 예외 1건은 기존 `chrono` 공지다. 추가 전 잠금 파일과 `cargo audit` 경고 목록이 같다(새 공지 없음).

릴리스 실행 파일 크기(`cargo build --release -p dachsterm`, 프런트엔드 `dist` 포함, 같은 대상 폴더에서 연속 빌드):

| | 기준(`d5f8876`) | 후보 추가 | 차이 |
|---|---:|---:|---:|
| `target/release/dachsterm` | 42,155,640 | 43,394,824 | +1,239,184 (+2.9%) |
| `strip` 후 | 30,563,904 | 31,455,624 | +891,720 |

- 패키지(`.app`, DMG) 크기는 빌드하지 않았다. 실행 파일이 앱 크기의 대부분이므로 증가분은 위와 비슷할 것으로 보지만 측정값은 아니다.
- 측정 중 실수: 크기 측정용 사본 실행 파일이 호출 경로에 닿는지 확인하려고 5초 실행했을 때 앱이 실제로 시작돼, 사용자 앱 데이터의 `sessions.sqlite3-wal`·`-shm`이 갱신됐다. 같은 `dev` 코드의 정상 시작 절차이며 프로세스는 남지 않았다.

## 2. 이 PC 검색 시간

방법: 임시 크레이트의 측정 바이너리(`ignore` `WalkBuilder`, 내용은 `grep-searcher` + `grep-regex` 글자 그대로, 이진 파일은 첫 NUL에서 중단, 16MiB 넘는 파일 건너뜀). 첫 결과 시간은 시작부터 첫 일치까지, 전체 시간은 걷기가 끝날 때까지. 디스크 캐시는 비우지 않았다(macOS `purge`는 관리자 권한이 필요). 각 조건의 첫 실행도 표에 넣었다.

대상: 이 저장소 작업 트리 `/Users/tdkim/Work/dachsterm-workspace`(`node_modules` 474MB, `target` 61GB).

| 조건 | 걷는 항목 |
|---|---:|
| 기본(`.gitignore`·숨김 제외) | 1,535 |
| 무시 미적용(모두 포함) | 154,812 |

이름 검색(낱말이 모두 상대 경로에 있으면 일치, 소문자 비교). 반복: 기본 6회, 무시 미적용 5회(첫 실행 1회 별도). 부하 평균 170~195.

| 조건 | 낱말 | 일치 | 순차 걷기 첫 결과 / 전체 | 병렬 걷기 첫 결과 / 전체 |
|---|---|---:|---|---|
| 기본 | `session` | 74 | 0.9~10.2ms / 4.2~19.2ms | 1.4~5.9ms / 5.7~16.7ms |
| 기본 | `launch ts` | 9 | 1.4~2.2ms / 7.6~10.1ms | 1.7~5.8ms / 4.9~11.7ms |
| 무시 미적용 | `session` | 266 | 17.9~55.3ms / 352.8~497.8ms | 0.3~2.6ms / 140.7~525.7ms |
| 무시 미적용 | `launch ts` | 25 | 305.6~357.9ms / 330.5~381.5ms | 0.7~2.0ms / 134.4~258.0ms |

내용 검색(병렬 걷기). 반복: 기본 6회, 무시 미적용 3회(첫 실행 1회 별도). 부하 평균 127~195.

| 조건 | 낱말 | 검색한 파일 | 16MiB 초과 건너뜀 | 일치 파일·줄 | 첫 결과 | 전체 |
|---|---|---:|---:|---|---|---|
| 기본 | `typeAtPrompt` | 1,419(22MiB) | 0 | 3·10 | 4.1~17.8ms | 21.9~53.1ms |
| 기본 | 없는 낱말 | 1,419 | 0 | 0 | — | 16.1~37.3ms |
| 무시 미적용 | `typeAtPrompt` | 147,191(64,295MiB) | 567 | 5·19 | 3.4~34.3ms | 7.1~11.7초 |
| 무시 미적용 | 없는 낱말 | 147,191 | 567 | 0 | — | 9.1~10.1초 |

- 무시 미적용 첫 실행의 `/usr/bin/time -l`: 실제 7.14초, 사용자 0.38초, 시스템 11.68초, 최대 상주 메모리 70,746,112바이트. 대부분 파일 열기·이진 판정의 시스템 시간이다.
- 참고(같은 폴더, 같은 부하): `rg -c typeAtPrompt` 0.04~0.07초(3회), `rg -uuu -c typeAtPrompt` 55.6~67.4초(2회). `-uuu`는 이진 파일도 끝까지 읽으므로 우리 설정(첫 NUL에서 중단)보다 느리다.

결론:

- 기본 설정(§8 결정 4)에서는 `node_modules`·`target`이 빠져 이름·내용 모두 0.1초 안에 끝난다.
- 무시 미적용에서도 이름 검색은 병렬 걷기로 첫 결과가 수 ms, 전체가 0.5초 안이다. 순차 걷기는 드문 낱말의 첫 결과가 0.3초 넘게 늦으므로 병렬 걷기를 쓴다.
- 무시 미적용 내용 검색은 약 10초가 걸리므로 진행 표시와 중지가 필요하다(설계대로). 이진 파일은 첫 NUL에서 중단해야 한다.
- 상한 초기값(이름 5,000, 내용 파일 500·줄 5,000, 16MiB)은 이 측정에서 바꿀 근거가 없다. 16MiB 초과 파일은 무시 미적용에서 567개였다(`target` 562, `node_modules` 4, `dist` 1).

## 3. 서버의 `find`·`grep`

서버: 5.1과 같은 컨테이너 둘. Debian 12.15(GNU findutils 4.9.0, GNU grep 3.8, ripgrep 13.0.0)와 Alpine 3.24.4(BusyBox v1.37.0의 `find`·`grep`·`xargs`, `rg` 없음). 접속은 SSH 실행 채널(PTY 없음)이다.

### 3.1 옵션

작은 폴더(숨김 폴더, `node_modules`, 한글·공백 폴더, 이름에 줄바꿈이 든 파일, NUL이 든 이진 파일)에서 옵션마다 한 번씩 실행했다.

| 옵션 | GNU | BusyBox 1.37 |
|---|---|---|
| `find -print0` | 됨 | 됨 |
| `find -iname`, `-ipath`, `-path … -prune`, `-name '.*' ! -name . -prune`, `-maxdepth`, `-mindepth`, `-type f`, `-size -16384k`, `-xdev`, `-regex`, `-newer`, `-quit` | 됨 | 됨 |
| `find -printf` | 됨 | **없음**(`unrecognized: -printf`) |
| `grep -r -n -H -F -E -i -m -e -s --color=never` | 됨 | 됨 |
| `grep -Z`, `--null`(파일 이름 뒤 NUL) | 됨(`파일\0줄:내용`) | **없음** |
| `grep -I`(이진 파일 건너뜀) | 됨 | **받기만 하고 건너뛰지 않음**(`bin.dat:1:needle`이 나옴) |
| `grep --exclude-dir`, `--include`, `--line-buffered`, `-z` | 됨 | **없음** |
| `find … -print0 \| xargs -0 grep -nH` | 됨 | 됨 |
| `-I` 없이 이진 파일 | `binary file matches` | 일치 줄을 그대로 낸다 |
| `rg --files --null`, `rg -n --null --no-heading --color never -F -e` | 됨(숨김 제외가 기본, `--hidden --no-ignore`로 포함, 이진 파일은 폴더 검색에서 뺌) | 없음 |

- 판별: `grep -Z -e x /dev/null`의 종료 코드가 GNU는 1(일치 없음), BusyBox는 2(옵션 오류)라 기능 시험 한 번으로 갈린다. `--version`은 BusyBox에서 오류다.
- BusyBox에서는 내용 결과를 NUL로 나눌 방법이 없다. `파일:줄:내용`을 첫 `:숫자:`에서 나누면 이름에 `:숫자:`나 줄바꿈이 든 파일만 잘못 읽는다. 이진 파일의 일치 줄도 섞인다.

### 3.2 채널을 닫았을 때 서버 프로세스

방법: paramiko 5.1.0 클라이언트가 실행 채널로 작업을 시작하고 1.5초 동안 출력을 읽은 뒤 채널을 끝냈다. 끝내는 방식 셋: EOF 없이 CLOSE만(제품의 `remote_exec`가 취소할 때 russh `Channel::close`로 보내는 것과 같다), EOF 다음 CLOSE, 연결 종료(`Transport.close`). 관찰은 다른 연결에서 `ps`로만 했고 서버의 프로세스를 죽이지 않았다. 시나리오마다 없는 경로 인자를 표식으로 붙여 구분했다. 컨테이너는 1분 넘게 걸리는 작업량을 두었다: `/data`(텍스트 400개, 812.5MB), `/tree`(빈 파일 30만 개), 일치하지 않는 역참조 패턴(`/pat`). 과부하 아래에서 래퍼 없이 끝까지 돌린 시간은 Alpine에서 일치가 많은 `grep` 205초, 일치 없는 `grep` 363초였다.

래퍼(IX.0(2)과 같은 형태): `sh -c '<명령> & p=$!; cat >/dev/null; kill "$p" 2>/dev/null; wait "$p" 2>/dev/null'`

| 작업 | 래퍼 | GNU(세 방식) | BusyBox(세 방식) |
|---|---|---|---|
| 일치가 많은 `grep -rnI line /data` | 없음 | 1초 안에 끝남 | 1초 안에 끝남 |
| 같음 | 있음 | 1초 안(EOF+CLOSE 1건은 5초 안) | 1초 안 |
| 일치 없는 `grep -rnI -f /pat /data` | 없음 | **15초 뒤에도 남음(세 방식 모두)** | **15초 뒤에도 남음(세 방식 모두)** |
| 같음 | 있음 | 1초 안 | 1초 안(EOF+CLOSE 1건은 5초 안) |
| 출력이 많은 `find /tree /data` | 없음 | 1초 안 | 1초 안 |
| 같음 | 있음 | 1초 안 | 1초 안 |
| 일치 없는 `find … -name zzqx-none` | 둘 다 | 판정 못 함: 캐시가 데워져 1.5초 안에 스스로 끝났다 | 같음 |

- 출력을 쓰는 프로세스는 채널이 끝나면 다음 쓰기에서 끝난다. 출력이 없는 프로세스는 아무 신호도 받지 않아 스스로 끝날 때까지 남는다. IX.0(2)의 `kubectl`과 같은 현상이다. 래퍼 없이 남은 `grep`은 30분 안에 스스로 끝났다(19:57 확인).
- 래퍼는 세 방식 모두에서 두 서버의 `sh`(dash, BusyBox ash)로 동작했다. 래퍼 안에서도 `grep`의 출력이 클라이언트로 그대로 왔다.
- 일치 없는 `find`는 판정하지 못했지만 출력이 없다는 점에서 일치 없는 `grep`과 같으므로 같은 래퍼를 쓴다.
- systemd 호스트와 제품 엔진(russh)으로 닫는 것은 **대기**(IX.0(2)과 같은 이유).

## 5. 새 탭 첫 프롬프트의 `cd`와 로컬 셸 시작 폴더

### 5.1 SSH 새 탭(원격)

방법: 앱의 흐름을 그대로 다시 돈다. 앱은 SSH에 `LANG`을 보내지 않으므로(`terminal_start::begin`은 `COLORTERM`만) `ssh -F /dev/null -tt`로 접속했다. 출력은 `@xterm/headless` 6.0.0(앱과 같은 xterm 버전)에 넣고, 프롬프트 판정은 `directoryHook.ts`의 정규식을 원본 파일에서 읽어 `DirectoryHookInstaller.atPrompt`와 같은 조건(출력 300ms·입력 1초 조용함, 커서 앞 글자)으로 했다. xterm이 터미널 질의에 내는 응답은 앱처럼 서버로 보내고 입력으로 셌다. bash·zsh 계정은 먼저 `shellHook({ guide: false })`를 프롬프트에 입력하고 준비 표식을 기다린 뒤(앱의 `remote` 방식), `typeAtPrompt`처럼 쉬는 프롬프트에 `cd <posixQuote(폴더)>`를 한 번 입력했다. 결과는 그 뒤 `$PWD`를 출력시켜 읽고, fish는 OSC 7 보고도 함께 봤다. 스크립트는 세션 임시 폴더에 두었다.

서버: Docker 컨테이너 둘. Alpine 3.24.4(OpenSSH 10.3p1, bash 5.3.9, zsh 5.9, fish 4.6.0, BusyBox ash)와 Debian 12.15(OpenSSH 9.2p1, bash 5.2.15, zsh 5.9, fish 3.6.0, dash). 계정: 기본 설정 bash, 설정 파일 없는 zsh, oh-my-zsh 기본 테마 모양 프롬프트(`➜  ~ `)를 둔 zsh, 기본 설정 fish, `/bin/sh`.

폴더 6개(연결마다 하나): `/tmp/fx/plain`, `/tmp/fx/공백 있는 폴더`, `/tmp/fx/it's`, `/tmp/fx/back\slash`, `/tmp/fx/$HOME`, `/tmp/fx/a"b`. 추가로 bash·fish에서 `/tmp/fx/two\\\\bs`(역슬래시 4개), `/tmp/fx/end\\`(끝 역슬래시 2개).

Docker VM 과부하(부하 평균 400~460) 때문에 접속과 첫 프롬프트가 10~50초 걸렸다. 앱의 10초(`promptMs`, 훅의 `promptWaitMs`) 안에 프롬프트가 오지 않은 실행은 진단용으로 대기 시간만 60~120초로 늘려 다시 돌렸다. 표의 "진단"이 그 경우다. 정상 부하에서 10초 안에 프롬프트가 오는지는 이 측정으로 판정하지 않았다.

| 서버 | 셸 | 결과 |
|---|---|---|
| Alpine | bash 5.3.9 | 6/6 통과(앱 시간). 훅 준비 뒤 `cd` |
| Alpine | zsh 5.9(설정 없음) | 6/6 통과(앱 시간) |
| Alpine | zsh `➜  ~ ` 프롬프트 | 0/6. 프롬프트로 판정하지 않아 훅도 `cd`도 입력하지 않음(`noPrompt`) |
| Alpine | fish 4.6.0 | 6/6 통과(진단, 첫 프롬프트 13.7~14.4초). 앱 시간으로는 프롬프트 전 시간 초과 |
| Alpine | fish 4.6.0, 역슬래시 4개·끝 역슬래시 | **0/2. `cd` 실패, 홈에 남음** |
| Alpine | bash 5.3.9, 역슬래시 4개·끝 역슬래시 | 2/2 통과 |
| Alpine | BusyBox ash(대상 외) | 앱 시간으로 두 번 실행해 1/6, 4/6. 실패는 모두 프롬프트 시간 초과. 프롬프트 뒤 커서 위치 질의(`ESC[6n`)를 보내 응답이 입력으로 세어지므로 1초 더 기다린다 |
| Debian | bash 5.2.15 | 6/6 통과(진단, 첫 프롬프트 약 21초) |
| Debian | zsh 5.9(설정 없음) | 0/6. `zsh-newuser-install` 메뉴가 떠서 프롬프트가 없음. 아무것도 입력하지 않음(올바른 동작) |
| Debian | zsh `➜  ~ ` 프롬프트 | 0/6. Alpine과 같음 |
| Debian | fish 3.6.0 | 3/3 통과(진단, 폴더 3개, 첫 프롬프트 약 51초) |
| Debian | dash(대상 외) | 6/6 통과(진단) |

- fish의 작은따옴표 안에서는 `\\`와 `\'`가 이스케이프다. `posixQuote`가 만드는 `'…\\…'`는 fish에서 역슬래시 하나로 바뀌고, `'end\\'`는 끝 따옴표가 이스케이프돼 다른 경로가 된다. 같은 `posixQuote`를 쓰는 DX.7 시작 줄(`startLine`)도 같다. 역슬래시와 `'`를 따옴표 밖에서 `\\`, `\'`로 쓰면 POSIX 셸과 fish가 같게 읽는다(아래 5.2).
- 테마 프롬프트(`➜  ~ `처럼 끝이 기호가 아닌 것)는 `atShellPrompt`가 받지 않아 `noPrompt`가 된다. 설계대로 직접 실행할 줄을 보이는 경로로 간다. DX.7도 같다.
- fish 4.6은 시작할 때 터미널 질의(kitty 키보드 `CSI ? u`, XTVERSION, OSC 11, XTGETTCAP, DA1)를 보내고 응답을 받은 뒤 프롬프트를 그린다. xterm이 응답하므로 문제는 없지만 응답이 입력으로 세어져 첫 판정이 1초 늦어진다.
- Windows OpenSSH 서버는 **대기**(Windows 전용 환경).

### 5.2 실행 채널 명령의 인용과 fish 로그인 셸

`remote_exec::start`는 스크립트를 `sh -c '<POSIX 인용>'`으로 감싸 로그인 셸에 넘긴다. 서버 검색도 같은 방식이면 로그인 셸이 fish일 때 바깥 인용을 fish가 먼저 읽는다. `sh -c (인용(printf '%s\n' 인용(낱말)))`를 Alpine의 bash·fish 계정으로 실행했다.

| 낱말 | bash, POSIX 인용 | fish, POSIX 인용 | fish, 따옴표 밖 `\\`·`\'` |
|---|---|---|---|
| `a\\b` | 그대로 | `a\b`(바뀜) | 그대로 |
| `end\` | 그대로 | 문법 오류 | 그대로 |
| `it's` | 그대로 | 문법 오류(중첩 인용의 `\'`) | 그대로 |
| `\d+` | 그대로 | 그대로 | 그대로 |

- 따옴표 밖 `\\`·`\'` 방식은 bash에서도 네 낱말 모두 그대로였다.
- 이것은 FX 밖의 기존 `remote_exec::quote`에도 해당한다. fish 로그인 셸 서버에서 스크립트에 `'`가 중첩되거나 역슬래시가 있으면 깨진다. FX.4에서는 새 채널의 바깥 인용에 이 방식을 쓰고, 기존 호출부는 별도 작업으로 다룬다.

### 5.3 이 PC 로그인 셸의 시작 폴더(macOS)

방법: 제품의 `shell_command`와 같게 `<셸> -l`을 PTY에서 띄우되 작업 폴더만 바꿨다(Python `pty.fork` 후 `chdir`). 사용자의 실제 설정 파일이 그대로 적용된다. 셸이 준비된 뒤 `$PWD`와 `pwd -P`를 출력시켰다. 셸: `/bin/zsh` 5.9(사용자 로그인 셸), `/bin/bash` 3.2.57.

| 폴더 | zsh `-l` | bash `-l` |
|---|---|---|
| `…/start/plain` | 그 폴더 | 그 폴더 |
| `…/start/공백 있는 폴더` | 그 폴더 | 그 폴더 |
| `…/start/it's` | 그 폴더 | 그 폴더 |
| NFD로 만든 `…/start/자모분리` | 그 폴더(NFD 그대로) | 그 폴더 |
| `/tmp/…/start/plain`(심볼릭 링크 경로), `PWD` 없음 | `/private/tmp/…`(실제 경로) | `/private/tmp/…` |
| 같은 경로, `PWD`를 그 경로로 | `/tmp/…`(`pwd -P`는 `/private/tmp/…`) | 같음 |

- 로그인 설정을 읽은 뒤에도 셸은 시작 폴더에 머문다.
- portable-pty 0.9.0의 `CommandBuilder::cwd`는 작업 폴더만 바꾸고 `PWD`를 두지 않는다. 심볼릭 링크 경로를 그대로 보이려면 `PWD`도 넘겨야 한다.
- PowerShell, 명령 프롬프트, `wsl --cd`는 **대기**(Windows 전용).

## 6. 편집기로 폴더 열기

제품의 실행 방식: `local_files_edit` → `Opener::Editor::launch`가 `editor_location::resolve(program)`으로 찾은 실행 파일에 경로를 별도 인자로 넘겨 직접 실행한다(셸을 거치지 않음). `local_files_edit`는 지금 경로가 파일인지 검사하지 않지만 화면은 파일에만 메뉴를 낸다.

방법: Finder로 실행한 앱의 환경을 흉내 내 `env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME USER TMPDIR`로, 새 세션(`start_new_session`)에서 표준 입력 없이 같은 방식으로 실행했다. 대상 폴더는 `공백 있는 폴더`(공백·한글 이름).

| 편집기 | 이 Mac | 결과 |
|---|---|---|
| Visual Studio Code (`…/Contents/Resources/app/bin/code`) | 설치됨 | 종료 코드 0, 출력 없음. 6초 뒤 `code --status`에 `Window (Welcome — 공백 있는 폴더)`가 생겨 폴더가 작업 공간 창으로 열렸다. `code`는 `#!/usr/bin/env bash` 스크립트이고 `/bin/bash`로 돈다. VS Code가 이미 실행 중인 상태에서만 봤다(실행 중이 아닐 때 첫 실행은 미확인) |
| Cursor, Windsurf, Zed, Sublime Text, BBEdit, CotEditor | 없음 | **대기**(설치된 Mac 필요) |
| 텍스트 편집기(TextEdit) | 있음 | 실행하지 않았다. 폴더를 여는 기능이 없는 편집기라 `folders` 대상이 아니다 |

- 패키지 앱(`.app`) 안에서 폴더를 넘기는 경로는 FX.2 전에는 화면에서 부를 수 없어 확인하지 않았다. FX.2 구현 뒤 macos-readiness에 M 항목으로 더해 실기기에서 본다.
- Windows의 알려진 편집기는 **대기**.

## 7. ZIP 이름 인코딩과 큰 `tar.gz`

ZIP 이름: Python `zipfile`의 이름 인코딩을 바꿔 UTF-8 표시(일반 목적 비트 11) 없이 CP949 바이트로 이름을 쓴 ZIP을 만들고(`보고서/1분기 결과.txt`, `한글이름.txt`, `ascii.txt`, `보고서/`), `zip` 9.9.0의 `by_index_raw`로 읽었다. 비교로 같은 이름을 UTF-8 표시와 함께 쓴 ZIP, macOS `ditto -c -k --sequesterRsrc --keepParent`(Finder 압축과 같은 도구)와 `/usr/bin/zip`(Info-ZIP)로 만든 ZIP도 읽었다.

| ZIP | 표시 | `name()` | `name_raw()`를 CP949로 |
|---|---|---|---|
| CP949 이름 | 없음 | `║╕░φ╝¡/1║╨▒Γ ░ß░·.txt`(CP437로 읽어 깨짐) | `보고서/1분기 결과.txt` |
| UTF-8 이름 | 있음 | `보고서/1분기 결과.txt` | 깨짐(디코더 오류 표시) |
| macOS `ditto` | **없음** | `한글폴더/문서.txt`(유효한 UTF-8이라 UTF-8로 읽음) | 깨짐 |
| Info-ZIP `zip` 3.0 | **없음** | `한글폴더/문서.txt` | 깨짐 |

- `zip` 크레이트는 표시가 없을 때 바이트가 유효한 UTF-8이면 UTF-8로, 아니면 CP437로 읽는다. `name_raw()`로 원래 바이트를 얻을 수 있다.
- macOS에서 만든 ZIP은 UTF-8 이름에 표시를 하지 않는다. 설계안의 "표시가 없으면 CP949로 먼저"를 그대로 쓰면 이 ZIP들의 한글 이름이 깨진다(CP949 디코더가 오류를 내고 CP437로 넘어감).
- `ditto`는 `__MACOSX/`와 `._*` 항목을 함께 넣는다.
- 결론: 표시가 있으면 UTF-8, 없으면 바이트가 유효한 UTF-8일 때 UTF-8, 아니면 CP949(오류 없이 풀릴 때), 그것도 안 되면 CP437. CP949 바이트가 우연히 유효한 UTF-8이 되는 경우는 오판하지만 드물다.

큰 `tar.gz` 목록(`tar` 0.4.46 + `flate2` 기본 백엔드, 제품과 같음, 항목 머리만 읽고 본문은 건너뜀). 반복 4회, 참고로 macOS `tar -tzf`(bsdtar) 1회. 부하 평균 약 310.

| 압축 파일 | 크기 | 항목 | 풀린 크기 | 첫 항목 | 전체 | `tar -tzf` |
|---|---:|---:|---:|---|---|---|
| 이 저장소 `node_modules`(macOS `tar -czf`) | 125,100,170 | 27,632(실제 13,816 + `._*` 13,816) | 445MiB | 0.1~2.9ms | 2.1~3.0초 | 1.06초 |
| 1GiB 무작위 파일 1개 + 작은 파일 1개(macOS `tar -czf`) | 1,074,070,582 | 6(실제 3 + `._*` 3) | 1,024MiB | 0.1~0.2ms | 0.27~0.80초 | 0.33초 |

- macOS `tar`(bsdtar)는 확장 속성을 AppleDouble `._이름` 일반 파일 항목으로 함께 넣고, 자신의 목록(`tar -tzf`)에서는 숨긴다(13,816줄). `tar` 크레이트는 이 항목을 그대로 낸다. ZIP의 `__MACOSX/`와 같은 처리가 필요하다.
- `tar.gz`는 목록을 얻으려면 끝까지 풀어야 한다. 항목이 많은 수백 MB 압축에서 수 초가 걸리므로 설계대로 진행 표시와 중지를 두고, 목록은 탭이 열려 있는 동안 기억한다.

## 8. 주소줄 한글 조합(WKWebView)

**대기.** 사람이 한글 입력기로 직접 쳐야 하고, 자동 키 입력은 입력기를 거치지 않는다. FX.1을 구현했으므로 실제 앱에서 본다(macos-readiness M.35).

- 참고: IX.2 팔레트 검색창(`CommandPalette.tsx`의 `nativeEvent.isComposing` 검사)에서 조합 중 `Enter`가 실행되지 않는 것을 Mac 개발 실행에서 사람이 확인했다(macos-readiness M.30). `Tab`은 확인한 기록이 없다.
- FX.1에서 볼 것: 조합 중 `Enter`가 이동하지 않고 조합 글자가 남는지, 조합 중 `Tab`이 후보를 채우지 않는지, 조합 직후 `Enter`가 한 번에 이동하는지, `↑↓`가 후보를 고르는지.

## FX.1 주소줄

구현: `features/files/AddressBar.tsx`·`addressBar.css`·`useAddressCompletion.ts`·`pathSegments.ts`·`pathCompletion.ts`·`recentFolders.ts`, `lib/addressRequest.ts`, `app/fileActions.ts`(팔레트 `경로로 이동…`), `lib/shell.ts`의 `portableQuote`. `fileTree.tsx`의 `FilePathBar`와 `.path-form` CSS를 지웠다. 두 패널은 순증 없이 바꿨다(`FilePanel.tsx` 880→879, `LocalFilePanel.tsx` 395→395).

자동 검사(macOS, 2026-12-01, `06057b5` 위 미커밋 FX.1 변경. 도중에 `dev`의 `579d5f7`(쿠버네티스 문구)로 빨리 감고 typecheck·lint·format·vitest 1,566·Playwright 665를 다시 돌려 같은 결과):

- `verify-macos.sh --package`의 앞 단계: typecheck, lint, format, vitest 143파일 1,566개, build, Playwright 665개(chromium 전체와 WebKit 전용) 통과. 이 셸에서 `~/.cargo/bin`의 rustup 프록시(`cargo`)가 없어(폴더 수정 시각 같은 날 10:37, 이 작업이 만들지 않음) 스크립트가 `cargo fmt`에서 멈췄다. 나머지 단계는 저장소 고정 도구 모음(1.99.1)을 `PATH`에 두고 따로 실행했다(아래 결과).
- 새 단위 시험: `pathSegments.test.ts`(POSIX, 드라이브, UNC, 서버의 `/C:/`, NFD, 접기), `pathCompletion.test.ts`(따옴표, `file://`, WSL 변환, `~`, 상대 경로, 나누기, 순위, NFC, `Tab` 공통 접두, 파일 판정), `recentFolders.test.ts`, `lib/shell.test.ts`(`portableQuote`), `lib/addressRequest.test.ts`.
- 새 UI 시험 `tests/ui/address-bar.spec.ts` 12개(로컬 파일 fixture의 가짜 폴더): 조각 이동, 편집 진입·`Esc`, 후보·`Tab`·`↑↓`·`Enter`, 공통 접두와 숨김, NFC 입력으로 NFD 폴더 찾기, 파일 경로 → 폴더 이동·선택·미리보기, 없는 경로 오류, `~`·상대 경로·`file://`, 최근 폴더, `Ctrl/Cmd+L`, 경로 복사·터미널용 복사, 좁은 폭 접기. 같은 시험을 WebKit 프로젝트로 임시 복사해 돌려 12개 통과(저장소에는 chromium 시험만 둔다).

실행하지 않은 것:

- Windows 실제 앱 검사: `test-native.mjs`, `test-local-native.mjs`, `test-ftp-native.mjs`, `verify-file-save.mjs`, `verify-terminal-basics.mjs`가 경로 입력칸의 값을 읽던 곳을 주소줄의 `data-path`와 `… 경로 편집` 버튼으로 바꿨다. 문법 검사(`node --check`)만 했다. Windows PC에서 `verify-windows.ps1 -Native`로 확인해야 한다.
- Windows 경로(드라이브·UNC·WSL)는 단위 시험으로만 본다.
- 실제 SSH·FTP 서버에서의 `~`(로그인 폴더)와 완성: 대역 목록만으로 확인했다.
- Mac 실제 앱(M.35): (8) 한글 조합.

## FX.2 폴더에서 넘어가기

구현: Rust `local_start.rs`(시작 폴더 검사와 셸 명령), `local.rs`의 `local_open { folder }`, `editor_location.rs`의 `folders` 표시, `local_files.rs`의 `local_files_edit` 폴더 검사. 화면 `lib/shell.ts`(`cmdQuote`·`powershellQuote`·`localShell`·`quotePath`·`cdLine`), `features/terminal/pathInsert.ts`·`launch.ts`·`transport.ts`, `features/files/fileTree.tsx`의 `FileListArea`, `AddressBar.tsx`, `app/folderActions.ts`·`tabOpening.ts`·`fileActions.ts`·`useFolderEditors.ts`·`SidebarFiles.tsx`. 순증 금지 파일은 `App.tsx` 711→711, `FilePanel.tsx` 879→879이고 `LocalFilePanel.tsx`는 395→397이다. 새 IPC 명령은 없다(`local_open`에 선택 인자 `folder`).

자동 검사(macOS, 2026-12-01, `dev`의 `32d1a52`를 병합한 FX.2 브랜치):

- Rust: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked`는 `dachsterm` 817개 통과·10개 제외(실환경 검사), `ssh-probe` 1개 통과.
  - 새 시험 `local_start::tests` 6개. 실제 PTY로 `/bin/sh`를 띄워 `$PWD`와 `pwd -P`를 읽는 것이 3개다: `plain`·`공백 있는 폴더`·`it's`에서 시작, 심볼릭 링크 폴더에서 `$PWD`는 링크 경로이고 `pwd -P`는 실제 경로, 폴더 없이 열면 홈. `PWD`를 넘기는 줄을 지우고 돌리면 링크 시험만 실패했다(`…/link`를 기대했는데 `…/target`). 나머지 3개: 없는 폴더·파일·상대 경로 거부, `wsl.exe` 인자의 `--cd` 값 바꾸기, 명령 프롬프트의 네트워크 경로 판정.
  - `editor_location::tests::only_measured_editors_open_folders`(표시는 macOS VS Code 하나), `local_files::tests::a_folder_is_not_given_to_an_editor_that_opens_files_only`.
- 단위(vitest): `npm test` 147파일 1,600개 통과. 새 시험: `lib/shell.test.ts`(PowerShell·명령 프롬프트 인용, 셸 종류, `cdLine`·`startLine`의 역슬래시), `app/folderActions.test.ts`(탭 종류별 항목, 경로 넣기의 인용·공백·Enter 없음, 닫힌 탭과 가려진 셸), `app/fileActions.test.ts`(팔레트 항목의 막힘 사유와 실행), `app/tabOpening.test.ts`, `terminal/launch.test.ts`(폴더만 받은 새 탭: SSH는 `cd` 한 번, tmux·쿠버네티스 작업 공간·FTP·Telnet은 입력 없음), `terminal/transport.test.ts`(`local_open`의 `folder`, 재접속은 홈).
- UI(Playwright, 포트 1432): 새 `tests/ui/folder-actions.spec.ts` 9개와 `palette.spec.ts` 1개. `app/SidebarFiles`를 가짜 탭에 올려 본다: 이 PC 셸(터미널·경로·편집기·채팅), 고른 편집기가 폴더를 못 열면 편집기 항목 없음, 목록의 빈 곳과 주소줄, WSL(터미널 항목만), SSH(편집기 없음, 탭이 파일 보기 위치를 기억), tmux(`여기서 터미널 열기` 없음), FTP(항목 없음), Windows 사용자 에이전트에서 PowerShell·명령 프롬프트의 `터미널용으로 복사`와 경로 넣기. 전체 실행 `npx playwright test --workers=2`는 679개 통과(chromium과 WebKit 전용). 같은 시험을 WebKit 프로젝트로 임시 복사해 돌려 9개 통과.
- 실제 셸 인용: `node scripts/probe-folder-cd.mjs --local`이 이 Mac의 `/bin/bash` 3.2.57과 `/bin/zsh` 5.9를 PTY에서 띄워 `cdLine`이 만든 줄을 프롬프트에 넣고 `$PWD`를 읽는다. 폴더 16개(`공백 있는 폴더`, `it's`, `back\slash`, `$HOME`, `a"b`, 역슬래시 4개, 끝 역슬래시 2개, `` `id` ``, `$(id)`, `*star?`, `#hash`, `-dash`, `semi;colon&`, `~tilde`, `mix '\' of both` 등)가 두 셸에서 모두 통과했다. fish는 이 Mac에 없어 건너뛰었다.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과.

병합 뒤 실행(팀장 트리, `dev` `590b4b4`, Docker): `npm run probe:folder-cd`가 `alpine:3.24`와 `debian:12`의 bash·zsh·fish(셸마다 폴더 16개)에서 종료 코드 0, 마지막 줄 `PASS every folder reached in 6 shell runs`. FX.0(5)에서 실패한 fish의 연속·끝 역슬래시(`two\\\\bs`, `end\\`)도 통과했다.

실행하지 않은 것:

- 실제 앱과 실제 OpenSSH: SSH 탭의 폴더에서 `여기서 터미널 열기` → 새 탭 첫 프롬프트에 `cd` 한 줄이 한 번 입력되고 그 폴더가 되는지, 프롬프트를 찾지 못하면(`➜  ~ ` 테마 프롬프트 계정) 안내 창에 그 줄이 보이는지, 그 탭을 재접속하면 다시 입력하지 않는지. 프롬프트 대기와 입력 시점은 DX.7의 코드 그대로다.
- Mac 실제 앱: 이 PC 셸의 `여기서 터미널 열기`(사용자 설정을 읽는 `zsh -l`, `/tmp` 아래 폴더가 `/private/tmp`로 바뀌지 않는지), 지운 폴더에서 열면 탭 없이 오류만 보이는지, `터미널에 경로 넣기`, 패키지 앱(Finder 실행 `PATH`)에서 `외부 편집기로 폴더 열기`.
- Windows: `local_start.rs`의 빌드, PowerShell·명령 프롬프트의 시작 폴더, `wsl.exe --cd`, 명령 프롬프트의 네트워크 경로 거부, 실제 셸에서의 PowerShell·명령 프롬프트 인용, Windows OpenSSH 서버의 `cd`. 설계안 §9의 Windows 네이티브 검사는 쓰지 않았다.

## FX.3 목록 가독성과 키보드 이동

구현: `features/files/nameParts.ts`(줄기·확장자, 수정 시각 글자, 툴팁), `folderHistory.ts`(이동 기록), `treeKeys.ts`(키 판정, 글자 이동), `useTreeKeys.ts`(한 행 탭 순서, 목록·패널 키, 마우스 옆 버튼, 기록), `fileTree.tsx`의 `FileTreeRow`·`FileListArea`·`useFileTree`, `fileMenuItems.ts`의 `isDeleteKey`·`fileKeys.delete`, `files.css`. 행의 더블클릭 동작은 `onDoubleClick` 대신 `enter`로 받는다(Enter와 같이 쓴다). 순증 금지 `FilePanel.tsx`는 879→879, `LocalFilePanel.tsx`는 397→392, `fileTree.tsx`는 247→287이다. 새 IPC 명령은 없다.

자동 검사(macOS, 2026-12-01, `dev`의 `c68a0d0` 위 미커밋 FX.3 변경. `origin/dev`에 새 커밋이 없어 병합은 변화 없음):

- 단위(vitest): `npm test` 153파일 1,647개 통과. 새 시험 `nameParts.test.ts`(`.tar.gz`, 앞 점 이름, NFD 이름, 공백·긴 꼬리, 툴팁), `folderHistory.test.ts`(기록, 끝에서 멈춤, 앞 기록 버리기, 50개, 떠나온 폴더의 행), `treeKeys.test.ts`(키 판정, macOS 전용 키, 앱의 칸 이동 키와 겹치지 않음, 글자 이동의 순환·좁히기·대소문자·NFD·한글 자모, 상위 행, 마우스 버튼).
- UI(Playwright, 포트 1435): 새 `tests/ui/file-keys.spec.ts` 15개. 이 PC 패널(로컬 파일 fixture): 탭 순서에 한 행, `↑↓`·`Home`·`End`로 선택과 함께 이동(열지 않음), 클릭한 행에 포커스, `→` 펼치기·안으로, `←` 상위 행·접기, `Space` 미리보기·`Enter` 고정 탭, `Enter`로 폴더 들어가기와 새 목록 첫 행 포커스, `Alt+↑` 상위(떠나온 폴더 선택), `Alt+←/→` 뒤로·앞으로, 마우스 버튼 3·4(합성 이벤트), 빈 폴더에서 목록이 포커스를 지킴, macOS `Cmd+↑`·`Cmd+[`·`Cmd+]`(사용자 에이전트가 Mac일 때만 기대), 파일 찾기 입력·주소줄 입력에서는 `Alt+←/↑`가 동작하지 않음, 글자 이동(대문자, NFD 이름에 `ㅎ`, 이름 중의 `Space`는 폴더를 펼치지 않음, 조합 중 키 무시), `Delete`와 macOS `Cmd+Backspace`의 삭제 확인. 긴 이름의 줄기만 줄임과 `.xlsx`·`.tar.gz` 유지, 앞 점 이름은 나누지 않음, 툴팁(전체 이름·크기·시각), 320px에서 숨은 수정 시각 칸이 560px에서 한 줄로 맞춰 보임. SSH 패널과 FTP 탭(폴더 메뉴 fixture)에서 같은 이동·들어가기·뒤로·글자·`Delete`.
- 함께 돌린 기존 시험: `local-files`, `address-bar`, `folder-actions`, `file-tab`, `transfer-queue`, `ui-consistency`, `file-preview`, `archive-view`와 새 시험을 합쳐 157개 통과(`--workers=2`). 새 시험을 WebKit 프로젝트로 임시 복사해 돌려 15개 통과. Playwright의 WebKit은 누른 버튼에 포커스를 주므로 "클릭한 행에 포커스" 처리를 빼도 통과했다. 이 처리는 WKWebView 실제 앱에서만 확인된다.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과. Rust는 바꾸지 않았다.

실행하지 않은 것:

- Mac 실제 앱: `Cmd+↑`·`Cmd+[`·`Cmd+]`·`Cmd+Backspace`와 `Option+←/→`(주소줄 편집·이름 바꾸기·`파일 찾기…`에서는 낱말 이동만), 행을 누른 뒤 화살표가 동작하는지(WKWebView의 버튼 포커스), 마우스 옆 버튼이 웹 이벤트로 오는지(오지 않고 마우스 도구가 `Cmd+[`·`Cmd+]`를 보내면 그 키로 동작), 한글 입력 상태에서 글자 이동(포커스가 입력 칸이 아닐 때 입력기가 자모를 그대로 보내는지), NFD 한글 이름, 긴 이름의 줄임과 넓은 사이드바의 수정 시각 칸.
- Windows 실제 앱: WebView2에서 `Alt+←`와 마우스 뒤로 버튼이 웹뷰의 뒤로 가기를 일으키지 않는지, 한국어 입력기 상태의 글자 이동, 컨테이너 쿼리가 없는 구형 WebView2의 모양. 네이티브 검사 스크립트가 행을 찾는 방식(`.file-row`·`.file-tree-row`의 `hasText`, `data-file-name`, 더블클릭)은 그대로 맞는다. 이름이 두 `span`으로 나뉘어도 글자는 이어지고, 숨은 수정 시각 글자는 `hasText`의 부분 일치를 바꾸지 않는다. 스크립트는 고치지 않았다.

## FX.6 압축 파일 탐색

구현: `src-tauri/src/archive_view.rs`와 `archive_view/`(`name.rs`, `zip_archive.rs`, `tar_archive.rs`, `local.rs`, `remote.rs`, 시험용 `test_archives.rs`), `archive_helper.py`의 `list`·`read`, `file_read.rs`의 `archive` 종류와 `read_part`, `features/editor/preview/`의 `ArchiveView.tsx`·`ArchiveEntry.tsx`·`archiveModel.ts`·`archiveListing.ts`·`archive.css`, `features/editor/FileViews.tsx`. 명령 `archive_list`, `archive_cancel`, `archive_entry_read`, `archive_entry_export`를 네 곳에 등록했다. 새 의존성은 `zip` 9.9.0(`default-features = false`, `deflate-flate2`)과 `tar` 0.4.46(직접 의존으로 올림)이고, 잠금 파일에 더해진 크레이트는 `zip`, `typed-path` 0.13.0, `constant_time_eq` 0.6.2 셋이다(1절의 13개 중 검색 크레이트 10개는 FX.4 몫).

자동 검사(macOS, 2026-12-01, `origin/dev` `590b4b4`(FX.2 포함)를 병합한 `f4dd1f3`. 그 뒤 더한 것은 이 기록의 숫자뿐이다):

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과. `npm test`(vitest) 150파일 1,619개 통과.
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked` 868개 통과(무시 10). 이 가운데 `archive_view` 50개, `file_read`의 압축 종류 1개가 새 시험이다.
- `node scripts/audit-dependencies.mjs`: `0 findings, 1 excepted, 0 exception problems`. `node scripts/generate-notices.mjs`: 557개 구성 요소, 고지 파일 2개 갱신.
- Playwright(포트 1433): 새 `tests/ui/archive-view.spec.ts` 12개를 포함해 `file-preview`, `file-tab`, `git-diff`, `local-files`, `edit-save`까지 112개 통과. `ui-consistency`는 앞선 병합 상태(`70161fa`)에서 통과했다.

Rust 시험이 보는 것(시험용 압축은 시험 안에서 바이트로 만든다. 큰 fixture는 없다):

| 항목 | 시험 |
|---|---|
| 항목 이름 검사 | 절대 경로, `..`, 콜론, 역슬래시, NUL, 깨진 UTF-8, 4,096자 초과를 거부. ZIP·tar에서 그런 항목은 `unsafe`로 목록에 남고 읽기는 "찾을 수 없습니다"로 거부 |
| ZIP 이름 | 표시 없는 CP949, 표시 없는 UTF-8(macOS 방식), 표시 있는 UTF-8, 둘 다 아닌 바이트의 CP437 |
| 선언 크기 | 실제보다 작게 선언(30만 바이트를 10·16바이트로): 선언 크기에서 끊기거나 손상으로 거부. 실제보다 크게 선언: 손상으로 거부, 내보내기는 원래 파일을 그대로 둠. 4GiB 선언: 읽지 않고 `tooLarge` |
| 링크·특수 항목 | ZIP(유닉스 모드), tar(심볼릭·하드 링크, FIFO)를 목록에만 두고 읽기 거부 |
| 항목 수 상한 | ZIP·tar 목록이 상한에서 끊기고 `truncated`, tar는 500개마다 진행 보고 |
| tar·tar.gz | 목록, 항목 읽기, GNU 긴 이름, 잘린 gzip은 손상, 중지 표시는 "중지했습니다" |
| macOS 부속 항목 | ZIP의 `__MACOSX/` 숨김(하위 폴더의 같은 이름은 보임), tar의 AppleDouble `._`는 첫 4바이트로 판정해 숨기고 사용자가 만든 `._이름`은 보이고 읽힘 |
| 그 밖 | 암호 표시 ZIP 거부, 지원하지 않는 압축 방식, 같은 이름 두 번, 압축 안의 압축은 바이너리, 2MiB 넘는 글의 `large`, 인코딩 지정, 내보내기(전부 쓰거나 아무것도 안 바꿈) |

서버 도우미(`archive_helper.py`): 이 Mac의 `python3` 3.9.6으로 실제 실행해 Rust 쪽과 견줬다(`archive_view::remote::tests`, 유닉스 전용 8개). 서버가 받는 것과 같은 명령 줄과 표준 입력을 주고, 출력은 SSH 경로와 같은 해석 함수로 읽는다.

- 같은 ZIP·tar·tar.gz·빈 ZIP에서 도우미의 목록과 이 PC 목록이 항목 단위로 같다(이름 인코딩 4종, 열 수 없는 이름 3종, 링크·FIFO, 숨김, 중복 이름, 긴 이름 포함).
- 항목 읽기 결과가 같고, 거부 문구가 같다(없는 항목, 링크·폴더, 숨긴 항목, 암호, 없는 파일, 손상).
- 선언 크기가 틀린 ZIP은 손상으로, 4GiB 선언은 읽지 않고 `tooLarge`로 끝난다.
- 내보내기: 20만 바이트 항목이 바이트 단위로 같고, 중간에 끊기면 기존 파일을 바꾸지 않는다.
- 표식 줄 앞의 로그인 출력은 건너뛰고, 표식이 없으면 Python 안내를 낸다.
- 표준 입력을 닫으면(채널 종료에 해당) 아무것도 출력하지 않고 기다리던 도우미가 10초 안에 종료 코드 3으로 끝난다(쓰는 쪽이 없는 FIFO를 여는 중이던 도우미).

병합 뒤 실행(팀장 트리, `0e23a63`, Docker의 OpenSSH 검사 서버): `node scripts/run-engine-probe.mjs --archive-only`가 종료 코드 0. 검사 코드는 `src-tauri/examples/archive_checks/mod.rs`이고 `npm run probe:engine` 전체에도 들어 있다(전체는 이 커밋에서 돌리지 않았다).

- `PASS server ZIP list and entry read (CP949 and unflagged UTF-8 names, nested archive kept closed)`
- `PASS server tar.gz list in pieces, AppleDouble hidden, link not followed, entry read and 3MB export byte for byte`
- `PASS server archive with an escaping name is listed as unopenable and never read`
- `PASS stopped server listing leaves no helper process`

실행하지 않은 것(대기):

- 서버 조건: `python3`이 없는 서버의 안내 문구(해석 함수 시험만 했다), fish·csh 로그인 셸 서버, 파이썬 3.6~3.8 서버(도우미의 새 부분은 3.6 문법만 쓰지만 3.9.6과 fixture의 3.11에서만 돈다).
- 실제 앱: Mac·Windows 앱에서 압축 파일을 눌러 목록·항목·내보내기 저장 대화상자를 보는 것, 수백 MB `tar.gz`의 진행 표시와 중지(FX.0(7)의 2~3초 규모), WKWebView에서 `경로 복사`.
- Windows: 빌드(`zip`·`typed-path`·`constant_time_eq`), `cargo test`의 `archive_view` 시험(도우미 시험은 유닉스 전용이라 빠진다), WSL 대상의 압축 파일(`\\wsl$` 경로로 읽는다), 내보낼 때 대상 파일이 다른 프로그램에 열려 있는 경우.
- 패키지 크기: `.app`·DMG·NSIS를 빌드하지 않았다(1절의 실행 파일 측정값만 있다).

## FX.4 찾기 탭과 이름 찾기

구현: Rust `file_search.rs`와 `file_search/`(`local.rs`, `remote.rs`, `parse.rs`), `stops.rs`(FX.6의 중지 레지스트리를 옮김), `archive_view.rs`(`Scans`가 `Stops`를 씀), `lib.rs`의 앱 종료 정리. 화면 `features/search/`(`SearchTab.tsx`, `useFileSearch.ts`, `searchState.ts`, `search.css`), `app/useSearchTab.tsx`·`useToolTabs.tsx`·`folderActions.ts`·`fileActions.ts`·`SidebarFiles.tsx`·`useHandoffRouter.ts`·`useFileTabs.tsx`(`open`의 `beside`), `lib/handoff.ts`(`fileSearch`), `lib/addressRequest.ts`(`requestAddressGo`), `features/files/AddressBar.tsx`(`requests`). 명령 `file_search_start`, `file_search_cancel`을 네 곳에 등록했다. 새 의존성은 `ignore` 0.4.35이고 잠금 파일에 더해진 크레이트는 `ignore`, `globset` 0.4.22, `bstr` 1.14.0, `crossbeam-deque` 0.8.8, `crossbeam-epoch` 0.9.21 다섯이다(1절의 13개 중 나머지 `grep-*`·`encoding_rs_io`·`memmap2`는 FX.5 몫). 순증 금지 파일은 `App.tsx` 711→709이고 `FilePanel.tsx`·`LocalFilePanel.tsx`는 고치지 않았다.

자동 검사(macOS, 2026-12-01, `origin/dev` `706b06c`(FX.3, IX.5 포함)를 병합한 FX.4 브랜치. 병합에서 Rust와 잠금 파일은 바뀌지 않았다):

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과. `npm test`(vitest) 158파일 1,679개 통과(병합 전 151파일 1,633개). 새 시험: `features/search/searchState.test.ts`(순위·깊이 정렬, 끝난 뒤의 이벤트, 중지, 내용 결과 모으기, 상대 경로와 NFD 표시, 폴더 나누기, `.gitignore` 안내, 개수·상한·건너뜀 문구), `app/useHandoffRouter.test.ts`(`fileSearch` 전달, FTP·`content`·닫힌 탭 거부), `app/folderActions.test.ts`(SSH·이 PC·WSL·tmux에만 `이 폴더에서 찾기…`), `app/fileActions.test.ts`(팔레트 항목의 막힘 사유와 실행), `lib/addressRequest.test.ts`(`go` 요청).
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked`: `dachsterm` 902개 통과(무시 10), `ssh-probe` 1개 통과. 이 가운데 `file_search` 32개와 `stops` 3개가 새 시험이다(`archive_view`의 레지스트리 시험 1개는 `stops`로 옮겼다).
- `node scripts/audit-dependencies.mjs`: `0 findings, 1 excepted, 0 exception problems`. `node scripts/generate-notices.mjs`: 562개 구성 요소, 고지 파일 2개 갱신.
- Playwright(포트 1436): 새 `tests/ui/file-search.spec.ts` 8개와 `folder-actions`(새 시험 1개), `palette`(찾기 항목의 막힘 사유), `tools`, `local-files`, `address-bar`, `file-keys`, `file-tab`, `port-tools`, `service-tool`, `archive-view` 함께 154개 통과.

Rust 시험이 보는 것:

| 항목 | 시험 |
|---|---|
| 이름 일치와 순위 | 낱말 모두 포함, 대소문자 무시와 구분, 파일 이름에 있는 낱말 수로 순위, NFD 이름을 NFC 낱말로(반대도), 빈 낱말·너무 많은 낱말 거부 |
| 이 PC 걷기 | 실제 임시 폴더: 파일 이름 우선, NFD 이름은 경로를 바꾸지 않고 찾음, `.gitignore`(Git 저장소 안)·숨김 폴더·숨김 파일 제외와 옵션으로 포함, 상한 20에서 멈추고 `limited`, 중지된 검색은 이벤트 없음, 없는 폴더·파일 거부, 권한 없는 폴더는 `skipped`(root로 돌면 건너뜀) |
| 묶어 보내기 | 256개씩, 상한 다음 이름 거부, `done`의 필드 |
| 원격 출력 파서 | 표식 앞 로그인 출력, 조각 경계에서 잘린 표식과 이름, 이름 속 줄바꿈, 끝에서 잘린 이름 버림, 줄 안의 표식은 표식 아님, 표식 없음·64KiB 넘는 잡음은 셸 없음, 종료 코드 96·97, 끝없는 이름 거부, stderr의 표식 뒤 줄 수, EUC-KR·깨진 UTF-8 이름, 폴더와 이름 잇기 |
| 명령 줄 | `portable_quote`(빈 값, `'`, 연속·끝 역슬래시, `$()`·백틱·한글), 낱말 속 `*?[\`, 스크립트 한 줄·폴더와 낱말 인용·숨김 제외·`-path` |
| 이 Mac에서 실제 실행 | 가짜 `wsl.exe`(인자 셋을 버리고 `sh -c <스크립트>`)로 `wsl()` 전체를 이 Mac의 `/bin/sh`와 BSD `find`로 돌림: 순위, `'`·`[a]*?`·역슬래시·한글·공백 폴더, 숨김 포함, `a*b`·`q?`·`[x]` 낱말은 자기 자신만, 없는 폴더는 96. 서버 exec 명령을 `/bin/sh`·`/bin/bash`·`/bin/zsh`가 로그인 셸로 읽어도 같은 이름이 나옴(fish는 이 Mac에 없어 건너뜀). `-print0`을 모르는 가짜 `find`는 97. 래퍼는 출력 없는 `sleep 30`을 표준 입력이 닫히면 5초 안에 끝내고, 명령이 먼저 끝나면 표준 입력이 열려 있어도 그 종료 코드로 끝남 |

BSD `find`와 서버의 차이: 이 Mac의 `/usr/bin/find`도 `-ipath`·`-path`·`-print0`·`-prune`·`-name '.*' ! -name .`을 같은 뜻으로 받아 위 시험이 그대로 통과했다. GNU·BusyBox에서 같은 옵션이 되는지는 3.1절의 FX.0 결과에 기댄다.

실환경 검사(Docker의 OpenSSH 검사 서버, Debian GNU findutils): `node scripts/run-engine-probe.mjs --search-only`. 병합 뒤 팀장 트리(`dev` `dc446cd`)에서 돌려 종료 코드 0으로 아래 줄이 모두 나왔다:

- `PASS server name search: every word, file name first, Korean and glob characters, hidden files by option`
- `PASS server name search stops at 5,000 names and leaves no find process`
- `PASS stopped server name search leaves no silent find process (600000 files)`
- `PASS fixture removed (keys, credentials and remote files destroyed)`

검사 코드는 `src-tauri/examples/search_checks/mod.rs`이고 `npm run probe:engine` 전체에도 들어 있다. 세 번째 검사는 서버에 빈 파일 60만 개를 Python으로 만들고, 일치가 없는 `find`가 실행 중인 것을 `pgrep`으로 본 뒤 멈추고, 그 낱말이 든 프로세스가 10초 안에 모두 사라지는지 본다. `find`가 멈추기 전에 스스로 끝나면 "find ended before it was stopped"로 실패한다(나무를 키워야 한다는 뜻이다).

실행하지 않은 것(대기):

- 실환경: BusyBox 서버, fish·csh 로그인 셸 서버, EUC-KR 세션 서버.
- 실제 앱: Mac 앱에서 폴더 메뉴 → 찾기 탭 → 결과 열기·`폴더에서 보기`·`터미널에 경로 넣기`, 한글 조합 중 `Enter`와 조합이 끝난 뒤의 검색 시작(WKWebView의 `compositionend`), 큰 폴더(예: `node_modules`가 있는 저장소)에서 숨김·무시 포함 검색의 진행 표시와 중지.
- Windows: 빌드(`ignore` 계열 크레이트, `remote.rs`의 `creation_flags`), `local.rs`의 Windows 경로(`\` 구분, 드라이브 루트), WSL 배포판 안 실행(`wsl.exe`, FX.0(4)의 속도 비교 포함).

Windows 전체 실행(2026-12-03, `verify/windows-native`, [기록](windows-2026-12-02.md)): Windows 빌드와 `cargo test`(`file_search` 포함)는 통과했고, `node scripts/run-engine-probe.mjs --search-only`도 FX.4·FX.5 검사가 모두 PASS다. 그러나 `npm run probe:engine` 전체(와 `test:native`의 `engine_probe`)에서는 처음 두 이름 찾기 PASS 뒤 세 번째 검사가 빈 파일 60만 개를 만드는 동안 약 16초 만에 SSH 연결이 닫혀 `연결이 준비되지 않았습니다.`로 실패한다. 다섯 번 모두 같은 자리였다. 새 연결 하나로 도는 `--search-only`와 달리 전체 실행은 앞의 큐·작업 공간 서비스(터널·모니터링)·압축 보기 검사를 거친 연결을 쓴다. 원인은 제품이 아니라 검사였다: 그동안 아무도 읽지 않은 `first` 터미널의 화면 ACK가 30초 없어 앱이 그 연결을 끝냈다(접속 30초 뒤 실패). `fix/phase1-probe-windows`에서 검사를 고친 뒤 `npm run probe:engine` 전체가 종료 코드 0으로 통과했다([기록](windows-2026-12-02.md#결함-b-후속-2026-12-03)).

## FX.5 파일 내용 찾기

구현: Rust `file_search/content.rs`·`content_local.rs`·`content_remote.rs`, `parse.rs`의 `Lines`, `local.rs`의 `walk`·`Collect`, `remote.rs`의 `run_ssh`·`run_wsl`·`Output`(FX.4의 걷기와 채널을 나눠 함께 씀), `file_search.rs`의 `Tool`·`FileMatches`·`Options.regex`·`done.lines`. 화면 `features/search/SearchTab.tsx`·`SearchResults.tsx`(새)·`searchState.ts`·`search.css`, `features/editor/lineRequests.ts`(새)·`TextDocument.tsx`·`MonacoEditors.tsx`(`revealLine`)·`FilePane.tsx`, `app/useSearchTab.tsx`·`useFileTabs.tsx`(`open`의 `line`)·`fileActions.ts`(`searchEntries`)·`actionCatalog.ts`·`useHandoffRouter.ts`. 새 IPC 명령은 없다. 새 의존성은 `grep-searcher` 0.1.18과 `grep-regex` 0.1.15이고 잠금 파일에 더해진 크레이트는 `grep-searcher`, `grep-regex`, `grep-matcher` 0.1.10, `encoding_rs_io` 0.1.8, `memmap2` 0.9.12 다섯이다(1절의 나머지). 순증 금지 파일(`App.tsx`, `FilePanel.tsx`)은 고치지 않았다.

자동 검사(macOS, 2026-12-01, `origin/dev` `2e68da4`(IX.8 포함)를 병합한 FX.5 브랜치. 병합에서 Rust와 잠금 파일은 바뀌지 않았다):

- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` 통과. `npm test`(vitest) 162파일 1,704개 통과(병합 전 159파일 1,684개). 새 시험: `searchState.test.ts`(파일 묶음의 순서와 다시 온 파일, `tool`, 줄 예산 `shownFiles`, 내용 방식의 `.gitignore` 안내와 개수·상한·건너뜀·BusyBox 문구), `lineRequests.test.ts`, `fileActions.test.ts`(`파일 내용 찾기…`), `useHandoffRouter.test.ts`(`content`를 받음).
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings` 통과. `cargo test --workspace --locked`: `dachsterm` 929개 통과(무시 10), `ssh-probe` 1개 통과. 이 가운데 27개가 새 시험이다(`content` 7, `content_local` 9, `content_remote` 7, `parse` 4). FX.4 시험 32개는 걷기·채널을 나눈 뒤에도 그대로 통과했다.
- `node scripts/audit-dependencies.mjs`: `0 findings, 1 excepted, 0 exception problems`. `node scripts/generate-notices.mjs`: 567개 구성 요소, 고지 파일 2개 갱신(이 Mac에서 CRLF로 써서 LF로 되돌렸다).
- Playwright(포트 1437): `file-search.spec.ts` 13개(새 5개: 내용 방식의 파일별 묶음·줄 수·안내, 줄로 열기(미리보기·고정, 이미 열린 탭, Markdown 원문 전환, Monaco가 그 줄을 그림), 방식·정규식을 바꾸면 다시 찾기와 틀린 정규식 문구, 상한과 중지, 넘겨받은 `content`), 새 `file-search.webkit.spec.ts` 1개, `palette.spec.ts`(`파일 내용 찾기…`의 막힘 사유)와 `folder-actions`, `file-tab`, `file-preview`, `edit-save`, `git-diff`, `tools`, `server-scope`, `palette.webkit`를 함께 돌려 148개 통과(`--workers=2`). `file-search.spec.ts`를 WebKit 프로젝트로 임시 복사해 돌려 13개 통과.
- WebKit에서 FX.4의 옵션 체크박스가 폭 0이라 `check()`가 끝나지 않았다(FX.4 시험 `an option chosen after a search…`도 WebKit에서 시간 초과). 라벨에 `checkbox` 클래스를 주기 전에는 새 WebKit 시험이 `Expected: > 0, Received: 0`으로 실패했다.

Rust 시험이 보는 것:

| 항목 | 시험 |
|---|---|
| 낱말 | 빈 낱말·줄바꿈·너무 긴 낱말 거부, 앞뒤 공백 유지, 글자 그대로(`a.b(`)와 정규식(`fn \w+\(`), 틀린 정규식 문구, 대소문자(그리스 문자 포함) |
| 줄 | 줄바꿈·CR 빼기, 한글 240자에서 글자 경계로 자름, 깨진 바이트는 대체 문자, 5MiB 한 줄도 240자 |
| 보고 | 줄 상한이 파일 안에서 걸리면 남은 줄만 넣고 멈춤, 파일 500개 상한, 줄 256개 묶음, `done`의 필드, `tool` 이벤트 |
| 이 PC | 실제 임시 폴더: 줄 번호와 CRLF, 정규식·글자 그대로, `.gitignore`(Git 저장소 안)·숨김 파일·폴더와 포함 옵션, NUL이 있는 파일과 20만 바이트 뒤 NUL이 있는 파일은 결과 없음, UTF-16 LE·BE BOM 파일은 찾고 CP949 파일은 못 찾음, 16MiB+1 파일은 건너뛰고 16MiB 파일은 찾음, 파일 520개 중 500개·줄 5,050개 중 5,000개에서 `limited`, 긴 줄 자르기, 중지된 검색은 이벤트 없음, 없는 폴더 거부 |
| 원격 출력 파서 | 표식 앞 출력, 도구 줄, `rg --null`·GNU `-Z`의 `이름\0줄:내용`이 조각 경계에서 잘린 것, 이름 속 줄바꿈·`:`, `./` 없는 GNU 이름, BusyBox `이름:줄:내용`을 첫 `:숫자:`에서 나눔과 기록이 아닌 줄(`Binary file … matches`) 버림, 30만 바이트 한 줄은 앞부분만 두고 다음 줄을 읽음, 종료 코드 95·96·98과 2(읽지 못한 파일)는 성공, 알 수 없는 도구 이름, 끝없는 이름 |
| 명령 줄 | 스크립트가 한 줄, 폴더·낱말 인용(`'`, `\`, `-`로 시작), 세 도구의 옵션(숨김 제외·포함, `-F`/`-E`, `-i`) |
| 이 Mac에서 실제 실행 | 가짜 `wsl.exe`(PATH를 정해 `sh -c <스크립트>`)로 `wsl()` 전체를 돌림. `rg` 15.1.0(`/opt/homebrew/bin`)이 있으면 `rg` 방식: 숨김·`.gitignore`·이진 파일 제외, 포함 옵션, `it's a\b`·`-dash`·`a.b(1)`, 정규식, 틀린 정규식. `rg` 없는 PATH(`/usr/bin:/bin`)에서는 BSD `grep`의 `-Z`가 NUL을 쓰지 않아 BusyBox 방식이 골라지고 BSD `find`·`xargs`·`grep`으로 같은 줄을 찾음(이진 파일의 `Binary file … matches` 줄은 버려짐), 없는 폴더는 96. 줄 5,100개 파일 둘에서 5,000줄로 멈춤. `xargs -0`이 없으면 98(macOS에서만 판정). 로그인 셸 `/bin/sh`·`/bin/bash`·`/bin/zsh`가 `C:\\new\\\\tab 'q' \$HOME` 정규식(파일의 `C:\new\\tab 'q' $HOME`에 맞음) 명령을 읽어도 같은 줄이 나옴(fish는 이 Mac에 없어 건너뜀). 패턴 점검은 통과하고 본 실행에서 아무것도 쓰지 않는 가짜 `rg`(`sleep 30`)를 중지하면 5초 안에 끝남 |

`ended_by_stdin`을 바꾼 이유: 래퍼가 명령 뒤에 붙이던 `</dev/null`이 BusyBox 방식의 파이프라인에서는 `xargs`에 붙어 `xargs`가 파일 목록을 받지 못했다(이 Mac의 BSD 도구로 재현, 결과 0개). 지금은 POSIX 셸이 백그라운드 파이프라인의 첫 명령에 주는 `/dev/null`에 기댄다. FX.4의 래퍼 시험(출력 없는 `sleep 30`이 표준 입력이 닫히면 5초 안에 끝남, 먼저 끝난 명령의 종료 코드)은 그대로 통과했다.

실환경 검사(Docker의 OpenSSH 검사 서버): `node scripts/run-engine-probe.mjs --search-only`. 병합 뒤 팀장 트리(`dev` `0316d2f`)에서 돌려 종료 코드 0으로 FX.4의 세 줄과 아래 내용 검사 세 줄이 `(Grep)`으로 모두 나왔다(검사 서버에 `rg` 없음). 공용 래퍼에서 `</dev/null`을 뺀 뒤의 FX.4 이름 검사도 이 실행에서 통과했다. 검사 코드는 `src-tauri/examples/search_checks/content.rs`이고 FX.4 검사 뒤 같은 폴더에서 돈다. 기대하는 줄(서버에 `rg`가 없으면 `(Grep)`, 있으면 `(Rg)`):

- `PASS server name search: …`(FX.4의 세 줄)
- `PASS server content search (Grep): literal, regex and case, quotes and backslashes, hidden files by option, binary file left out`
- `PASS server content search stops at 5,000 lines and leaves no grep process`
- `PASS stopped server content search leaves no silent grep process (600000 files)`
- `PASS fixture removed (keys, credentials and remote files destroyed)`

세 번째 내용 검사는 FX.4가 만든 빈 파일 60만 개에서 일치가 없는 `grep -rnIZ`(또는 `rg`)가 도는 것을 `pgrep`으로 본 뒤 멈추고, 그 낱말이 든 프로세스가 10초 안에 모두 사라지는지 본다. 도구가 멈추기 전에 끝나면 "grep ended before it was stopped"로, 보이지 않으면 "grep was never seen running"으로 실패한다(나무를 키워야 한다는 뜻이다). 이 검사는 실행하지 않았다(Docker를 띄우지 않음).

실행하지 않은 것(대기):

- 실환경: `rg`가 있는 서버(이 Mac의 `rg` 15.1.0으로만 봄. FX.0의 Debian에는 `rg` 13.0.0이 있었다), BusyBox 서버(이 Mac의 BSD 도구로만 봄. BusyBox `grep -E`가 틀린 정규식에 2로 끝나는지, `tr '\000'`, `xargs -n`), fish·csh 로그인 셸 서버(이 Mac에 fish 없음), EUC-KR 세션 서버.
- 실제 앱: Mac 앱에서 내용 찾기 → 줄 누르기 → 편집기가 그 줄로 가는지, 한글 조합 중 `Enter`(FX.4와 같은 입력 처리), 큰 폴더에서 숨김·무시 포함 내용 찾기의 진행 표시와 중지(FX.0(2)의 약 10초 규모), WKWebView에서 옵션 체크박스가 보이는지.
- Windows: 빌드(`grep-*`·`encoding_rs_io`·`memmap2`), `content_local`의 Windows 경로, WSL 배포판 안 실행(`rg`·GNU `grep`).

## FX.7 문서와 회귀

문서(2026-12-01, `origin/dev` `f2e0941`에서 갈라진 브랜치): FX.1~FX.6을 [사용 안내서](../user-guide.md)에 반영했다. 화면 문구는 `src/`와 Rust의 사용자 문구 상수에서 옮겼다.

- 고친 절: `화면 구성과 단축키`(명령 팔레트·주소줄 키 행, 파일 동작 안내), `파일 탐색과 전송`의 `탐색기`(주소줄, 긴 이름·툴팁·수정 시각 칸, `파일 찾기…`는 불러온 목록만 거름, FTP 탭), `터미널 경로 따라가기`(마지막 문장), `압축과 해제`(안 보기로 가는 안내), `파일 탭과 편집`의 `열기와 표시`, `외부 편집`(폴더 열기 안내).
- 새 절: `주소줄`, `목록 키보드`, `폴더에서 터미널·편집기로`, `찾기`(`서버와 WSL에서 찾기` 포함), `압축 파일 안 보기`.
- 안내서의 내부 링크 91개가 모두 실제 제목의 앵커와 맞는지 스크립트로 확인했다.
- 명령 팔레트 자체와 활동 보기, 서버 범위 묶음(IX.8)의 설명은 안내서에 없다. 팔레트는 단축키 행과 FX 항목 이름만 적었다(IX.10 몫).

남은 것(팀장·사람):

- 회귀(팀장 트리, macOS, 2026-12-01): `bash scripts/verify-macos.sh`가 FX.1~FX.6을 모두 병합한 `0316d2f`에서 통과(vitest 1,704, Playwright 754, cargo test 929, 감사 3종). `npm run probe:engine` 전체가 `f2e0941`에서 종료 코드 0, `PASS` 74줄(기존 압축·풀기 왕복, 압축 보기 4건, 서버 이름·내용 찾기 6건 포함). `npm run probe:folder-cd`는 `590b4b4`에서 통과. `--package`(`.app` 빌드)는 돌리지 않았다.
- Mac 실기기: 각 절의 "실행하지 않은 것"에 적은 실제 앱 항목과 아래 대기 표의 M.35·M.39.
- Windows: 각 절의 Windows 항목과 `verify-windows.ps1 -Native`.

## 대기 항목과 이유

| 항목 | 이유 | 할 곳 |
|---|---|---|
| (1) Windows 빌드 | Windows 전용. FX.4~FX.6의 새 크레이트가 모두 들어갔다 | Windows PC의 `verify-windows.ps1` |
| (1) `.app`·DMG 크기 | 패키지를 빌드하지 않음 | `npm run tauri -- build --bundles app,dmg`(FX.7 회귀) |
| (3) systemd 호스트 | 컨테이너에 systemd 없음. russh로 닫기는 FX.4의 `--search-only`에서 확인(FX.4 절) | systemd 서버 |
| (4) WSL 공유 경로와 배포판 안 실행 | Windows 전용 | Windows PC |
| (5) 정상 부하에서 앱의 10초 안 첫 프롬프트(fish, Debian) | 측정 중 Docker VM 과부하. 실제 앱이 필요하다 | Mac 실제 앱(macos-readiness M.39) |
| (5) Windows OpenSSH 서버, PowerShell·명령 프롬프트·`wsl --cd` 시작 폴더 | Windows 전용 | Windows PC |
| (6) Cursor·Windsurf·Zed·Sublime Text·BBEdit·CotEditor, Windows 편집기, 패키지 앱 안의 폴더 열기 | 미설치, Windows 전용 | 설치된 환경, Mac 패키지 앱(macos-readiness M.39) |
| (8) 주소줄 한글 조합 중 `Enter`·`Tab` | 사람 입력 필요. FX.1 구현됨 | Mac 실제 앱(macos-readiness M.35) |
