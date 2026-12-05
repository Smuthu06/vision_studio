# tiny_http 0.12.0 – Vision Studio patch

Unchanged copy of tiny_http 0.12.0 (crates.io, MIT/Apache-2.0, see LICENSE-*) except
`src/util/task_pool.rs`, `TaskPool::spawn`.

**Problem.** `spawn` queued a task whenever at least one worker thread was waiting. A waiting
thread stays counted until it actually wakes up, so when several connections arrived at the same
moment, all of them were queued for the same single idle thread. That thread ran the first one –
a client connection, which keeps the thread while it is open (keep-alive, event streams) – and the
other connections were not served until some thread became free. In Vision Studio's web mode this
showed as one of four parallel requests (Frame Analysis queries) waiting until the live-data streams
closed (Stop), sometimes minutes.

**Fix.** Queue a task only while there are more waiting threads than queued tasks; otherwise start
a new thread for it.

Examples, benches and tests of the crate are not copied.
