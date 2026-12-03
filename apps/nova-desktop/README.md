# Nova Desktop

Local Tauri v2 implementation of Nova Web. **Full product parity is not verified and this is not a completed release.** The latest local sign-in callback fix passes boundary tests but still needs a real browser-to-desktop test. No hosted authentication deployment is required by the current design. Hosted services remain unchanged, as requested.

The desktop bundles the actual Nova Web components and styles. Next APIs, account data, billing, integrations, and agent admission stay hosted. A compiled Bun gateway retains signed web/harness cookies in the OS keyring and forwards the existing API streams. The CLI workspace engine, computer device worker, and local Codex companion execute locally. See [architecture](docs/ARCHITECTURE.md), [parity inventory](docs/PARITY.md), and [validation](docs/VALIDATION.md).

From the monorepo root:

```sh
bun install
bun run --cwd apps/nova-desktop dev
```

Requires Rust, Xcode command-line tools on macOS, and Cua Driver 0.62.1 at build time. Set `NOVA_CUA_DRIVER=/absolute/path/to/cua-driver` if it is not at `~/.local/bin/cua-driver`. Codex 0.173.0 is pinned in the workspace and copied with its vendor resources. The packaged application includes these runtimes and does not need Bun, Node, Codex, Cua, or a development checkout installed. Local Git operations require system Git; PR publishing uses the existing companion's `gh` authentication.

`dev` builds the frontend and sidecar, then runs the native Rust development app. For frontend iteration in another terminal, use `bun run --cwd apps/nova-desktop watch:frontend`, then reload Nova with Cmd+R. Both development and packaged builds use `http://127.0.0.1:47831`; close the other instance first. Native instance activation focuses an already-running application.

Production packaging:

```sh
bun run --cwd apps/nova-desktop package
```

Packaging runs Tauri in CI mode so DMG creation does not drive Finder.

macOS arm64 outputs:

- `apps/nova-desktop/src-tauri/target/release/bundle/macos/Nova.app`
- `apps/nova-desktop/src-tauri/target/release/bundle/dmg/Nova_0.2.0_aarch64.dmg`

Builds use an ad-hoc signature. Developer ID distribution and notarization are not configured. Windows/Linux packaging has not been validated.

Verification:

```sh
bun run --cwd apps/nova-desktop typecheck
bun run --cwd apps/nova-desktop test
cargo check --manifest-path apps/nova-desktop/src-tauri/Cargo.toml
cargo test --manifest-path apps/nova-desktop/src-tauri/Cargo.toml
bun apps/nova-desktop/scripts/smoke-sidecar.ts \
  apps/nova-desktop/src-tauri/target/release/bundle/macos/Nova.app/Contents/MacOS/nova-service \
  apps/nova-desktop/src-tauri/target/release/bundle/macos/Nova.app/Contents/Resources/ui \
  apps/nova-desktop/src-tauri/target/release/bundle/macos/Nova.app/Contents/Resources/native/codex/bin/codex
```

The packaged smoke test uses a temporary home and Git repository. It verifies real worktree isolation and the bundled Codex RPC account boundary, without signing into a real provider or publishing anything.

## Sign-in handoff

Nova Web sends users to the CLI client's existing GitHub sign-in page. Desktop starts a temporary loopback listener at one of the already-supported Nova local origins (`http://nova.localhost:3003`, falling back to port 3000). A short-lived HttpOnly browser cookie binds the returned one-time token to the pending desktop sign-in attempt. The gateway redeems it through Nova Web's existing `/api/auth/cli/callback`, keeping signed web and harness cookies out of the frontend.

This uses the existing deployed sign-in page and does not require the previously proposed hosted callback/capability changes. The real browser handoff and transition into Nova's main workspace remain unverified after this latest fix.

The new Nova `/api/nova/client-actions` route also needs deployment for the five server actions used by connected repositories and pull-request screens. It calls the existing authenticated functions; it does not introduce separate review business logic.

Service logs: `~/Library/Logs/ai.supercode.nova/service.log` on macOS. Native folder grants must be re-established after restart. Sessions and user preferences retain their existing hosted and local persistence. Live authentication, a real agent turn, cancellation, approvals, restart recovery, computer permissions, external integrations, and authenticated visual comparisons remain release gates, listed individually in the parity checklist.
