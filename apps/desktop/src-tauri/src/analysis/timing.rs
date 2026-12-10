//! Per-stage timings of one photo, printed when `WARBLE_ANALYSIS_TIMING` is set.

use std::sync::OnceLock;
use std::time::Instant;

#[derive(Debug, Default)]
pub struct Timings(Vec<(&'static str, f64)>);

impl Timings {
    /// Run `work` and record how long it took under `stage`.
    pub fn measure<T>(&mut self, stage: &'static str, work: impl FnOnce() -> T) -> T {
        let started = Instant::now();
        let result = work();
        self.0.push((stage, started.elapsed().as_secs_f64() * 1000.0));
        result
    }

    pub fn extend(&mut self, other: Timings) {
        self.0.extend(other.0);
    }

    /// One line such as `photo.jpg: decode 41ms, yolo 82ms`; nothing unless enabled.
    pub fn report(&self, photo: &str) {
        static ENABLED: OnceLock<bool> = OnceLock::new();
        if !*ENABLED.get_or_init(|| std::env::var_os("WARBLE_ANALYSIS_TIMING").is_some()) {
            return;
        }
        let stages: Vec<String> = self.0.iter().map(|(stage, ms)| format!("{stage} {ms:.0}ms")).collect();
        eprintln!("analysis timing {photo}: {}", stages.join(", "));
    }
}
