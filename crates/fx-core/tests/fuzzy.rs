//! Fuzzy name search: fzf-style subsequence matching with scoring, plus an
//! in-memory name index so repeated queries do not re-walk the tree.

use fx_core::{
    Entry, FileKind, FuzzyOptions, NameIndex, OpProgress, fuzzy_match, fuzzy_search_dir,
};
use std::fs;
use std::ops::ControlFlow;
use tempfile::tempdir;

fn opts() -> FuzzyOptions {
    FuzzyOptions::default()
}

#[test]
fn fuzzy_match_accepts_out_of_order_subsequence() {
    let score = fuzzy_match("a1b2c3.txt", "abc");
    assert!(score.is_some(), "subsequence should match, got {score:?}");
    assert!(score.unwrap() > 0);
}

#[test]
fn fuzzy_match_rejects_when_chars_are_missing() {
    assert_eq!(fuzzy_match("abc.txt", "azb"), None);
    assert_eq!(fuzzy_match("abc.txt", "abcd"), None);
}

#[test]
fn fuzzy_match_is_case_insensitive_by_default() {
    assert!(fuzzy_match("ReadMe.TXT", "readme").is_some());
    assert!(fuzzy_match("ReadMe.TXT", "RDM").is_some());
}

#[test]
fn fuzzy_match_empty_or_blank_query_never_matches() {
    assert_eq!(fuzzy_match("anything.txt", ""), None);
    assert_eq!(fuzzy_match("anything.txt", "   "), None);
}

#[test]
fn consecutive_match_scores_higher_than_scattered() {
    let tight = fuzzy_match("abcdef.txt", "abc").unwrap();
    let scattered = fuzzy_match("a1b2c3.txt", "abc").unwrap();
    assert!(tight > scattered, "{tight} must beat {scattered}");
}

#[test]
fn prefix_match_scores_higher_than_middle_match() {
    let prefix = fuzzy_match("abc.txt", "abc").unwrap();
    let middle = fuzzy_match("xabc.txt", "abc").unwrap();
    assert!(prefix > middle, "{prefix} must beat {middle}");
}

#[test]
fn boundary_after_separator_scores_higher() {
    let after_sep = fuzzy_match("my-cool-app.rs", "cool").unwrap();
    let mid_run = fuzzy_match("zzcoolzz.rs", "cool").unwrap();
    assert!(after_sep > mid_run, "{after_sep} must beat {mid_run}");
}

#[test]
fn fuzzy_search_dir_ranks_by_score_then_path() {
    let d = tempdir().unwrap();
    // "abc" hits all three: prefix + tight run > mid-word tight run >
    // scattered with gap penalties.
    fs::write(d.path().join("abcdef.txt"), b"x").unwrap();
    fs::write(d.path().join("a1b2c3.txt"), b"x").unwrap();
    fs::write(d.path().join("xyzabc.txt"), b"x").unwrap();

    let results = fuzzy_search_dir(d.path(), "abc", &opts()).unwrap();
    assert_eq!(
        results.len(),
        3,
        "got {:?}",
        results.iter().map(|e| &e.name).collect::<Vec<_>>()
    );

    let scores: Vec<i64> = results
        .iter()
        .map(|e| fuzzy_match(&e.name, "abc").expect("every result must match"))
        .collect();
    assert!(
        scores.windows(2).all(|w| w[0] >= w[1]),
        "scores not descending: {scores:?}"
    );
    // abcdef.txt (76): prefix + full tight run. xyzabc.txt (64): tight run,
    // no boundary. a1b2c3.txt (53): scattered with gap penalties.
    assert_eq!(
        results.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
        ["abcdef.txt", "xyzabc.txt", "a1b2c3.txt"]
    );
}

#[test]
fn fuzzy_search_dir_filters_hidden_unless_included() {
    let d = tempdir().unwrap();
    fs::write(d.path().join(".abcfg"), b"x").unwrap();
    fs::write(d.path().join("abcdef"), b"x").unwrap();

    let visible = fuzzy_search_dir(d.path(), "abc", &opts()).unwrap();
    assert_eq!(
        visible.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
        ["abcdef"]
    );

    let all = fuzzy_search_dir(
        d.path(),
        "abc",
        &FuzzyOptions {
            max_results: 500,
            include_hidden: true,
        },
    )
    .unwrap();
    assert_eq!(all.len(), 2);
}

#[test]
fn fuzzy_search_dir_empty_query_returns_nothing() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("abc.txt"), b"x").unwrap();
    let results = fuzzy_search_dir(d.path(), "  ", &opts()).unwrap();
    assert!(results.is_empty());
}

#[test]
fn fuzzy_search_dir_missing_root_is_not_found() {
    let err = fuzzy_search_dir(
        std::path::Path::new("C:/definitely/not/here"),
        "abc",
        &opts(),
    )
    .unwrap_err();
    assert!(matches!(err, fx_core::FsError::NotFound(_)), "got {err:?}");
}

#[test]
fn fuzzy_search_dir_respects_max_results() {
    let d = tempdir().unwrap();
    for n in ["abc1", "abc2", "abc3", "abc4"] {
        fs::write(d.path().join(n), b"x").unwrap();
    }
    let options = FuzzyOptions {
        max_results: 2,
        include_hidden: false,
    };
    let results = fuzzy_search_dir(d.path(), "abc", &options).unwrap();
    assert_eq!(results.len(), 2);
}

