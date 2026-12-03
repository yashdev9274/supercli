# Nova Desktop — development preview

Nova is a Tauri/Rust desktop coding workspace with a React frontend and an app-owned Bun service. It stays separate from Jarvis. Nova Web remains authoritative for hosted conversations, agents, automations, approvals, integrations, usage, and billing.

## Run from the checkout

```sh
bun install
bun run --cwd apps/nova-desktop tauri dev
```

Development needs Rust and Bun. Cloud features need the hosted desktop workspace, turn, feature, and approval routes and the existing local-workspace-binding migration. Deployment and live native UI verification were deferred by the user; they have not been performed during this implementation pass.

## Projects and local work

- Open a folder through the native picker. Access lasts for this service launch and can be revoked from the workspace panel. A remembered path or imported Swift preference never grants filesystem access.
- Initialize a non-Git folder explicitly, or select the current checkout or a new isolated worktree with a starting branch and optional new branch name. Worktrees require an existing commit. No initialization step makes an automatic first commit.
- Project-backed cloud turns share up to 4,000 readable paths and eight prompt-ranked text files, each at most 32,000 UTF-8 bytes. The workspace engine excludes Git-ignored files, `.env` secrets, symlinks, binary files and oversized sources. `.env.example` is intentionally readable. These source-packing protections apply to cloud project context; local Codex has a separate permission scope below.
- Browse files and queue up to eight creations, edits and deletions for one explicit diff review. Existing files are limited to 32,000 UTF-8 bytes; replacement text totals at most 24,000 bytes. Five-minute, single-use previews recheck exact file contents/modes and Git HEAD/branch/index before application, preserving staging. Ignored files, secrets, unsafe paths and linked files are rejected. An interrupted application blocks edits/publication until you inspect and explicitly keep the current files; it is never replayed automatically. No general terminal is exposed.
- Review commit/push/PR publication before confirming it. Existing staging blocks publication. Only selected files enter the commit; previews recheck Git state, contents and targets. Publication uses `origin`; PR creation requires GitHub CLI authentication. An uncertain result is not retried automatically.
- Reopen the original root after service restart. Missing or changed bindings block the turn. The health monitor clears stale project grants after a service replacement.

### Local Codex tasks

The workspace panel can discover models and run a real read-only task through an installed, signed-in Codex CLI. The native confirmation names the model, workspace and task. **Codex's read-only sandbox can read device files beyond the project.** It is a distinct opt-in from bounded cloud source sharing. Writes and escalation requests are denied, network access for sandboxed commands is disabled, and MCP servers are disabled. Local Codex uses its existing ChatGPT login; Nova neither imports nor signs out that account. Conversations are ephemeral in Codex and their bounded output is recorded in Nova's local journal.

Execution is absent from GraphQL: Rust must approve a single-use, account-bound preview through a native dialog before the local endpoint starts it. Task results and tool status appear in the conversation. Stopping a local task requests termination of its dedicated process; cross-platform descendant-process shutdown still needs live validation. **Stop viewing** on cloud turns only stops observation; the hosted run may continue.

## Accounts and preferences

Desktop device-login credentials are stored by Rust in the macOS Keychain or Windows Credential Store. Credentials move between Rust and the local service over private bootstrap/native requests and never return through GraphQL. Nova no longer automatically borrows the CLI token. Settings → Profile offers an explicit CLI import; signing out of an imported login preserves the original CLI session.

Sign-out removes local credentials and project grants, stops local agents/observation, and attempts to revoke the current desktop-owned session through the terminal server's new `/api/desktop/session/revoke` route. Failed or undeployed revocation is shown as unconfirmed. Expired credentials require sign-in again; refresh-token rotation is not implemented.

General/Appearance settings persist the default cloud model, chat text size, Enter-to-send and reduced-motion preference on this device. macOS can preview importing the old Supercode Desktop `selectedModel` preference if it is one of Nova's supported cloud models. Apply explicitly, or undo the last import. A versioned backup and stale-preference checks prevent rollback from overwriting subsequent edits. Credentials, conversations, folder bookmarks, permission approvals and OpenCode profiles are preserved in the original app and are not imported.

## Features

Desktop data pages read real hosted agents, automations, pull requests, connections, activity, usage and billing. Agents can be created or archived. Weekly automations are created paused, run as the authenticated user, and can be enabled or paused after confirmation. Existing weekly schedules can be edited and active automations can be run manually. Pull request details include bounded, read-only file diffs. Connection OAuth controls, provider credential management, document attachments and other Web features still need parity work. An unavailable route is shown as an error rather than an empty successful page.

The composer supports Chat, Plan and project-bound Agent mode through the hosted turn engine. Agent file proposals require an explicit workspace preview and review before application. Users can attach selected text files and images and choose enabled hosted providers and models; credentials remain on the server. These features require the updated hosted desktop routes to be deployed. Provider connections are managed in Nova Web.

## Recovery and storage

