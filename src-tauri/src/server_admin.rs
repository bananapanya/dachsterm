//! Read-only Linux server inspection over an existing SSH transport.
use crate::{
    AppState,
    remote_exec::{self, Limits, Output, quote},
    storage::Result,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Query {
    Services,
    Journal { unit: String },
    Disk { path: String },
    Containers,
    ContainerLog { id: String },
}

#[derive(Serialize)]
pub struct Entry {
    key: String,
    name: String,
    detail: String,
    failed: bool,
    kib: Option<u64>,
}

#[derive(Default, Serialize)]
pub struct Report {
    rows: Vec<Entry>,
    log: Option<String>,
    warning: Option<String>,
    total: Option<u64>,
}

impl Query {
    fn command(&self) -> Result<String> {
        Ok(match self {
            Self::Services => "LC_ALL=C SYSTEMD_COLORS=0 systemctl list-units --all --type=service --no-legend --no-pager --full --plain".into(),
            Self::Journal { unit } => {
                if unit.len() > 255 || !unit.ends_with(".service")
                    || !unit.bytes().all(|b| b.is_ascii_alphanumeric() || b":_.@\\-".contains(&b)) {
                    return Err("올바른 서비스 이름이 아닙니다.".into());
                }
                format!("journalctl --no-pager -n 150 -o short-iso --unit={}", quote(unit))
            }
            Self::Disk { path } => {
                if !path.starts_with('/') || path.contains('\0') || path.len() > 4096 {
                    return Err("절대 폴더 경로를 입력하세요.".into());
                }
                // Relative output keeps filenames (including newlines) unambiguous. du's last row is the total.
                format!("cd {} && LC_ALL=C du -k -x -d 1 -0 .", quote(path))
            }
            Self::Containers => "docker ps -a --no-trunc --format '{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Image}}'".into(),
            Self::ContainerLog { id } => {
                if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err("올바른 컨테이너 ID가 아닙니다.".into());
                }
                format!("docker logs --tail 150 --timestamps {} 2>&1", quote(id))
            }
        })
    }

    fn report(&self, out: Output) -> Result<Report> {
        let success = out.exit == Some(0);
        let mut report = Report::default();
        if let Self::Disk { path } = self {
            for record in out.stdout.split(|&b| b == 0).filter(|s| !s.is_empty()) {
                let (kib, relative) = std::str::from_utf8(record)
                    .ok()
                    .and_then(|s| s.split_once('\t'))
                    .and_then(|(n, p)| Some((n.parse::<u64>().ok()?, p)))
                    .ok_or("폴더 크기 또는 파일 이름을 읽을 수 없습니다.")?;
                if relative == "." {
                    report.total = Some(kib);
                } else if let Some(name) = relative.strip_prefix("./") {
                    report.rows.push(Entry {
                        key: format!("{}/{}", path.trim_end_matches('/'), name),
                        name: name.into(),
                        detail: String::new(),
                        kib: Some(kib),
                        failed: false,
                    });
                }
            }
            if report.total.is_none() {
                return Err(
                    "폴더를 읽을 수 없습니다. 경로, 접근 권한, 서버 du의 -d·-0 지원을 확인하세요."
                        .into(),
                );
            }
            if !success {
                report.warning = Some(
                    "일부 경로를 읽지 못했습니다. 용량은 읽을 수 있는 항목의 합계입니다.".into(),
                );
            }
            report.rows.sort_by_key(|row| std::cmp::Reverse(row.kib));
            return Ok(report);
        }
        if !success {
            return Err(match self {
                Self::Services => "서비스를 조회할 수 없습니다. 서버의 systemd 실행 상태와 접근 권한을 확인하세요.",
                Self::Journal { .. } => "서비스 로그를 읽을 수 없습니다. journalctl과 저널 접근 권한을 확인하세요.",
                _ => "컨테이너를 조회할 수 없습니다. Docker 실행 상태와 접근 권한을 확인하세요.",
            }.into());
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        match self {
            Self::Journal { .. } | Self::ContainerLog { .. } => {
                report.log = Some(stdout.into_owned());
                if !out.stderr.is_empty() {
                    report.warning = Some("로그 조회 중 서버 경고가 있습니다. 현재 계정이 볼 수 있는 로그만 표시합니다.".into());
                }
            }
            Self::Services => {
                for line in stdout.lines().filter(|s| !s.trim().is_empty()) {
                    let mut fields = line.split_whitespace();
                    let (Some(name), Some(_load), Some(active), Some(sub)) =
                        (fields.next(), fields.next(), fields.next(), fields.next())
                    else {
                        return Err("서비스 목록 형식을 읽을 수 없습니다.".into());
                    };
                    report.rows.push(Entry {
                        key: name.into(),
                        name: name.into(),
                        detail: format!("{active} · {sub}"),
                        failed: active == "failed",
                        kib: None,
                    });
                }
                report.rows.sort_by_key(|row| !row.failed);
            }
            Self::Containers => {
                for line in stdout.lines() {
                    let parts: Vec<_> = line.splitn(4, '\t').collect();
                    let [id, name, status, image] = parts.as_slice() else {
                        return Err("컨테이너 목록 형식을 읽을 수 없습니다.".into());
                    };
                    report.rows.push(Entry {
                        key: (*id).into(),
                        name: (*name).into(),
                        detail: format!("{status} · {image}"),
                        failed: false,
                        kib: None,
                    });
                }
            }
            Self::Disk { .. } => unreachable!(),
        }
        Ok(report)
    }
}

#[tauri::command]
pub async fn server_inspect(
    state: tauri::State<'_, AppState>,
    id: String,
    query: Query,
) -> Result<Report> {
    let command = query.command()?;
    let handle = state.connections.handle(&id)?;
    let timeout = if matches!(query, Query::Disk { .. }) {
        60
    } else {
        12
    };
    let out = remote_exec::run(
        &handle,
        &command,
        Limits {
            timeout: Duration::from_secs(timeout),
            max_output: 2 * 1024 * 1024,
        },
    )
    .await?;
    query.report(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn output(stdout: &[u8], exit: u32) -> Output {
        Output {
            stdout: stdout.to_vec(),
            stderr: vec![],
            exit: Some(exit),
        }
    }
    #[test]
    fn disk_handles_unusual_names_and_partial_results() {
        let q = Query::Disk {
            path: "/a'b".into(),
        };
        assert!(q.command().unwrap().contains(r#"'/a'\''b'"#));
        let report = q.report(output(b"4\t./a\nb\0", 0));
        assert!(report.is_err());
        let report = q
            .report(output(b"4\t./a\nb\0\x31\x32\t./big\0\x32\x30\t.\0", 1))
            .unwrap();
        assert_eq!(report.total, Some(20));
        assert_eq!(report.rows[1].key, "/a'b/a\nb");
        assert!(report.warning.is_some());
    }
    #[test]
    fn failed_units_first_and_detail_arguments_checked() {
        let report = Query::Services
            .report(output(
                b"ok.service loaded active running OK\nbad.service loaded failed failed Bad\n",
                0,
            ))
            .unwrap();
        assert_eq!(report.rows[0].key, "bad.service");
        assert!(
            Query::Journal {
                unit: "*.service".into()
            }
            .command()
            .is_err()
        );
        assert!(Query::ContainerLog { id: "all".into() }.command().is_err());
        assert!(Query::Containers.report(output(b"", 1)).is_err());
    }
}
