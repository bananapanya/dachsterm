//! Convert the same public operation documents used by collection import to a Mock draft.
use super::*;

#[derive(Serialize)]
pub struct Preview {
    name: String,
    requests: Vec<Value>,
    issues: Vec<Issue>,
}

fn base_url(rows_value: &Value) -> Option<&str> {
    rows(rows_value).find(|v| v["name"] == "baseUrl")?["value"].as_str()
}

fn append(nodes: Vec<Node>, base: &str, requests: &mut Vec<Value>) -> Result<()> {
    for node in nodes {
        if let Some(children) = node.children {
            append(children, base, requests)?;
        } else {
            if requests.len() >= 512 || rows(&node.meta["examples"]).count() > 128 {
                return Err(LIMIT.into());
            }
            let mut doc = node.meta;
            let url = string(&doc, "url");
            let url = if let Some(path) = url.strip_prefix("{{baseUrl}}") {
                format!("{}{path}", base_url(&doc["variables"]).unwrap_or(base))
            } else {
                url.to_owned()
            };
            doc["url"] = url.into();
            let soap = !doc["soap"].is_null();
            doc.as_object_mut().ok_or(INVALID)?.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "name" | "method" | "url" | "soap" | "examples"
                ) || soap && key == "body"
            });
            requests.push(doc);
        }
    }
    Ok(())
}

fn preview(text: &str, source: Option<&str>) -> Result<Preview> {
    if text.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    let text = text.trim_start_matches('\u{feff}').trim_start();
    let mut report = Report::default();
    let mut plan = if text.starts_with('<') {
        wsdl::convert(text, source, &mut report)?
    } else {
        openapi::convert(&parse(text)?, source, &mut report)?
    };
    if let Some(mask) = public::Sanitize::new(&mut report)? {
        mask.document(&mut plan.meta);
        mask.nodes(&mut plan.items);
        for env in &mut plan.environments {
            mask.document(env);
        }
    }
    let base = plan
        .environments
        .first()
        .and_then(|e| base_url(&e["variables"]))
        .unwrap_or("");
    let mut requests = vec![];
    append(plan.items, base, &mut requests)?;
    if requests.is_empty() {
        return Err(INVALID.into());
    }
    Ok(Preview {
        name: string(&plan.meta, "name").to_owned(),
        requests,
        issues: report.issues,
    })
}

#[tauri::command]
pub async fn api_exchange_mock_preview(
    app: AppHandle,
    text: String,
    source_url: Option<String>,
) -> Result<Preview> {
    let text = Zeroizing::new(text);
    crate::blocking::blocking(app, move |_| preview(&text, source_url.as_deref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_preserves_paths_status_media_examples_and_empty_responses() {
        let spec = json!({"openapi":"3.1.0","info":{"title":"Orders"},"servers":[{"url":"https://orders.test/v1/"}],
        "components":{"examples":{"note":{"value":"created"}}},
        "paths":{"/orders/{id}":{"parameters":[{"in":"path","name":"id","required":true}],
            "post":{"tags":["Orders"],"responses":{"201":{"content":{"application/json":{"examples":{"note":{"$ref":"#/components/examples/note"}}}}},
                "204":{"description":"Empty"}}},
            "get":{"servers":[{"url":"/reports"}],"responses":{"200":{"content":{"text/csv":{"example":"id,total\\n4,20"}}}}}
        }}});
        let preview = preview(&spec.to_string(), None).unwrap();
        assert_eq!(preview.name, "Orders");
        assert_eq!(preview.requests.len(), 2);
        let post = preview
            .requests
            .iter()
            .find(|r| r["method"] == "POST")
            .unwrap();
        assert_eq!(post["url"], "https://orders.test/v1/orders/:id");
        assert_eq!(
            post["examples"][0],
            json!({"status":201,"name":"note","body":"\"created\"","contentType":"application/json"})
        );
        assert_eq!(post["examples"][1]["body"], "");
        assert_eq!(post["examples"][1]["status"], 204);
        let get = preview
            .requests
            .iter()
            .find(|r| r["method"] == "GET")
            .unwrap();
        assert_eq!(get["url"], "/reports/orders/:id");
        assert_eq!(get["examples"][0]["contentType"], "text/csv");
        assert_eq!(get["examples"][0]["body"], "id,total\\n4,20");
    }
}
