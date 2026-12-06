use super::*;

// Leave room for insertions from both sides without rewriting other users' metadata.
const GAP: i64 = 1024;

fn between(previous: Option<i64>, next: Option<i64>) -> Option<i64> {
    match (previous, next) {
        (None, None) => Some(GAP),
        (Some(a), None) => a.checked_add(GAP).or_else(|| a.checked_add(1)),
        (None, Some(b)) => (b > 0).then_some(b / 2),
        (Some(a), Some(b)) => {
            let middle = ((i128::from(a) + i128::from(b)) / 2) as i64;
            (a < middle && middle < b).then_some(middle)
        }
    }
}

fn slot(items: &[TreeItem], omit: Option<&str>, before: Option<&str>) -> Result<Option<i64>> {
    let mut previous = None;
    for item in items {
        if Some(item.path.as_str()) == omit {
            continue;
        }
        if Some(item.path.as_str()) == before {
            return Ok(between(previous, Some(item.seq)));
        }
        previous = Some(item.seq);
    }
    if before.is_some() {
        return Err(INVALID.into());
    }
    Ok(between(previous, None))
}

pub(super) fn insertion(
    root: &Path,
    parent: &str,
    omit: Option<&str>,
    before: Option<&str>,
) -> Result<i64> {
    let mut items = children(root, parent)?;
    if let Some(seq) = slot(&items, omit, before)? {
        return Ok(seq);
    }
    if items.iter().any(|item| item.error.is_some()) {
        return Err(INVALID.into());
    }

    // Dense or tied seqs can come from other editors. Decrease from the front, increase
    // from the back: the existing order survives even if a write fails halfway through.
    let changes = items
        .iter()
        .enumerate()
        .map(|(i, item)| (i, item.seq, (i as i64 + 1) * GAP))
        .collect::<Vec<_>>();
    let down = changes.iter().filter(|(_, old, seq)| seq < old);
    let up = changes.iter().rev().filter(|(_, old, seq)| seq > old);
    for &(index, _, seq) in down.chain(up) {
        let item = &mut items[index];
        update(&resolve(root, &item.path)?, item.kind, None, Some(seq))?;
        item.seq = seq;
    }
    slot(&items, omit, before)?.ok_or(INVALID.into())
}
