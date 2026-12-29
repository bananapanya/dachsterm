//! The agent CLIs a chat can run (design §2.2). Everything that differs between them is decided
//! here, so the commands in `chat.rs` stay the same for both.
use super::{approval::Decision, claude, codex, event::ChatEvent};
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use serde::Deserialize;
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Program {
    Claude,
    Codex,
}

impl Program {
    pub fn of(name: &str) -> Result<Self> {
        match name {
            claude::PROGRAM => Ok(Self::Claude),
            codex::PROGRAM => Ok(Self::Codex),
            _ => Err(Msg::NATIVE_PROGRAM_UNKNOWN_AGENT_PROGRAM.into()),
        }
    }
    /// The command name, as the user installed it.
    pub fn name(self) -> &'static str {
        match self {
            Self::Claude => claude::PROGRAM,
            Self::Codex => codex::PROGRAM,
        }
    }
    /// Arguments after the program's path. Codex continues a thread by request, not argument.
    pub fn arguments(self, start: &StartSettings) -> Vec<String> {
        match self {
            Self::Claude => claude::arguments(start.resumed(), start.rewound()),
            Self::Codex => codex::arguments(),
        }
    }
    pub fn reader(self) -> Reader {
        match self {
            Self::Claude => Reader::Claude(Box::default()),
            Self::Codex => Reader::Codex(Box::default()),
        }
    }
    /// The agent's reader and its first lines, or why the start settings cannot be used. `server`:
    /// the agent runs on an SSH server.
    pub fn prepare(self, start: &StartSettings, server: bool) -> Result<(Reader, Vec<String>)> {
        let mut reader = match server {
            true => self.server_reader(),
            false => self.reader(),
        };
        let opening = reader.opening(start)?;
        Ok((reader, opening))
    }
    /// The reader of an agent on an SSH server, where Codex may lack its sandbox (AC.3).
    pub fn server_reader(self) -> Reader {
        let mut reader = self.reader();
        if let Reader::Codex(codex) = &mut reader {
            codex.on_server();
        }
        reader
    }
}

/// What a new chat starts with (AC.6): the user's defaults for the program, or what the start
/// screen chose. Empty leaves the agent's own setting.
#[derive(Deserialize, Default, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartSettings {
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    /// How the agent writes its answers, one of the styles it offers. Codex has none.
    #[serde(default)]
    pub style: String,
    /// The agent's session or thread to continue, empty for a new conversation (AC.9).
    #[serde(default)]
    pub resume: String,
    /// The place in that session to continue from, as a `Mark` named it: what the agent said
    /// after it is forgotten (AC.13). Empty continues from the end.
    #[serde(default)]
    pub at: String,
}

impl StartSettings {
    pub fn resumed(&self) -> Option<&str> {
        (!self.resume.is_empty()).then_some(self.resume.as_str())
    }
    pub fn rewound(&self) -> Option<&str> {
        (!self.at.is_empty()).then_some(self.at.as_str())
    }
}

/// What a request from the chat comes to: a line for the agent, an event the chat shows at once
/// because the agent takes the setting only with the next turn, or nothing to do.
pub enum Change {
    Line(String),
    Event(Box<ChatEvent>),
    Nothing,
}

/// The agent's output reader, which also builds what is sent to the agent: Codex requests name the
/// thread and turn its output named.
pub enum Reader {
    Claude(Box<claude::Reader>),
    Codex(Box<codex::Reader>),
}

impl Reader {
    pub fn read(&mut self, line: &str) -> Vec<ChatEvent> {
        match self {
            Self::Claude(reader) => reader.read(line),
            Self::Codex(reader) => reader.read(line),
        }
    }

