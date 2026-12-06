use super::*;

fn disk() -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().canonicalize().unwrap();
    (temp, dir)
}

// Adapted from the official OpenAPI Petstore operation and model examples.
// https://spec.openapis.org/oas/v3.1.0.html#paths-object-example
#[test]
fn imports_yaml_petstore_refs_parameters_schema_examples_and_auth() {
    let doc = parse(
        r#"
openapi: 3.1.0
info: {title: Pets, version: 1.0.0}
servers:
  - url: 'https://{stage}.example.test/v1'
    description: Development
    variables: {stage: {default: dev}}
security: [{Session: []}]
components:
  securitySchemes: {Session: {type: http, scheme: bearer}}
  schemas:
    Pet:
      type: object
      properties:
        name: {type: string, example: Daisy}
        password: {type: string, default: example-sensitive}
paths:
  /pets/{id}:
    parameters:
      - {name: id, in: path, required: true, schema: {type: integer, default: 4}}
      - {name: view, in: query, schema: {type: string, default: short}}
    post:
      tags: [Pets]
      summary: Register pet
      parameters:
        - {name: view, in: query, schema: {type: string, default: full}}
      requestBody:
        content:
          application/json:
            schema: {$ref: '#/components/schemas/Pet'}
      responses:
        '201':
          description: Created
          content: {application/json: {example: {id: 4, token: example-sensitive}}}
"#,
    )
    .unwrap();
    let mut report = Report::default();
    let plan = openapi::convert(&doc, None, &mut report).unwrap();
    let (_temp, dir) = disk();
    let root = materialize(&dir, plan, &mut report).unwrap();
    assert_eq!(
        (report.requests, report.folders, report.environments),
        (1, 1, 1)
    );
    let doc = request::read(&root, "Pets/Register pet.req.json")
        .unwrap()
        .document;
    assert_eq!(doc["url"], "{{baseUrl}}/pets/:id?view=full");
    assert_eq!(doc["pathParams"]["id"], "4");
    assert!(doc["body"]["file"].is_string());
    assert_eq!(
        doc["body"]["schema"]["properties"]["name"]["type"],
        "string"
    );
    assert!(doc["body"]["text"].as_str().unwrap().contains("Daisy"));
    assert!(!doc.to_string().contains("example-sensitive"));
    assert_eq!(doc["examples"][0]["status"], 201);
    let env = files::read_json(&root.join("environments/Development.json")).unwrap();
    assert_eq!(env["variables"][0]["value"], "https://dev.example.test/v1");
    assert_eq!(env["variables"][1]["secret"], true);
    let meta = files::read_json(&root.join("collection.json")).unwrap();
    assert_eq!(meta["auth"]["token"], "{{Session}}");
}

