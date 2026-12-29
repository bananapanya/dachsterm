//! The CLI's answers to what the app asked it: what it offers, its settings, usage and context.
use super::{MAX_DETAIL, MAX_SUMMARY, cut};
use crate::chat::event::{Account, ChatEvent, Choice, ContextPart, Limit};
use crate::ui_text::MessageKey as Msg;
use serde_json::Value;

pub(super) fn limits(
    windows: &Value,
    percent_of: impl Fn(&Value) -> Option<f64>,
    resets: &str,
) -> Vec<Limit> {
    ["five_hour", "seven_day"]
        .into_iter()
        .filter_map(|name| {
            let window = &windows[name];
            Some(Limit {
                name: name.into(),
                percent: percent_of(window)?,
                resets_at: match &window[resets] {
                    Value::String(at) => at.clone(),
                    Value::Number(at) => at.to_string(),
                    _ => String::new(),
                },
            })
        })
        .collect()
}

fn choices(list: &Value, value: &str, label: &str, detail: &str, hint: &str) -> Vec<Choice> {
    let field = |item: &Value, key: &str| item[key].as_str().unwrap_or_default().to_string();
    list.as_array()
        .into_iter()
        .flatten()
        .filter(|item| item[value].is_string())
        .map(|item| Choice {
            value: field(item, value),
            label: field(item, label),
            detail: cut(&field(item, detail), MAX_SUMMARY),
            hint: field(item, hint),
            levels: item["supportedEffortLevels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|l| l.as_str().map(String::from))
                .collect(),
        })
        .collect()
}

/// The CLI's answer to one of the app's control requests, found by the request ID's prefix.
pub(super) fn answer(response: &Value) -> Vec<ChatEvent> {
    let id = response["request_id"].as_str().unwrap_or_default();
    let body = &response["response"];
    let failed = response["subtype"] == "error";
    match (id.split('-').next().unwrap_or_default(), failed) {
        ("init", false) => vec![ChatEvent::Capabilities {
            models: choices(
                &body["models"],
                "value",
                "displayName",
                "description",
                "resolvedModel",
            ),
            commands: choices(
                &body["commands"],
                "name",
                "name",
                "description",
                "argumentHint",
            ),
            agents: choices(&body["agents"], "name", "name", "description", ""),
            permission_mode: body["current_permission_mode"]
                .as_str()
                .unwrap_or_default()
                .into(),
            output_style: body["output_style"].as_str().unwrap_or_default().into(),
            styles: body["available_output_styles"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|style| style.as_str().map(String::from))
                .collect(),
            account: Account {
                plan: body["account"]["subscriptionType"]
                    .as_str()
                    .unwrap_or_default()
                    .into(),
                email: body["account"]["email"].as_str().unwrap_or_default().into(),
            },
        }],
        ("settings", false) => body["effective"]["effortLevel"]
            .as_str()
            .map(|level| ChatEvent::Effort {
                level: level.into(),
            })
            .into_iter()
            .collect(),
        ("mode", false) => vec![ChatEvent::Mode {
            mode: body["mode"].as_str().unwrap_or_default().into(),
        }],
        ("usage", false) => vec![ChatEvent::Usage {
            cost: body["session"]["total_cost_usd"]
                .as_f64()
                .unwrap_or_default(),
            added: body["session"]["total_lines_added"]
                .as_u64()
                .unwrap_or_default(),
            removed: body["session"]["total_lines_removed"]
                .as_u64()
                .unwrap_or_default(),
            limits: limits(
                &body["rate_limits"],
                |w| w["utilization"].as_f64(),
                "resets_at",
            ),
        }],
        ("effort" | "mode" | "style", true) => vec![ChatEvent::Problem {
            text: Msg::NATIVE_CLAUDE_COULD_NOT_UPDATE_SETTINGS.format(&[(
                "value1",
                &(cut(response["error"].as_str().unwrap_or_default(), MAX_DETAIL)),
            )]),
        }],
        ("context", false) => {
            let parts = body["categories"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| c["kind"] == "used" || c["kind"] == "free")
                .filter_map(|c| {
                    Some(ContextPart {
                        name: c["name"].as_str()?.to_string(),
                        tokens: c["tokens"].as_u64()?,
                        free: c["kind"] == "free",
                    })
                })
                .collect();
            let percentage = body["percentage"].as_f64().unwrap_or_default();
            vec![ChatEvent::Context {
                model: body["model"].as_str().unwrap_or_default().to_string(),
                percentage: percentage.round().clamp(0.0, 100.0) as u32,
                used: body["totalTokens"].as_u64().unwrap_or_default(),
                max: body["maxTokens"].as_u64().unwrap_or_default(),
                parts,
            }]
        }
        ("model", true) => vec![ChatEvent::Problem {
            text: Msg::NATIVE_CLAUDE_COULD_NOT_UPDATE_MODEL.format(&[(
                "value1",
                &(cut(response["error"].as_str().unwrap_or_default(), MAX_DETAIL)),
            )]),
        }],
        _ => vec![],
    }
}
