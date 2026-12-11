use fx_core::{FsError, OpProgress, copy_path, move_path};
use std::fs;
use std::ops::ControlFlow;
use tempfile::tempdir;

const MIB: usize = 1_048_576;

#[test]
fn broken_symlink_inside_tree_fails_copy_instead_of_silently_skipping() {
    let d = tempdir().unwrap();
    let src = d.path().join("src");
    fs::create_dir(&src).unwrap();
    fs::write(src.join("ok.txt"), b"x").unwrap();
    let Ok(()) = std::os::windows::fs::symlink_file(src.join("gone.txt"), src.join("broken.lnk"))
    else {
        eprintln!("skip: symlink privilege unavailable");
        return;
    };

    let err = copy_path(&src, &d.path().join("dst"), &mut |_| {
        ControlFlow::Continue(())
    })
    .expect_err("a child that cannot be copied must surface, not vanish");
    assert!(matches!(err, FsError::NotFound(_)), "got {err:?}");
}

#[test]
fn copy_file_reports_monotonic_progress_and_copies_bytes() {
    let d = tempdir().unwrap();
    let src = d.path().join("src.bin");
    let dst = d.path().join("dst.bin");
    let bytes: Vec<u8> = (0..MIB).map(|i| (i % 251) as u8).collect();
    fs::write(&src, &bytes).unwrap();

    let mut events: Vec<(u64, Option<u64>)> = Vec::new();
    let mut on_progress = |progress: OpProgress| {
        events.push((progress.bytes_done, progress.bytes_total));
        ControlFlow::Continue(())
    };
    copy_path(&src, &dst, &mut on_progress).unwrap();

    assert!(!events.is_empty(), "expected at least one progress event");
    assert!(
        events.iter().all(|(_, total)| *total == Some(MIB as u64)),
        "bytes_total must stay at the file length: {events:?}"
    );
    assert!(
        events.windows(2).all(|pair| pair[1].0 > pair[0].0),
        "bytes_done must strictly increase: {events:?}"
    );
    assert_eq!(
        events.last().map(|(done, _)| *done),
        Some(MIB as u64),
        "final bytes_done must equal the file length"
    );
    assert_eq!(fs::read(&dst).unwrap(), bytes);
}

#[test]
fn copy_dir_tree_recreates_structure() {
    let d = tempdir().unwrap();
    let src = d.path().join("src");
    let dst = d.path().join("dst");
    fs::create_dir_all(src.join("sub")).unwrap();
    fs::create_dir(src.join("empty")).unwrap();
    fs::write(src.join("sub/a.txt"), b"alpha").unwrap();
    fs::write(src.join("b.bin"), [0u8, 1, 2, 3, 255]).unwrap();

    copy_path(&src, &dst, &mut |_| ControlFlow::Continue(())).unwrap();

    assert_eq!(fs::read(dst.join("sub/a.txt")).unwrap(), b"alpha");
    assert_eq!(fs::read(dst.join("b.bin")).unwrap(), [0u8, 1, 2, 3, 255]);
    assert!(dst.join("empty").is_dir(), "empty dir must be recreated");
}

#[test]
fn cancel_mid_copy_returns_cancelled() {
    let d = tempdir().unwrap();
    let src = d.path().join("big.bin");
    let dst = d.path().join("big-copy.bin");
    fs::write(&src, vec![7u8; MIB]).unwrap();

    let mut calls = 0usize;
    let mut on_progress = |_: OpProgress| {
        calls += 1;
        ControlFlow::Break(())
    };
    let err = copy_path(&src, &dst, &mut on_progress).unwrap_err();

    assert!(matches!(err, FsError::Cancelled), "got {err:?}");
    assert_eq!(calls, 1, "cancel must stop after the first progress event");
}

#[test]
fn copy_onto_existing_destination_is_refused() {
    let d = tempdir().unwrap();
    let src = d.path().join("src.txt");
    let dst = d.path().join("dst.txt");
    fs::write(&src, b"new").unwrap();
    fs::write(&dst, b"keep").unwrap();

    let mut calls = 0usize;
    let mut on_progress = |_: OpProgress| {
        calls += 1;
        ControlFlow::Continue(())
    };
    let err = copy_path(&src, &dst, &mut on_progress).unwrap_err();

    assert!(matches!(err, FsError::DestinationExists(_)), "got {err:?}");
    assert_eq!(
        fs::read(&dst).unwrap(),
        b"keep",
        "destination must be untouched"
    );
    assert_eq!(calls, 0, "progress must not fire before the refusal");
}

#[test]
fn copy_refuses_case_insensitive_collision() {
    let d = tempdir().unwrap();
    let src = d.path().join("File.txt");
    let dst = d.path().join("file.txt");
    fs::write(&src, b"x").unwrap();

    let err = copy_path(&src, &dst, &mut |_| ControlFlow::Continue(())).unwrap_err();

    assert!(matches!(err, FsError::DestinationExists(_)), "got {err:?}");
    assert_eq!(fs::read(&src).unwrap(), b"x", "source must be untouched");
    let entries = fs::read_dir(d.path()).unwrap().count();
    assert_eq!(entries, 1, "no second half-copied entry may appear");
}

#[test]
fn copy_skips_symlinked_dirs() {
    let d = tempdir().unwrap();
    let src = d.path().join("src");
    let dst = d.path().join("dst");
    fs::create_dir_all(src.join("real")).unwrap();
    fs::write(src.join("real/a.txt"), b"payload").unwrap();

    let Ok(()) = std::os::windows::fs::symlink_dir(&src, src.join("loop")) else {
        eprintln!("skip: symlink privilege unavailable");
        return;
    };

    copy_path(&src, &dst, &mut |_| ControlFlow::Continue(())).unwrap();

    assert_eq!(fs::read(dst.join("real/a.txt")).unwrap(), b"payload");
    assert!(
        !dst.join("loop").symlink_metadata().is_ok(),
        "symlinked dir must not be recreated inside the copy"
    );
}

#[test]
fn move_moves_file_and_removes_source() {
    let d = tempdir().unwrap();
    let src = d.path().join("m.bin");
    let dst = d.path().join("moved.bin");
    fs::write(&src, [9u8, 8, 7]).unwrap();

    move_path(&src, &dst, &mut |_| ControlFlow::Continue(())).unwrap();

    assert_eq!(fs::read(&dst).unwrap(), [9u8, 8, 7]);
    assert!(!src.exists(), "source must be gone after a move");
}
