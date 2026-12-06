use super::*;

impl<'a> Spec<'a> {
    // Bundle local schema references, with an independent recursion and expansion bound.
    // A recursive model can still supply its finite prefix to the body editor.
    pub(super) fn schema(
        &mut self,
        value: &'a Value,
        loc: &str,
        stack: &mut Vec<&'a str>,
        depth: usize,
    ) -> Result<Value> {
        self.budget = self.budget.checked_sub(1).ok_or(LIMIT)?;
        if depth > 40 {
            self.report.warn("reference", loc);
            return Ok(json!({}));
        }
        if let Some(key) = value["$ref"].as_str() {
            if stack.contains(&key) {
                self.report.warn("reference", loc);
                return Ok(json!({}));
            }
            let resolved = self.resolve(value, loc);
            if resolved.is_null() {
                return Ok(json!({}));
            }
            stack.push(key);
            let result = self.schema(resolved, loc, stack, depth + 1);
            stack.pop();
            return result;
        }
        match value {
            Value::Object(m) => {
                let mut result = json!({});
                for (k, v) in m {
                    self.budget = self.budget.checked_sub(k.len()).ok_or(LIMIT)?;
                    if k == "properties" {
                        for (name, prop) in pairs(v) {
                            let mut prop = self.schema(prop, loc, stack, depth + 1)?;
                            if (public::private(name)
                                || prop["format"] == "password"
                                || prop["writeOnly"] == true)
                                && let Some(obj) = prop.as_object_mut()
                            {
                                for key in ["examples", "example", "default", "enum", "const"] {
                                    if obj.remove(key).is_some() {
                                        self.report.warn("secret", loc);
                                    }
                                }
                            }
                            result[k][name] = prop;
                        }
                    } else {
                        let mut v = self.schema(v, loc, stack, depth + 1)?;
                        if matches!(
                            k.as_str(),
                            "example" | "examples" | "default" | "const" | "enum"
                        ) {
                            public::json(&mut v, self.report, loc);
                        }
                        result[k] = v;
                    }
                }
                Ok(result)
            }
            Value::Array(a) => Ok(Value::Array(
                a.iter()
                    .map(|n| self.schema(n, loc, stack, depth + 1))
                    .collect::<Result<Vec<_>>>()?,
            )),
            _ => {
                self.budget = self
                    .budget
                    .checked_sub(value.as_str().map_or(1, str::len))
                    .ok_or(LIMIT)?;
                Ok(value.clone())
            }
        }
    }
}

pub(super) fn sample(schema: &Value) -> Value {
    if let Some(v) = schema
        .get("example")
        .or_else(|| rows(&schema["examples"]).next())
        .or_else(|| schema.get("const"))
        .or_else(|| schema.get("default"))
        .or_else(|| rows(&schema["enum"]).next())
    {
        return v.clone();
    }
    if let Some(v) = rows(&schema["oneOf"]).chain(rows(&schema["anyOf"])).next() {
        return sample(v);
    }
    if schema["allOf"].is_array() {
        let mut merged = json!({});
        for v in rows(&schema["allOf"]) {
            for (k, v) in pairs(&sample(v)) {
                merged[k] = v.clone();
            }
        }
        if merged.as_object().is_some_and(|m| !m.is_empty()) {
            return merged;
        }
    }
    let kind = schema["type"].as_str().or_else(|| {
        rows(&schema["type"])
            .filter_map(Value::as_str)
            .find(|s| *s != "null")
    });
    if kind == Some("object") || schema["properties"].is_object() {
        Value::Object(
            pairs(&schema["properties"])
                .map(|(k, p)| (k.clone(), sample(p)))
                .collect(),
        )
    } else {
        match kind {
            Some("array") => json!([sample(&schema["items"])]),
            Some("integer" | "number") => json!(0),
            Some("boolean") => json!(false),
            Some("null") => Value::Null,
            _ => json!(""),
        }
    }
}
