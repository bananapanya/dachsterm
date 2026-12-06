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
    attributes: BTreeMap<String, String>,
    parent: usize,
    children: Vec<usize>,
    // Descendants occupy a contiguous interval in document order.
    subtree_end: usize,
    text: Range<usize>,
    text_nodes: Vec<Range<usize>>,
    continues_text: bool,
}

pub(super) struct Document {
    nodes: Vec<Node>,
    text: String,
}
impl Document {
    pub(super) fn parse(input: &str) -> Option<Self> {
        let mut reader = Reader::from_str(input);
        reader.config_mut().expand_empty_elements = true;
        let mut nodes = vec![Node::default()];
        let mut stack = vec![0];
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
                    let mut attributes = BTreeMap::new();
                    for a in start.attributes() {
                        let a = a.ok()?;
                        attributes.insert(
                            a.key.as_ref().into(),
                            a.normalized_value(version).ok()?.into_owned(),
                        );
                    }
                    nodes[parent].children.push(idx);
                    nodes[parent].continues_text = false;
                    nodes.push(Node {
                        name: start.name().as_ref().into(),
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
        Some(Self { nodes, text })
    }

    pub(super) fn first(&self, expression: &str) -> Option<String> {
        static STEP: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(
            r#"^(/|//)(\.\.|@?[\w:.-]+|\*|text\(\))(?:\[(?:(\d+)|@([\w:.-]+)\s*=\s*(?:'([^']*)'|"([^"]*)"))\])?(/|$)"#
        ).expect("XPath step grammar")
        });
        let mut tail = expression;
        if !tail.starts_with('/') {
            return None;
        }
        let mut matches = vec![0];
        let mut visits = 0;
        while !tail.is_empty() {
            if let Some(rest) = tail.strip_prefix("/text()") {
                let index = if rest.is_empty() {
                    0
                } else {
                    rest.strip_prefix('[')?
                        .strip_suffix(']')?
                        .parse::<usize>()
                        .ok()?
                        .checked_sub(1)?
                };
                return matches.iter().find_map(|&idx: &usize| {
                    self.nodes[idx]
                        .text_nodes
                        .get(index)
                        .map(|r| self.text[r.clone()].into())
                });
            }
            let m = STEP.captures(tail)?;
            let end = m.get(0)?.end() - m.get(7)?.as_str().len();
            tail = &tail[end..];
            let key = m.get(2)?.as_str();
            if let Some(attr) = key.strip_prefix('@') {
                if !tail.is_empty() {
                    return None;
                }
                return matches
                    .iter()
                    .find_map(|idx| self.nodes[*idx].attributes.get(attr).cloned());
            }
            let index = m
                .get(3)
                .map(|v| v.as_str().parse::<usize>())
                .transpose()
                .ok()?;
            let filter = m.get(4).and_then(|a| {
                m.get(5)
                    .or_else(|| m.get(6))
                    .map(|v| (a.as_str(), v.as_str()))
            });
            let recursive = m.get(1)?.as_str() == "//";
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
                            return None;
                        }
                        let node = &self.nodes[idx];
                        if !(node.name == key || key == "*") {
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
        let node = &self.nodes[*matches.first()?];
        Some(self.text[node.text.clone()].into())
    }
}