    /// The lines that start the conversation once the agent runs, with `start` applied before the
    /// first message. A value the agent does not take is refused before anything runs.
    pub fn opening(&mut self, start: &StartSettings) -> Result<Vec<String>> {
        // Both agents name their sessions by UUID; anything else never came from them. So does
        // the Claude CLI name a place in one, and Codex has no going back to one.
        let named = |id: Option<&str>| id.is_none_or(|id| uuid::Uuid::parse_str(id).is_ok());
        let rewinds = matches!(self, Self::Claude(_)) && start.resumed().is_some();
        if !named(start.resumed()) || !named(start.rewound()) || (!rewinds && !start.at.is_empty())
        {
            return Err(Msg::NATIVE_PROGRAM_UNKNOWN_SESSION_TO_CONTINUE.into());
        }
        match self {
            Self::Claude(_) => claude::opening(start),
            Self::Codex(_) if !start.style.is_empty() => {
                Err(Msg::NATIVE_PROGRAM_CANNOT_USE_THIS_AGENT.into())
            }
            Self::Codex(reader) => {
                if !start.mode.is_empty() {
                    reader.set_mode(&start.mode)?;
                }
                if !start.model.is_empty() {
                    reader.set_model(&start.model)?;
                }
                if !start.effort.is_empty() {
                    reader.set_effort(&start.effort)?;
                }
                if let Some(thread) = start.resumed() {
                    reader.resume(thread);
                }
                Ok(reader.opening())
            }
        }
    }

    pub fn user_message(&mut self, text: &str) -> Result<String> {
        match self {
            Self::Claude(reader) => Ok(reader.user_message(text)),
            Self::Codex(reader) => reader.user_message(text),
        }
    }

    pub fn interrupt(&mut self) -> Change {
        match self {
            Self::Claude(_) => Change::Line(claude::interrupt_message()),
            Self::Codex(reader) => reader
                .interrupt_message()
                .map_or(Change::Nothing, Change::Line),
        }
    }

    /// Asks how full the context is. Codex reports it after every request on its own.
    pub fn context(&mut self) -> Change {
        match self {
            Self::Claude(_) => Change::Line(claude::context_message()),
            Self::Codex(_) => Change::Nothing,
        }
    }

    pub fn usage(&mut self) -> Change {
        match self {
            Self::Claude(_) => Change::Line(claude::usage_message()),
            Self::Codex(reader) => Change::Line(reader.usage_message()),
        }
    }

    pub fn model(&mut self, model: &str) -> Result<Change> {
        match self {
            Self::Claude(_) => match claude::model_problem(model) {
                Some(problem) => Err(problem.into()),
                None => Ok(Change::Line(claude::model_message(model))),
            },
            Self::Codex(reader) => {
                reader.set_model(model)?;
                Ok(Change::Nothing)
            }
        }
    }

    pub fn effort(&mut self, level: &str) -> Result<Change> {
        match self {
            Self::Claude(_) => claude::effort_message(level)
                .map(Change::Line)
                .ok_or_else(|| Msg::NATIVE_PROGRAM_UNKNOWN_EFFORT_LEVEL.into()),
            Self::Codex(reader) => Ok(Change::Event(Box::new(reader.set_effort(level)?))),
        }
    }

    pub fn mode(&mut self, mode: &str) -> Result<Change> {
        match self {
            Self::Claude(_) => claude::mode_message(mode)
                .map(Change::Line)
                .ok_or_else(|| Msg::NATIVE_PROGRAM_UNKNOWN_PERMISSION_MODE.into()),
            Self::Codex(reader) => Ok(Change::Event(Box::new(reader.set_mode(mode)?))),
        }
    }

    pub fn output_style(&mut self, style: &str) -> Result<Change> {
        match self {
            Self::Claude(_) => claude::style_message(style)
                .map(Change::Line)
                .ok_or_else(|| Msg::NATIVE_PROGRAM_UNKNOWN_OUTPUT_STYLE.into()),
            Self::Codex(_) => Err(Msg::NATIVE_PROGRAM_CANNOT_USE_THIS_AGENT.into()),
        }
    }