#[test]
fn index_search_matches_and_ranks() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("a1b2c3.txt"), b"x").unwrap();
    fs::write(d.path().join("abcdef.txt"), b"x").unwrap();
    fs::write(d.path().join("unrelated.log"), b"x").unwrap();

    let index = NameIndex::build(d.path()).unwrap();
    let results = index.search("abc", &opts());
    assert_eq!(
        results.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
        ["abcdef.txt", "a1b2c3.txt"]
    );
    assert_eq!(index.search("zzz", &opts()), Vec::<Entry>::new());
}

#[test]
fn index_search_applies_hidden_filter_at_query_time() {
    let d = tempdir().unwrap();
    fs::write(d.path().join(".abcfg"), b"x").unwrap();
    fs::write(d.path().join("abcdef"), b"x").unwrap();

    let index = NameIndex::build(d.path()).unwrap();
    assert_eq!(index.search("abc", &opts()).len(), 1);
    assert_eq!(
        index
            .search(
                "abc",
                &FuzzyOptions {
                    max_results: 500,
                    include_hidden: true
                }
            )
            .len(),
        2
    );
}

#[test]
fn index_missing_root_is_not_found() {
    let err = NameIndex::build(std::path::Path::new("C:/definitely/not/here")).unwrap_err();
    assert!(matches!(err, fx_core::FsError::NotFound(_)), "got {err:?}");
}

#[test]
fn index_entries_carry_kind() {
    let d = tempdir().unwrap();
    fs::create_dir(d.path().join("abcdir")).unwrap();
    fs::write(d.path().join("abc.txt"), b"x").unwrap();

    let index = NameIndex::build(d.path()).unwrap();
    let kinds: Vec<(String, FileKind)> = index
        .search("abc", &opts())
        .into_iter()
        .map(|e| (e.name.clone(), e.kind))
        .collect();
    assert!(kinds.contains(&("abcdir".to_string(), FileKind::Dir)));
    assert!(kinds.contains(&("abc.txt".to_string(), FileKind::File)));
}

#[test]
fn build_with_progress_cancelled_on_the_first_tick() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("abc.txt"), b"x").unwrap();

    let err =
        NameIndex::build_with_progress(d.path(), &mut |_| ControlFlow::Break(())).unwrap_err();
    assert!(matches!(err, fx_core::FsError::Cancelled), "got {err:?}");
}

#[test]
fn build_with_progress_cancelled_midway_reports_viewed_entries() {
    let d = tempdir().unwrap();
    for n in 0..10 {
        fs::write(d.path().join(format!("file{n}.txt")), b"x").unwrap();
    }

    let root_prefix = d.path().to_string_lossy().into_owned();
    let mut ticks: Vec<(String, Option<u64>)> = Vec::new();
    let err = NameIndex::build_with_progress(d.path(), &mut |progress: OpProgress| {
        ticks.push((progress.current.clone(), progress.bytes_total));
        if ticks.len() >= 4 {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    })
    .unwrap_err();

    assert!(matches!(err, fx_core::FsError::Cancelled), "got {err:?}");
    assert!(ticks.len() >= 4, "must have walked at least 4 entries");
    // Every tick names the entry being viewed and carries no byte total:
    // an index build counts entries, not bytes.
    assert!(
        ticks
            .iter()
            .all(|(path, total)| path.starts_with(&root_prefix) && total.is_none())
    );
}

#[test]
fn build_with_progress_noop_is_equivalent_to_build() {
    let d = tempdir().unwrap();
    fs::write(d.path().join("abcdef.txt"), b"x").unwrap();
    fs::write(d.path().join("a1b2c3.txt"), b"x").unwrap();
    fs::write(d.path().join(".hidden-abc"), b"x").unwrap();
    fs::create_dir(d.path().join("abcdir")).unwrap();
    fs::write(d.path().join("abcdir").join("inner-abc.txt"), b"x").unwrap();

    let plain = NameIndex::build(d.path()).unwrap();
    let progressed =
        NameIndex::build_with_progress(d.path(), &mut |_| ControlFlow::Continue(())).unwrap();

    // NTFS may settle a directory's mtime by a millisecond between two walks,
    // so equivalence is asserted on the stable fields, not on raw timestamps.
    fn outline(entries: &[Entry]) -> Vec<(String, String, FileKind, u64)> {
        entries
            .iter()
            .map(|entry| {
                (
                    entry.name.clone(),
                    entry.path.clone(),
                    entry.kind,
                    entry.size,
                )
            })
            .collect()
    }

    let all = FuzzyOptions {
        max_results: 500,
        include_hidden: true,
    };
    assert_eq!(
        outline(&plain.search("abc", &all)),
        outline(&progressed.search("abc", &all))
    );
    assert_eq!(
        outline(&plain.search("inner", &FuzzyOptions::default())),
        outline(&progressed.search("inner", &FuzzyOptions::default()))
    );
    assert_eq!(progressed.search("abc", &all).len(), 5);
}
