//! Manual benchmark: `WARBLE_BENCH_DIR=/path/to/photos cargo test --release
//! thumbnail_bench -- --ignored --nocapture`.

use std::time::Instant;

use super::*;
use crate::tasks;

#[test]
#[ignore]
fn thumbnail_bench() {
    let Ok(dir) = std::env::var("WARBLE_BENCH_DIR") else {
        eprintln!("set WARBLE_BENCH_DIR to benchmark thumbnail rendering");
        return;
    };
    let mut files: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .collect();
    files.sort();
    let request = tasks::request_guard(None);
    let cancel = request.token();
    let mut total = std::time::Duration::ZERO;
    let mut rendered = 0u32;
    for path in files.iter().take(50) {
        let name = path.to_string_lossy().into_owned();
        let started = Instant::now();
        if render(&name, &name, &cancel).is_ok() {
            let elapsed = started.elapsed();
            eprintln!("{:>8.1?}  {name}", elapsed);
            total += elapsed;
            rendered += 1;
        }
    }
    if rendered > 0 {
        eprintln!("{rendered} thumbnails, {:.1?} average", total / rendered);
    }
}
