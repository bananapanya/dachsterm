use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionTree {
    pub id: String,
    pub name: String,
    pub items: Vec<TreeItem>,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Folder,
    Request,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeItem {
    pub path: String,
    pub name: String,
    pub kind: ItemKind,
    pub seq: i64,
    pub spec_removed: bool,
    pub method: Option<String>,
    pub error: Option<String>,
    pub children: Vec<TreeItem>,
}
