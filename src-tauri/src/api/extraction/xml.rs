use super::SelectorError;
use quick_xml::{Reader, XmlVersion, events::Event};
use regex::Regex;
use std::{
    collections::{BTreeMap, BTreeSet},
    ops::Range,
    sync::LazyLock,
};

#[derive(Default)]
struct Node {
    name: String,
    namespace: Option<String>,
    attributes: BTreeMap<String, String>,
    parent: usize,
    children: Vec<usize>,
    // Descendants occupy a contiguous interval in document order.
    subtree_end: usize,
    text: Range<usize>,
    text_nodes: Vec<Range<usize>>,
    continues_text: bool,
}

pub(in crate::api) struct Document {
    prefixes: BTreeMap<String, String>,
    nodes: Vec<Node>,
    text: String,
}
impl Document {
    pub(in crate::api) fn parse(input: &str) -> Option<Self> {
        let mut reader = Reader::from_str(input);
        reader.config_mut().expand_empty_elements = true;
        let mut nodes = vec![Node::default()];
        let mut stack = vec![0];
        let mut prefixes = BTreeMap::new();
        let mut text = String::new();
        let mut version = XmlVersion::Implicit1_0;
        loop {
            let before = text.len();
            match reader.read_event().ok()? {
                Event::Decl(decl) => version = decl.xml_version().ok()?,
                Event::Start(start) => {
                    let parent = *stack.last()?;
                    let idx = nodes.len();
                    if idx > 100_000 || stack.len() > 128 || parent == 0 && idx != 1 {
                        return None;
                    }
                    let mut attributes: BTreeMap<String, String> = BTreeMap::new();
                    for a in start.attributes() {
                        let a = a.ok()?;
                        attributes.insert(
                            a.key.as_ref().into(),
                            a.normalized_value(version).ok()?.into_owned(),
                        );
                    }
                    for (key, uri) in &attributes {
                        if let Some(p) = key.strip_prefix("xmlns:") {
                            prefixes.entry(p.to_owned()).or_insert_with(|| uri.clone());
                        }
                    }
                    let name: String = start.name().as_ref().into();
                    let (key, local) = name.split_once(':').map_or_else(
                        || ("xmlns".to_owned(), name.as_str()),
                        |(p, l)| (format!("xmlns:{p}"), l),
                    );
                    let namespace = attributes
                        .get(&key)
                        .or_else(|| {
                            stack
                                .iter()
                                .rev()
                                .find_map(|i| nodes[*i].attributes.get(&key))
                        })
                        .cloned();
                    nodes[parent].children.push(idx);
                    nodes[parent].continues_text = false;
                    nodes.push(Node {
                        name: local.to_owned(),
                        namespace,
                        attributes,
                        parent,
                        text: text.len()..text.len(),
                        ..Node::default()
                    });
                    stack.push(idx);
                }
                Event::Text(t) => {
                    let content = t.xml_content(version);
                    if stack.len() == 1 && !content.trim().is_empty() {
                        return None;
                    }
                    text.push_str(&content);
                }
                Event::CData(t) if stack.len() > 1 => text.push_str(&t.xml_content(version)),
                Event::GeneralRef(r) if stack.len() > 1 => {
                    if let Some(c) = r.resolve_char_ref().ok()? {
                        text.push(c);
                    } else {
                        text.push_str(quick_xml::escape::resolve_xml_entity(r.as_ref())?);
                    }
                }
                Event::End(_) if stack.len() > 1 => {
                    let idx = stack.pop()?;
                    nodes[idx].text.end = text.len();
                    nodes[idx].subtree_end = nodes.len();
                }
                Event::Comment(_) | Event::PI(_) => nodes[*stack.last()?].continues_text = false,
                Event::Eof if stack.len() == 1 && nodes.len() > 1 => break,
                _ => return None,
            }
            if text.len() > before {
                let node = &mut nodes[*stack.last()?];
                if node.continues_text
                    && let Some(range) = node.text_nodes.last_mut()
                {
                    range.end = text.len();
                } else {
                    node.text_nodes.push(before..text.len());
                }
                node.continues_text = true;
            }
        }
        nodes[0].subtree_end = nodes.len();
        Some(Self {
            nodes,
            text,
            prefixes,
        })
    }

