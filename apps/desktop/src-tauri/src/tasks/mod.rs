//! Small, bounded worker queue for blocking image operations.
//!
//! The currently viewed image can jump ahead of ordinary thumbnail and metadata
//! work. Requests are cancellable before or during processing so rapid
//! navigation does not waste time decoding images the user has left behind.
//!
//! Priorities, highest first: `Urgent` (the open photo), `High` (visible
//! thumbnails), `Preload` (HD images and slideshow frames the user is about to
//! see), `Normal`, `Background` (bulk thumbnails, metadata) and `Deferred`
//! (photo analysis, which only runs while nothing else is queued or running).
//!
//! Running jobs cannot be interrupted, so urgency is guaranteed by capacity:
//! `RESERVED_LANES` are threads on top of the configured worker count that
//! only accept interactive work. Bulk jobs can therefore never occupy every
//! thread, however few parallel workers are configured.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    Urgent,
    High,
    Preload,
    Normal,
    Background,
    Deferred,
}

impl Priority {
    const COUNT: usize = Self::Deferred as usize + 1;

    fn index(self) -> usize {
        self as usize
    }
}

/// Dedicated threads beyond the configured worker count. Lane `i` only runs
/// jobs up to the priority at position `i`; opening a photo never waits for a
/// running job, and preloads never wait behind bulk work.
const RESERVED_LANES: [Priority; 2] = [Priority::Urgent, Priority::Preload];

#[derive(Clone)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }

    fn pre_cancelled() -> Self {
        Self(Arc::new(AtomicBool::new(true)))
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }

    pub fn check(&self) -> Result<(), String> {
        if self.is_cancelled() {
            Err("cancelled".to_string())
        } else {
            Ok(())
        }
    }
}

struct Job {
    priority: Priority,
    request_id: Option<u64>,
    cancel: CancelToken,
    work: Box<dyn FnOnce(&CancelToken) + Send + 'static>,
}

#[derive(Default)]
struct Requests {
    active: HashMap<u64, CancelToken>,
    priorities: HashMap<u64, Priority>,
    // A cancellation IPC message can reach Rust before its matching image
    // request. Keep that race harmless without retaining ids indefinitely.
    pre_cancelled: HashSet<u64>,
}

pub struct TaskPool {
    queue: Arc<(Mutex<QueueState>, Condvar)>,
    requests: Arc<Mutex<Requests>>,
    worker_count: AtomicUsize,
    spawned_workers: Mutex<usize>,
}

#[derive(Default)]
struct QueueState {
    jobs: VecDeque<Job>,
    active: [usize; Priority::COUNT],
}

pub struct RequestGuard {
    request_id: Option<u64>,
    token: CancelToken,
    requests: Arc<Mutex<Requests>>,
}

impl RequestGuard {
    pub fn token(&self) -> CancelToken {
        self.token.clone()
    }
}

impl Drop for RequestGuard {
    fn drop(&mut self) {
        if let Some(id) = self.request_id {
            self.requests.lock().unwrap().active.remove(&id);
        }
    }
}

pub fn request_guard(request_id: Option<u64>) -> RequestGuard {
    let requests = Arc::clone(&pool().requests);
    let mut guard = requests.lock().unwrap();
    let token = if request_id.is_some_and(|id| guard.pre_cancelled.remove(&id)) {
        CancelToken::pre_cancelled()
    } else {
        CancelToken::new()
    };
    if let Some(id) = request_id {
        guard.active.insert(id, token.clone());
    }
    drop(guard);
    RequestGuard {
        request_id,
        token,
        requests,
    }
}

impl TaskPool {
    fn new() -> Arc<Self> {
        let pool = Arc::new(Self {
            queue: Arc::new((Mutex::new(QueueState::default()), Condvar::new())),
            requests: Arc::new(Mutex::new(Requests::default())),
            worker_count: AtomicUsize::new(1),
            spawned_workers: Mutex::new(0),
        });

        pool.set_worker_count(crate::settings::default_parallel_workers());
        pool
    }

    pub fn set_worker_count(self: &Arc<Self>, count: usize) {
        let count = count.clamp(1, 16);
        let total = RESERVED_LANES.len() + count;
        let mut spawned = self.spawned_workers.lock().unwrap();
        let queue = self.queue.0.lock().unwrap();
        self.worker_count.store(count, Ordering::Release);
        for index in *spawned..total {
            let worker = Arc::clone(self);
            std::thread::spawn(move || worker.run(index));
        }
        *spawned = (*spawned).max(total);
        drop(queue);
        self.queue.1.notify_all();
    }

    pub fn submit<F>(&self, priority: Priority, request_id: Option<u64>, work: F)
    where
        F: FnOnce(&CancelToken) + Send + 'static,
    {
        let mut request_guard = self.requests.lock().unwrap();
        let cancel = match request_id {
            Some(id) => {
                let token = if request_guard.pre_cancelled.remove(&id) {
                    CancelToken::pre_cancelled()
                } else {
                    CancelToken::new()
                };
                request_guard.active.insert(id, token.clone());
                token
            }
            None => CancelToken::new(),
        };
        let priority = request_id
            .and_then(|id| request_guard.priorities.remove(&id))
            .unwrap_or(priority);

        let requests = Arc::clone(&self.requests);
        let job = Job {
            priority,
            request_id,
            cancel,
            work: Box::new(move |token| {
                work(token);
                if let Some(id) = request_id {
                    requests.lock().unwrap().active.remove(&id);
                }
            }),
        };

        let (lock, wake) = &*self.queue;
        let mut queue = lock.lock().unwrap();
        insert_job(&mut queue.jobs, job);
        drop(request_guard);
        wake.notify_all();
    }

