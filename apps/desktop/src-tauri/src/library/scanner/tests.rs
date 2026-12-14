use super::*;

fn job(kind: ScanKind, root_id: &str) -> ScanJob {
    ScanJob {
        job_id: 1,
        kind,
        root_id: root_id.into(),
        folder_key: root_id.into(),
        name: root_id.into(),
        root_path: PathBuf::from(root_id),
        root_generation: 0,
        job_generation: 0,
        root_revision: 0,
        recursive: false,
        prune_missing: false,
    }
}

#[test]
fn interactive_scans_do_not_wait_for_running_folder_checks() {
    for kind in [ScanKind::FolderTree, ScanKind::FolderImages] {
        let mut queue = ScanQueue::default();
        queue.active[1] = Some(job(ScanKind::FolderCheck, "root"));
        queue.worker_running[1] = true;
        queue.jobs.push_back(job(ScanKind::FolderCheck, "other"));
        queue.jobs.push_back(job(kind, "root"));

        assert_eq!(queue.next_index(0), Some(1));
    }
}

#[test]
fn folder_checks_wait_for_pending_and_running_scans_of_the_same_root() {
    let mut queue = ScanQueue::default();
    queue.jobs.push_back(job(ScanKind::FolderCheck, "root"));
    queue.jobs.push_back(job(ScanKind::FolderTree, "root"));
    assert_eq!(queue.next_index(1), None);

    queue.active[0] = queue.jobs.pop_back();
    assert_eq!(queue.next_index(1), None);

    queue.active[0] = None;
    assert_eq!(queue.next_index(1), Some(0));
}

#[test]
fn overtaken_checks_cannot_overwrite_interactive_scan_results() {
    let mut queue = ScanQueue::default();
    let mut check = job(ScanKind::FolderCheck, "root");
    assert!(is_current_in_queue(&queue, &check));

    increment(&mut queue.root_revisions, "root");
    assert!(!is_current_in_queue(&queue, &check));
    assert!(is_current_generation(&queue, &check));
    assert!(is_current_in_queue(&queue, &job(ScanKind::FolderImages, "root")));

    check.root_revision = 1;
    assert!(is_current_in_queue(&queue, &check));

    increment(&mut queue.root_generations, "root");
    assert!(!is_current_generation(&queue, &check));
}
