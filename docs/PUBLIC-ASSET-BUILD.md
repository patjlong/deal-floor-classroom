# Public asset build

Run `npm run build` to refresh `public/`. The package postinstall hook, both classroom launchers and `npm start` run the build. A pull with an unchanged package lock still refreshes the presentation on relaunch. A direct invocation of `host/mini-host.mjs` serves the assets already on disk.

The snapshot contains `assets/`, `play/`, `present/` and `shared/`, plus the installed GSAP and QRCode minified files in `assets/vendor/`. When the names and types match an existing output, the builder compares file contents. An unchanged build leaves every published file in place. The optional read-only Rust helper reuses two buffers for the whole comparison in one process. The first comparison compiles it locally with `rustc` when available. Subsequent comparisons reuse the executable for that source version, OS and architecture. A clean build skips compiler discovery. A missing compiler or failed compilation selects the Node comparator. Set `DEAL_FLOOR_BUILD_ENGINE=node` to select Node explicitly.

## Storage and recovery

A changed build copies a fresh tree into the private, ignored `.deal-floor-build/` directory. It checks a SHA-256 receipt covering paths, types and bytes against a fresh read of the inputs before publishing. The live directory and the transaction files must be on the same filesystem. The builder serializes concurrent invocations using an exclusive loopback port derived from the checkout's filesystem identity. Contention times out after 60 seconds.

The latest displaced tree lives at `.deal-floor-build/previous-public/`. Ordinary builds retain at most one rollback tree and use one additional staging tree during a change. Before recycling an older rollback, the builder verifies its contents against its generated receipt. It moves a legacy or modified rollback intact to a unique `preserved-*/public/` folder for the owner. These preserved trees can accumulate if someone repeatedly edits generated output.

Publishing uses two directory renames. An already-running host can briefly miss a request between them. If the process stops in that interval, the previous tree remains intact in the rollback slot and the next build restores it before reading inputs. Incomplete stages are discarded on retry. Build or relaunch before class when uninterrupted serving matters.

## Reproducing the checks

Run `node --test tests/public-snapshot-build.test.mjs` for disposable build, launch and recovery fixtures. To benchmark, use a checkout with the installed npm dependencies and a working Rust compiler. Pass the commit you want to compare, for example `node tools/public-snapshot-bench.mjs 11c78a3` for the original public build. The benchmark extracts that revision's inputs into temp, runs the original copier and both new paths via `npm run build`, and checks their complete outputs for byte equality. It includes process startup, compiler discovery, compilation when applicable, verification and publishing. It rotates the engine order over seven clean and seven unchanged samples.

### Windows measurement

All three outputs matched across 191 files and 31,963,561 bytes. The table gives elapsed milliseconds for the complete npm command on Windows x64 with Node 22.22.2 and rustc 1.99.0. Each column is the median of seven runs.

| Build path | Clean | Unchanged immediately after clean | Consecutive unchanged builds |
| --- | ---: | ---: | ---: |
| Original copier | 1,219 | 1,108 | 936 |
| Node fallback | 1,683 | 1,096 | 923 |
| Cached Rust comparison | 1,400 | 2,479 | 669 |

The first unchanged build that compiled Rust took 4,187 ms. On this laptop Rust had the lowest median on consecutive relaunches and the highest median immediately after a clean build. Both incremental paths avoided rewriting all 191 published files on an unchanged build. The two clean-build rows for the new builder exercise the same JavaScript code.
