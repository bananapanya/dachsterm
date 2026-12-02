//! An agent on this PC with everything it starts (AC.3). Killing the agent alone is not enough: an
//! npm `codex.cmd` is a `cmd.exe` in front of `node` and Codex, and both agents start shells and
//! tools of their own. Closing the chat, or the app, ends the whole tree.
//!
//! Windows: the agent goes into a job that kills what is left in it when its last handle closes,
//! which also happens when the app ends in any way. A process the agent starts in the moment before
//! it is put in the job is not in it; `cmd.exe` takes far longer than that to start anything.
//! macOS: the agent leads a process group of its own, which a stop signals as a whole. An app that
//! quits without stopping its chats closes their input, and the agents end on that.
use tokio::process::{Child, Command};

pub struct Tree {
    #[cfg(windows)]
    job: Option<windows::Job>,
    #[cfg(unix)]
    group: Option<u32>,
}

/// Sets up the command so its tree can be found again: on macOS a process group of its own.
pub fn prepare(command: &mut Command) {
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    let _ = command;
}

impl Tree {
    /// The tree of a just started agent. Without a job or a group, only the agent itself is ended.
    pub fn of(child: &Child) -> Self {
        Self {
            #[cfg(windows)]
            job: child.raw_handle().and_then(windows::Job::holding),
            #[cfg(unix)]
            group: child.id(),
        }
    }

    /// Ends every process of the tree that is still running.
    pub fn end(&self) {
        #[cfg(windows)]
        if let Some(job) = &self.job {
            job.end();
        }
        #[cfg(unix)]
        if let Some(group) = self.group {
            // `-<group>` is the whole group. The group is gone already if the agent ended with
            // everything it started, and then there is nothing to signal.
            let _ = std::process::Command::new("/bin/kill")
                .args(["-KILL", "--", &format!("-{group}")])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
    }
}

#[cfg(windows)]
mod windows {
    use std::os::windows::io::RawHandle;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject,
    };

    /// A job that kills its processes when its last handle closes.
    pub struct Job(HANDLE);

    // The handle is only passed to the kernel, which allows it from any thread.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        /// A new job holding `process`, or none if the process cannot be put in one.
        pub fn holding(process: RawHandle) -> Option<Self> {
            // SAFETY: plain kernel calls on a new job and on the live process handle `Child` owns;
            // the job handle is closed exactly once, when `Job` drops.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return None;
                }
                let job = Self(job);
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let set = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if set == 0 || AssignProcessToJobObject(job.0, process as HANDLE) == 0 {
                    return None;
                }
                Some(job)
            }
        }
        pub fn end(&self) {
            // SAFETY: the job handle is open until `drop`.
            unsafe { TerminateJobObject(self.0, 1) };
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: opened in `holding` and closed only here. Closing the last handle kills
            // whatever is still in the job.
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// A shell that starts a long sleep of its own and reports the sleep's process ID.
    fn parent_of_a_sleep() -> Command {
        #[cfg(windows)]
        {
            let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let mut command = Command::new(format!(
                r"{system}\System32\WindowsPowerShell\v1.0\powershell.exe"
            ));
            command.args([
                "-NoProfile",
                "-Command",
                r#"$p = Start-Process -PassThru -WindowStyle Hidden "$env:SystemRoot\System32\PING.EXE" -ArgumentList '-n','60','127.0.0.1'; $p.Id; Start-Sleep 60"#,
            ]);
            command
        }
        #[cfg(unix)]
        {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", "/bin/sleep 60 & echo $!; wait"]);
            command
        }
    }

    fn alive(pid: u32) -> bool {
        #[cfg(windows)]
        {
            let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let out = std::process::Command::new(format!(r"{system}\System32\tasklist.exe"))
                .args(["/FI", &format!("PID eq {pid}"), "/NH"])
                .output()
                .unwrap();
            String::from_utf8_lossy(&out.stdout).contains(&pid.to_string())
        }
        #[cfg(unix)]
        {
            std::process::Command::new("/bin/kill")
                .args(["-0", &pid.to_string()])
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
        }
    }

    #[tokio::test]
    async fn ending_the_tree_ends_what_the_agent_started() {
        use tokio::io::{AsyncBufReadExt, BufReader};
        let mut command = parent_of_a_sleep();
        command
            .stdout(std::process::Stdio::piped())
            .kill_on_drop(true);
        prepare(&mut command);
        let mut child = command.spawn().unwrap();
        let tree = Tree::of(&child);
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let started = tokio::time::timeout(Duration::from_secs(30), lines.next_line()).await;
        let grandchild: u32 = started.unwrap().unwrap().unwrap().trim().parse().unwrap();
        assert!(alive(grandchild));
        tree.end();
        let _ = child.wait().await;
        let mut gone = false;
        for _ in 0..50 {
            if !alive(grandchild) {
                gone = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(gone, "the agent's own child outlived the tree");
    }
}
