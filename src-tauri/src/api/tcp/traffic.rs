use super::{Spec, codec, layout};
use crate::api::checks;
use serde::Serialize;
use serde_json::Value;
use std::time::Instant;
use std::{
    collections::VecDeque,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    seq: u64,
    time_ms: u64,
    size: usize,
    outgoing: bool,
    text: Option<String>,
    hex: String,
    fields: Option<Value>,
    reply_to: Option<u64>,
    masked: bool,
    checks: Vec<checks::Verdict>,
}
impl Entry {
    fn size(&self) -> usize {
        self.hex.len()
            + self.text.as_ref().map_or(0, String::len)
            + self.fields.as_ref().map_or(0, |v| v.to_string().len())
            + self
                .checks
                .iter()
                .map(checks::Verdict::bytes)
                .sum::<usize>()
            + 64
    }
}
struct Pending {
    peer: u64,
    bytes: usize,
    seq: u64,
    key: Option<String>,
    time: Instant,
    checks: Vec<checks::Rule>,
    private: bool,
}
#[derive(Default)]
pub(super) struct Log {
    state: &'static str,
    error: Option<String>,
    port: u16,
    seq: u64,
    bytes: usize,
    items: VecDeque<Entry>,
    pending: VecDeque<Pending>,
    pending_bytes: usize,
    unknown_private: bool,
    listener: bool,
    extracting: std::collections::BTreeSet<u64>,
}
#[derive(Serialize)]
pub struct Page {
    state: &'static str,
    error: Option<String>,
    port: u16,
    items: Vec<Entry>,
}
pub(super) fn private(fields: Option<&Value>, text: Option<&str>) -> bool {
    fields.is_some_and(crate::api::request::contains_secret)
        || text.is_some_and(|s| {
            crate::api::request::sensitive_name(s)
                || serde_json::from_str(s).is_ok_and(|v| crate::api::request::contains_secret(&v))
        })
}
pub(super) fn preview(fields: Option<&Value>, text: Option<&str>, bytes: &[u8]) -> String {
    let mut out = fields
        .map(Value::to_string)
        .or_else(|| text.filter(|s| !s.contains('\0')).map(str::to_owned))
        .unwrap_or_else(|| codec::show_hex(&bytes[..bytes.len().min(4096)]));
    if out.len() > 8192 {
        let mut at = 8192;
        while !out.is_char_boundary(at) {
            at -= 1;
        }
        out.truncate(at);
    }
    out
}
impl Log {
    pub fn ready(&mut self, port: u16) {
        self.state = "connected";
        self.port = port;
    }
    pub fn listening(&mut self, port: u16) {
        self.listener = true;
        self.ready(port);
    }
    pub fn ended(&mut self, error: Option<String>) {
        self.state = "closed";
        self.error = error;
        self.extracting.clear();
    }
    pub fn push(
        &mut self,
        spec: &Spec,
        outgoing: bool,
        bytes: &[u8],
        masked: bool,
        rules: Vec<checks::Rule>,
    ) -> Option<Value> {
        self.push_for(0, spec, outgoing, bytes, masked, rules)
    }
    pub fn push_for(
        &mut self,
        peer: u64,
        spec: &Spec,
        outgoing: bool,
        bytes: &[u8],
        mut masked: bool,
        rules: Vec<checks::Rule>,
    ) -> Option<Value> {
        self.seq += 1;
        let layout = if outgoing {
            &spec.send_layout
        } else {
            &spec.receive_layout
        };
        let fields = layout
            .as_ref()
            .and_then(|layout| layout::decode(layout, bytes, spec.config.encoding).ok());
        let key = fields
            .as_ref()
            .and_then(|f| f[&spec.config.correlation].as_str())
            .map(str::to_owned);
        let text = spec.config.encoding.decode(bytes).ok();
        masked |= private(fields.as_ref(), text.as_deref());
        let mut checks = vec![];
        let reply_to = if outgoing != self.listener {
            let size = key.as_ref().map_or(0, String::len)
                + rules
                    .iter()
                    .map(|r| {
                        r.label.len()
                            + r.target.len()
                            + r.selector.len()
                            + r.op.len()
                            + r.expected.len()
                            + 128
                    })
                    .sum::<usize>()
                + 64;
            while self.pending.len() >= 10000 || self.pending_bytes + size > 16 * 1024 * 1024 {
                let Some(old) = self.pending.pop_front() else {
                    break;
                };
                self.pending_bytes -= old.bytes;
                self.unknown_private |= old.private;
            }
            self.pending_bytes += size;
            self.pending.push_back(Pending {
                peer,
                bytes: size,
                seq: self.seq,
                key,
                time: Instant::now(),
                checks: rules,
                private: masked,
            });
            None
        } else {
            self.pending
                .iter()
                .position(|p| {
                    p.peer == peer
                        && (spec.config.correlation.is_empty() || key.is_some() && p.key == key)
                })
                .and_then(|idx| self.pending.remove(idx))
                .map(|p| {
                    self.pending_bytes -= p.bytes;
                    masked |= p.private;
                    checks = checks::tcp_observed(
                        &p.checks,
                        text.as_deref(),
                        fields.as_ref(),
                        bytes,
                        p.time.elapsed().as_secs_f64() * 1000.,
                        Some(masked),
                    );
                    p.seq
                })
        };
        masked |= outgoing == self.listener && reply_to.is_none() && self.unknown_private;
        let mut entry = Entry {
            seq: self.seq,
            size: bytes.len(),
            time_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            outgoing,
            text: None,
            hex: String::new(),
            fields: None,
            reply_to,
            masked,
            checks,
        };
        if !masked {
            entry.text = text;
            entry.hex = codec::show_hex(bytes);
            entry.fields = fields.clone();
        }
        self.bytes += entry.size();
        self.items.push_back(entry);
        self.trim();
        fields
    }
    fn trim(&mut self) {
        while self.items.len() > 10_000 || self.bytes > 16 * 1024 * 1024 {
            if let Some(e) = self.items.pop_front() {
                self.bytes -= e.size()
            } else {
                break;
            }
        }
    }
    pub fn begin_extract(&mut self) -> u64 {
        self.extracting.insert(self.seq);
        self.seq
    }
    pub fn completed(&mut self, seq: u64, checks: Vec<checks::Verdict>) {
        self.extracting.remove(&seq);
        if let Some(entry) = self.items.iter_mut().rev().find(|e| e.seq == seq) {
            self.bytes += checks.iter().map(checks::Verdict::bytes).sum::<usize>();
            entry.checks.extend(checks);
            self.trim();
        }
    }
    pub fn last_paired(&self) -> bool {
        self.items.back().is_some_and(|e| e.reply_to.is_some())
    }
    pub fn page(&self, after: u64) -> Page {
        let mut bytes = 0;
        let items = self
            .items
            .iter()
            .filter(|e| e.seq > after)
            .take_while(|e| self.extracting.first().is_none_or(|first| e.seq < *first))
            .take(128)
            .take_while(|e| {
                let show = bytes < 256 * 1024;
                bytes += e.size();
                show
            })
            .cloned()
            .collect();
        Page {
            state: if self.state.is_empty() {
                "connecting"
            } else {
                self.state
            },
            error: self.error.clone(),
            port: self.port,
            items,
        }
    }
}