Run observations have stable event IDs/cursors and versioned snapshots in `~/.nova/desktop/runs`. Delivered cursors are saved before acknowledgement; completion is saved without resubmitting a request. The frontend reconnects to the same cursor with backoff. Local completion/cancellation waits for owned process shutdown; an unconfirmed shutdown stays explicit across restart. Cloud Stop viewing stops observation and does not cancel hosted work. Awaiting-input observations remain distinct from completed tasks. After restart, unfinished observations become interrupted and uncertain hosted work is never replayed.

Journals retain at most 50 runs for seven days during active use. They contain prompt/reply text, use private file permissions, and are not encrypted by Nova. Version 2 journals belong to a verified issuer/user identity cached privately with the credential, so the same account can recover them after token rotation. Another account cannot read or stop them. Legacy token-owned journals migrate only with the exact original token and verified identity. Hosted conversation history remains authoritative. Preferences and an optional import backup live beside the journal; workspace manifests live in `~/.nova/worktrees`. Project grants and actionable review approvals are per-launch. Private patch snapshots in the workspace registry expire after five minutes and are pruned on subsequent previews, with at most 100 retained snapshots. Active interrupted-apply records remain until acknowledged. Filesystem application is not crash-atomic.

The native host monitors child health, restarts dead children on a later request, applies startup backoff, and prevents duplicate desktop instances. The private parent pipe stays open; its closure stops the service. Graceful shutdown interrupts observations/local agents before closing connections, with a bounded native kill fallback. Multiple-instance UI behavior, hard crashes and forced termination still need platform walkthroughs.

## Build a preview

```sh
bun run --cwd apps/nova-desktop package
```

The separate bundle config enables bundling and embeds `nova-service` plus the pinned computer-control runtime; the default config stays convenient for checkout development. The build compiles a standalone Bun executable without runtime `.env`, Bun config, package or TypeScript config autoloading. The release host launches the sibling executable and needs neither a checkout nor globally installed Bun.

The package command and CI provision Cua Driver 0.62.1 from checksum-pinned upstream release archives into generated app resources. Both Mac architectures use the universal binary. Nova launches it in direct embedded mode, so neither a global driver nor CuaDriver.app is required. macOS still requires Nova’s Accessibility permission for computer use. For checkout development, run `bun run --cwd apps/nova-desktop computer:provision` once. `NOVA_CUA_ARCHIVE` can supply an offline archive (the same checksum is required); `APPLE_SIGNING_IDENTITY` signs the Mac runtime, with ad-hoc signing for previews.

Standalone sidecar builds require Bun 1.4.5 or newer; CI pins 1.4.5. The root workspace package-manager declaration is preserved.

The build script accepts `aarch64-apple-darwin`, `x86_64-apple-darwin`, or `x86_64-pc-windows-msvc`. macOS arm64 compilation, standalone service smoke tests, and `.app` bundling have been exercised locally. The new CI matrix covers native builds for all three targets; CI and Windows execution have not yet been run. Git is still required for project operations; GitHub CLI and Codex are optional prerequisites for their respective features.

The output is an unsigned development preview. Signing, notarization, signed updates, clean-machine installation, Windows verification, and rollout approval remain release gates. No release was published.

## Verification

```sh
bun run --cwd apps/nova-desktop build
bun run --cwd packages/nova typecheck
bun run --cwd packages/nova-runtime typecheck
bun run --cwd apps/web typecheck
bun run --cwd apps/supercode-cli/server typecheck
bun test apps/supercode-cli/server/src/nova/desktop-*.test.ts packages/nova/desktop.test.ts
bun test apps/supercode-cli/server/src/nova/local-codex.test.ts apps/supercode-cli/server/src/nova/workspaces/git.test.ts apps/supercode-cli/server/src/nova/workspaces/patch.test.ts
cd apps/nova-desktop/src-tauri
cargo fmt --check
cargo test --locked --offline
```

Loopback tests need local port access. Tests use temporary repositories and injected hosted/agent dependencies; they do not create real hosted agents or automations, use production credentials, or migrate a database. Native credential storage and confirmation dialogs require the deferred interactive walkthrough.

## Web account permission flow

Choose **Connect this Mac** in Nova web computer-use settings. The `nova-computer` app link opens a native approval dialog identifying the requesting web account. Approving links computer use to that account without switching the desktop login, then asks macOS for Nova’s Accessibility permission. Browser-only installation cannot provide OS control; the updated Nova desktop app must be installed and running. The hosted window also routes these connection URLs to the native dialog without granting remote IPC access.

The deep-link plugin registers the scheme in packaged apps. Native parsing accepts only one random connection code, never an arbitrary server URL. Windows registers configured schemes at startup. On macOS, install the packaged `.app` to register its URL scheme with Launch Services. Stop suspends actions; **Disconnect computer** revokes the web account’s device access. Keys for an approved link persist privately and remain separate from the desktop login.