    pub fn ultracode(&mut self, on: bool) -> Result<Change> {
        match self {
            Self::Claude(_) => Ok(Change::Line(claude::ultracode_message(on))),
            Self::Codex(_) => Err(Msg::NATIVE_PROGRAM_CANNOT_USE_THIS_AGENT.into()),
        }
    }

    /// The answer to an approval, given the input the request was kept with.
    pub fn answer(&self, request: &str, input: &Value, decision: Decision) -> String {
        match self {
            Self::Claude(_) => super::approval::answer_message(request, input, decision),
            Self::Codex(_) => codex::answer_message(input, decision),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(mode: &str, model: &str, effort: &str) -> StartSettings {
        StartSettings {
            mode: mode.into(),
            model: model.into(),
            effort: effort.into(),
            ..StartSettings::default()
        }
    }
    const SESSION: &str = "0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a";
    fn json(line: &str) -> Value {
        serde_json::from_str(line).unwrap()
    }

    #[test]
    fn claude_start_settings_go_between_initialize_and_reading_the_settings() {
        let lines = Program::Claude
            .reader()
            .opening(&start("plan", "sonnet", "high"))
            .unwrap();
        let asked: Vec<Value> = lines
            .iter()
            .map(|l| json(l)["request"]["subtype"].clone())
            .collect();
        assert_eq!(
            asked,
            [
                "initialize",
                "set_model",
                "apply_flag_settings",
                "set_permission_mode",
                "get_settings"
            ]
        );
        assert_eq!(json(&lines[3])["request"]["mode"], "plan");
        for plain in [StartSettings::default(), start("default", "", "")] {
            assert_eq!(Program::Claude.reader().opening(&plain).unwrap().len(), 2);
        }
        for bad in [
            start("yolo", "", ""),
            start("", "a b", ""),
            start("", "", "ultra"),
        ] {
            assert!(Program::Claude.reader().opening(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_claude_starts_with_an_output_style() {
        let styled = |style: &str| StartSettings {
            style: style.into(),
            ..StartSettings::default()
        };
        let lines = Program::Claude
            .reader()
            .opening(&styled("Concise"))
            .unwrap();
        let asked = &json(&lines[1])["request"];
        assert_eq!(asked["subtype"], "apply_flag_settings");
        assert_eq!(asked["settings"]["outputStyle"], "Concise");
        assert!(Program::Claude.reader().opening(&styled("a\nb")).is_err());
        assert!(Program::Codex.reader().opening(&styled("Concise")).is_err());
        assert!(Program::Codex.reader().output_style("Concise").is_err());
    }

    #[test]
    fn codex_start_settings_reach_the_thread_and_the_first_turn() {
        let mut reader = Program::Codex.reader();
        let lines = reader.opening(&start("readOnly", "gpt-y", "low")).unwrap();
        let thread = json(&lines[2]);
        assert_eq!(thread["method"], "thread/start");
        assert_eq!(thread["params"]["sandbox"], "read-only");
        let events = reader.read(
            r#"{"id":2,"result":{"thread":{"id":"th1"},"model":"gpt-x","reasoningEffort":"high"}}"#,
        );
        assert_eq!(
            events,
            [
                ChatEvent::Started {
                    session: "th1".into(),
                    model: "gpt-y".into(),
                    cwd: String::new(),
                },
                ChatEvent::Mode {
                    mode: "readOnly".into()
                },
                ChatEvent::Effort {
                    level: "low".into()
                },
            ]
        );
        let turn = json(&reader.user_message("hi").unwrap());
        assert_eq!(turn["params"]["model"], "gpt-y");
        assert_eq!(turn["params"]["effort"], "low");
        assert_eq!(turn["params"]["sandboxPolicy"]["type"], "readOnly");
        assert!(
            Program::Codex
                .reader()
                .opening(&start("acceptEdits", "", ""))
                .is_err(),
            "codex has no edit-only mode"
        );
        let bypass = Program::Codex
            .reader()
            .opening(&start("bypassPermissions", "", ""))
            .unwrap();
        assert_eq!(json(&bypass[2])["params"]["approvalPolicy"], "never");
    }

    #[test]
    fn a_chat_continues_a_session_the_agent_named() {
        let resumed = StartSettings {
            resume: SESSION.into(),
            ..StartSettings::default()
        };
        let arguments = Program::Claude.arguments(&resumed);
        assert!(arguments.ends_with(&["--resume".to_string(), SESSION.to_string()]));
        assert!(arguments.contains(&"--replay-user-messages".to_string()));
        assert!(
            !Program::Claude
                .arguments(&StartSettings::default())
                .contains(&"--resume".to_string())
        );
        let lines = Program::Codex.reader().opening(&resumed).unwrap();
        let thread = json(&lines[2]);
        assert_eq!(thread["method"], "thread/resume");
        assert_eq!(thread["params"]["threadId"], SESSION);
        let bad = StartSettings {
            resume: "--help".into(),
            ..StartSettings::default()
        };
        for program in [Program::Claude, Program::Codex] {
            assert!(program.reader().opening(&bad).is_err());
        }
    }

    #[test]
    fn a_chat_goes_back_to_a_place_in_a_session_only_claude_named() {
        let place = "c165846d-c50b-4b8d-8dcd-7086c019bf8f";
        let rewound = |resume: &str, at: &str| StartSettings {
            resume: resume.into(),
            at: at.into(),
            ..StartSettings::default()
        };
        let back = rewound(SESSION, place);
        assert!(Program::Claude.reader().opening(&back).is_ok());
        let arguments = Program::Claude.arguments(&back);
        assert!(arguments.ends_with(&[
            "--resume".to_string(),
            SESSION.to_string(),
            "--resume-session-at".to_string(),
            place.to_string()
        ]));
        // A place without its session, one that is no ID, and Codex, which cannot go back.
        for bad in [rewound("", place), rewound(SESSION, "--help")] {
            assert!(Program::Claude.reader().opening(&bad).is_err(), "{bad:?}");
        }
        assert!(Program::Codex.reader().opening(&back).is_err());
        assert!(
            !Program::Claude
                .arguments(&rewound("", place))
                .contains(&"--resume-session-at".to_string())
        );
    }

    #[test]
    fn messages_read_back_are_shown_and_echoes_of_sent_ones_are_not() {
        let echo = |text: &str| {
            serde_json::json!({"type":"user","message":{"role":"user","content":text},"session_id":"s"})
                .to_string()
        };
        let mut claude = Program::Claude.reader();
        assert_eq!(
            claude.read(&echo("from before")),
            [ChatEvent::UserText {
                text: "from before".into()
            }]
        );
        claude.user_message("now").unwrap();
        assert!(claude.read(&echo("now")).is_empty());

        // Read again from the start, Codex's answers name requests this reader never made.
        let mut codex = Program::Codex.reader();
        let started = codex.read(r#"{"id":3,"result":{"thread":{"id":"th1"},"model":"gpt-x"}}"#);
        assert!(matches!(&started[0], ChatEvent::Started { session, .. } if session == "th1"));
        let item = |text: &str| {
            serde_json::json!({"method":"item/started","params":{"threadId":"th1","item":{
                "type":"userMessage","id":"u1","content":[{"type":"text","text":text}]}}})
            .to_string()
        };
        assert_eq!(
            codex.read(&item("from before")),
            [ChatEvent::UserText {
                text: "from before".into()
            }]
        );
        codex.read(r#"{"id":9,"result":{}}"#);
        let turn = json(&codex.user_message("now").unwrap());
        assert_eq!(turn["id"], 10, "after the IDs read back");
        assert!(codex.read(&item("now")).is_empty());
    }
}