#[test]
fn supports_swagger_and_ref_cycles_are_reported_without_fetching() {
    let doc = json!({"swagger":"2.0","info":{"title":"old"},"host":"demo.test","basePath":"/api","schemes":["http","https"],
        "definitions":{"Node":{"type":"object","properties":{"child":{"$ref":"#/definitions/Node"},"outside":{"$ref":"file:other.yaml"}}}},
        "paths":{"/nodes":{"post":{"operationId":"newNode","parameters":[{"name":"node","in":"body","schema":{"$ref":"#/definitions/Node"}}],
            "responses":{"200":{"examples":{"application/json":{"id":1}}}}}}}});
    let mut report = Report::default();
    let plan = openapi::convert(&doc, None, &mut report).unwrap();
    assert_eq!(plan.environments.len(), 2);
    assert_eq!(plan.items[0].meta["examples"][0]["body"], r#"{"id":1}"#);
    assert_eq!(
        plan.items[0].meta["body"]["schema"]["properties"]["child"],
        json!({})
    );
    assert!(report.issues.iter().any(|w| w.kind == "reference"));
    assert!(openapi::convert(&json!({"openapi":"3.2.0","paths":{}}), None, &mut report).is_err());
}

#[test]
fn postman_roundtrip_preserves_tree_and_masks_literals() {
    let doc = json!({"info":{"name":"postman","schema":"https://schema.getpostman.com/json/collection/v2.0.0/collection.json"},
        "variable":[{"key":"baseUrl","value":"https://demo.test"},{"key":"apiKey","value":"sensitive-example"}],
        "auth":{"type":"apikey","apikey":{"key":"X-Custom","in":"header","value":"sensitive-example"}},
        "item":[{"name":"Group","item":[{"name":"Create / order","request":{
            "method":"POST","url":{"raw":"{{baseUrl}}/:id?token=sensitive-example","variable":[{"key":"id","value":"4"}]},
            "header":[{"key":"X-Custom","value":"sensitive-example"},{"key":"x-client","value":"demo"}],
            "body":{"mode":"raw","raw":"{\n\"password\":\"sensitive-example\",\n\"q\":1\n}","options":{"raw":{"language":"json"}}}
        },"event":[{"listen":"test","script":{"exec":["pm.environment.set('item', pm.response.json().a.b);","console.log('sensitive-example');"]}}],
        "response":[{"name":"Created","code":201,"body":"{\"id\":9}"}]}]}]});
    let mut report = Report::default();
    let plan = postman::collection(&doc, &mut report).unwrap();
    let (_t, dir) = disk();
    let root = materialize(&dir, plan, &mut report).unwrap();
    assert_eq!(report.renamed.len(), 1);
    let req = request::read(&root, "Group/Create _ order.req.json")
        .unwrap()
        .document;
    assert!(req["description"].as_str().unwrap().contains("console.log"));
    assert_eq!(req["extract"][0]["expression"], "$.a.b");
    assert!(!req.to_string().contains("sensitive-example"));
    let exported = export::collection(&root).unwrap();
    assert!(!exported.contains("sensitive-example"));
    let output = parse(&exported).unwrap();
    assert_eq!(output["info"]["schema"], postman::SCHEMA);
    let again = postman::collection(&output, &mut report).unwrap();
    let copied = again.items[0].children.as_ref().unwrap().first().unwrap();
    assert_eq!(copied.meta["examples"][0]["status"], 201);
    assert_eq!(copied.meta["method"], "POST");
    assert_eq!(copied.meta["url"], req["url"]);
}

#[test]
fn environment_import_never_overwrites_existing_and_omits_secrets() {
    let mut report = Report::default();
    let doc = json!({"name":"development","values":[{"key":"service","type":"secret","value":"hidden"},{"key":"host","value":"test"}]});
    let env = postman::environment(&doc, &mut report).unwrap();
    assert_eq!(env["variables"][0]["secret"], true);
    assert!(!env.to_string().contains("hidden"));
    let (_t, root) = disk();
    save_env(&root, env.clone(), &mut report).unwrap();
    save_env(&root, env, &mut report).unwrap();
    assert_eq!(
        files::read_json(&root.join("environments/development (2).json")).unwrap()["name"],
        "development (2)"
    );
    assert_eq!(report.environments, 2);
}

#[test]
fn failure_late_in_import_leaves_existing_siblings_and_no_partial_tree() {
    let (_t, root) = disk();
    fs::create_dir(root.join("existing")).unwrap();
    let bad = Plan {
        meta: json!({"name":"existing"}),
        environments: vec![],
        items: vec![
            Node {
                meta: json!({"name":"good","method":"GET","url":"https://example.test"}),
                children: None,
            },
            Node {
                meta: json!({"name":"bad","method":"GET","url":"https://example.test","headers":[{"name":"Authorization","value":"literal-example"}]}),
                children: None,
            },
        ],
    };
    assert!(materialize(&root, bad, &mut Report::default()).is_err());
    assert_eq!(fs::read_dir(root).unwrap().count(), 1);
}

#[test]
fn curl_import_whitelists_parser_fields_and_masks_credentials() {
    let d = json!({"url":"https://example.test/?token=literal-example","method":"POST","auth":{"type":"bearer","secret":"literal-example"},
        "headers":[{"name":"Authorization","value":"literal-example"}],"settings":{"followRedirects":false,"caFile":"outside.pem"},
        "body":{"type":"json","text":"{\"a\":1}","file":"external.json"}});
    let mut report = Report::default();
    let node = curl::request(&d, &mut report).unwrap();
    assert!(node.meta["body"].get("file").is_none());
    assert!(node.meta["settings"].get("caFile").is_none());
    assert!(!node.meta.to_string().contains("literal-example"));
    assert!(report.issues.iter().any(|i| i.kind == "secret"));
}

#[test]
fn preserves_template_arguments_in_query_and_inherited_auth_on_export() {
    let (_t, dir) = disk();
    let url = "{{baseUrl}}/search?q={{$randomPick 'a+b' '한 글' #2}}&label={{표시}}#record";
    let plan = Plan {
        meta: json!({"name":"templates","auth":{"type":"bearer","token":"{{인증}}"},
        "headers":[{"name":"X-Batch","value":"{{$uuid}}"}]}),
        items: vec![Node {
            meta: json!({"name":"search","method":"GET","url":url}),
            children: None,
        }],
        environments: vec![],
    };
    let mut report = Report::default();
    let root = materialize(&dir, plan, &mut report).unwrap();
    let external = parse(&export::collection(&root).unwrap()).unwrap();
    assert_eq!(external["auth"]["bearer"][0]["value"], "{{인증}}");
    let req = &external["item"][0]["request"];
    assert_eq!(req["header"][0]["value"], "{{$uuid}}");
    assert_eq!(req["url"]["raw"], url);
    let back = postman::collection(&external, &mut report).unwrap();
    assert_eq!(back.items[0].meta["url"], url);
}

#[test]
fn normalizes_imported_environment_names_and_rejects_nested_collection() {
    let (_t, dir) = disk();
    let mut report = Report::default();
    let original = "\u{1112}\u{1161}\u{11ab}";
    save_env(&dir, json!({"name":original,"variables":[]}), &mut report).unwrap();
    assert_eq!(
        files::read_json(&dir.join("environments/한.json")).unwrap()["name"],
        "한"
    );
    collection::create(&dir, "existing").unwrap();
    let child = dir.join("nested");
    fs::create_dir(&child).unwrap();
    let plan = Plan {
        meta: json!({"name":"new"}),
        items: vec![],
        environments: vec![],
    };
    assert!(materialize(&child, plan, &mut report).is_err());
    assert_eq!(fs::read_dir(&child).unwrap().count(), 0);
    for raw in [
        "../other",
        "/absolute",
        "C:/outside",
        "link\\outside",
        "collection.json/../outside",
    ] {
        assert!(public::attachment(raw).is_none());
    }
}