    pub(in crate::api) fn first(&self, expression: &str) -> Option<String> {
        self.lookup(expression).ok().flatten()
    }

    pub(in crate::api) fn lookup(&self, expression: &str) -> Result<Option<String>, SelectorError> {
        static STEP: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r#"^(/|//)(\.\.|@?[\w:.-]+|\*|text\(\))(?:\[(?:(\d+)|@([\w:.-]+)\s*=\s*(?:'([^']*)'|"([^"]*)"))\])?(/|$)"#
        ).expect("XPath step grammar")
        });
        let mut tail = expression;
        if !tail.starts_with('/') {
            return Err(SelectorError);
        }
        let mut matches = vec![0];
        let mut visits = 0;
        while !tail.is_empty() {
            if let Some(rest) = tail.strip_prefix("/text()") {
                let index = if rest.is_empty() {
                    0
                } else {
                    rest.strip_prefix('[')
                        .ok_or(SelectorError)?
                        .strip_suffix(']')
                        .ok_or(SelectorError)?
                        .parse::<usize>()
                        .map_err(|_| SelectorError)?
                        .checked_sub(1)
                        .ok_or(SelectorError)?
                };
                return Ok(matches.iter().find_map(|&idx: &usize| {
                    self.nodes[idx]
                        .text_nodes
                        .get(index)
                        .map(|r| self.text[r.clone()].into())
                }));
            }
            let m = STEP.captures(tail).ok_or(SelectorError)?;
            let end = m.get(0).ok_or(SelectorError)?.end()
                - m.get(7).ok_or(SelectorError)?.as_str().len();
            tail = &tail[end..];
            let key = m.get(2).ok_or(SelectorError)?.as_str();
            if let Some(attr) = key.strip_prefix('@') {
                if !tail.is_empty() {
                    return Err(SelectorError);
                }
                return Ok(matches
                    .iter()
                    .find_map(|idx| self.nodes[*idx].attributes.get(attr).cloned()));
            }
            let index = m
                .get(3)
                .map(|v| v.as_str().parse::<usize>())
                .transpose()
                .map_err(|_| SelectorError)?;
            let filter = m.get(4).and_then(|a| {
                m.get(5)
                    .or_else(|| m.get(6))
                    .map(|v| (a.as_str(), v.as_str()))
            });
            let recursive = m.get(1).ok_or(SelectorError)?.as_str() == "//";
            let mut selected = BTreeSet::new();
            for origin in matches {
                if key == ".." {
                    if origin != 0 {
                        selected.insert(self.nodes[origin].parent);
                    }
                    continue;
                }
                let parents = origin..if recursive {
                    self.nodes[origin].subtree_end
                } else {
                    origin + 1
                };
                for parent in parents {
                    let mut pos = 0;
                    for &idx in &self.nodes[parent].children {
                        visits += 1;
                        if visits > 250_000 {
                            return Err(SelectorError);
                        }
                        let node = &self.nodes[idx];
                        let matches = key.split_once(':').map_or_else(
                            || key == "*" || key == node.name,
                            |(prefix, local)| {
                                self.prefixes
                                    .get(prefix)
                                    .is_some_and(|uri| Some(uri) == node.namespace.as_ref())
                                    && node.name == local
                            },
                        );
                        if !matches {
                            continue;
                        }
                        pos += 1;
                        if index.is_some_and(|n| n != pos)
                            || filter.is_some_and(|(k, v)| {
                                node.attributes.get(k).map(String::as_str) != Some(v)
                            })
                        {
                            continue;
                        }
                        selected.insert(idx);
                    }
                }
            }
            matches = selected.into_iter().collect();
        }
        Ok(matches
            .first()
            .map(|idx| self.text[self.nodes[*idx].text.clone()].into()))
    }
}