    pub fn cancel(&self, request_id: u64) {
        let mut requests = self.requests.lock().unwrap();
        requests.priorities.remove(&request_id);
        if let Some(token) = requests.active.remove(&request_id) {
            token.cancel();
            self.queue.1.notify_all();
            return;
        }
        requests.pre_cancelled.insert(request_id);
        if requests.pre_cancelled.len() > 4096 {
            requests.pre_cancelled.clear();
        }
    }

    pub fn set_priority(&self, request_id: u64, priority: Priority) {
        let mut requests = self.requests.lock().unwrap();
        let (lock, wake) = &*self.queue;
        let mut queue = lock.lock().unwrap();
        let Some(index) = queue
            .jobs
            .iter()
            .position(|queued| queued.request_id == Some(request_id))
        else {
            if !requests.active.contains_key(&request_id) {
                requests.priorities.insert(request_id, priority);
                if requests.priorities.len() > 4096 {
                    requests.priorities.clear();
                }
            }
            return;
        };
        let Some(mut job) = queue.jobs.remove(index) else {
            return;
        };
        job.priority = priority;
        insert_job(&mut queue.jobs, job);
        wake.notify_all();
    }

    /// The lowest priority this thread may start, or `None` while it is
    /// switched off because fewer workers are configured.
    fn ceiling(&self, worker_index: usize) -> Option<Priority> {
        if let Some(&lane) = RESERVED_LANES.get(worker_index) {
            return Some(lane);
        }
        let enabled = RESERVED_LANES.len() + self.worker_count.load(Ordering::Acquire);
        (worker_index < enabled).then_some(Priority::Deferred)
    }

    fn run(&self, worker_index: usize) {
        let (lock, wake) = &*self.queue;
        loop {
            let job = {
                let mut queue = lock.lock().unwrap();
                loop {
                    let next = self
                        .ceiling(worker_index)
                        .and_then(|ceiling| queue.next_job(ceiling));
                    if let Some(index) = next {
                        let job = queue.jobs.remove(index).unwrap();
                        queue.active[job.priority.index()] += 1;
                        break job;
                    }
                    queue = wake.wait(queue).unwrap();
                }
            };
            (job.work)(&job.cancel);
            lock.lock().unwrap().active[job.priority.index()] -= 1;
            wake.notify_all();
        }
    }
}

impl QueueState {
    /// Position of the next job a thread with this ceiling may start. Cancelled
    /// jobs are taken by anyone so they leave the queue at once. Deferred jobs
    /// additionally wait until no other live job is queued or running.
    fn next_job(&self, ceiling: Priority) -> Option<usize> {
        let deferred_blocked = self.active[..Priority::Deferred.index()].iter().sum::<usize>() > 0
            || self
                .jobs
                .iter()
                .any(|job| job.priority < Priority::Deferred && !job.cancel.is_cancelled());
        self.jobs.iter().position(|job| {
            job.cancel.is_cancelled()
                || (job.priority <= ceiling
                    && (job.priority != Priority::Deferred || !deferred_blocked))
        })
    }
}

fn insert_job(queue: &mut VecDeque<Job>, job: Job) {
    let index = queue
        .iter()
        .position(|queued| queued.priority > job.priority)
        .unwrap_or(queue.len());
    queue.insert(index, job);
}

#[cfg(test)]
mod tests {
    use super::{Priority, TaskPool};
    use std::sync::mpsc;
    use std::time::Duration;

    #[test]
    fn priorities_run_from_urgent_to_deferred() {
        let order = [
            Priority::Urgent,
            Priority::High,
            Priority::Preload,
            Priority::Normal,
            Priority::Background,
            Priority::Deferred,
        ];
        assert!(order.windows(2).all(|pair| pair[0] < pair[1]));
    }

    /// Occupies the only configured worker, then checks that `priority` work
    /// still runs immediately.
    fn runs_while_worker_is_busy(priority: Priority) -> bool {
        let pool = TaskPool::new();
        pool.set_worker_count(1);
        let (release, blocked) = mpsc::channel::<()>();
        let (started_tx, started) = mpsc::channel();
        pool.submit(Priority::Background, None, move |_| {
            started_tx.send(()).unwrap();
            let _ = blocked.recv();
        });
        started.recv_timeout(Duration::from_secs(5)).unwrap();

        let (done_tx, done) = mpsc::channel();
        pool.submit(priority, None, move |_| done_tx.send(()).unwrap());
        let finished = done.recv_timeout(Duration::from_secs(2)).is_ok();
        let _ = release.send(());
        finished
    }

    #[test]
    fn urgent_work_runs_while_every_worker_is_busy() {
        assert!(runs_while_worker_is_busy(Priority::Urgent));
    }

    #[test]
    fn preloads_run_while_bulk_work_occupies_every_worker() {
        assert!(runs_while_worker_is_busy(Priority::Preload));
    }

    #[test]
    fn bulk_work_does_not_use_the_reserved_lanes() {
        assert!(!runs_while_worker_is_busy(Priority::Background));
        assert!(!runs_while_worker_is_busy(Priority::Deferred));
    }
}

pub fn pool() -> &'static Arc<TaskPool> {
    static POOL: OnceLock<Arc<TaskPool>> = OnceLock::new();
    POOL.get_or_init(TaskPool::new)
}

pub async fn run<F, T>(priority: Priority, request_id: Option<u64>, work: F) -> Result<T, String>
where
    F: FnOnce(&CancelToken) -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    pool().submit(priority, request_id, move |cancel| {
        let result = if cancel.is_cancelled() {
            Err("cancelled".to_string())
        } else {
            work(cancel)
        };
        let _ = tx.send(result);
    });
    rx.await.map_err(|_| "task channel dropped".to_string())?
}
