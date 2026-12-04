# Nova Desktop

Local Tauri v2 implementation of Nova Web. **Full product parity is not verified and this is not a completed release.** The latest local sign-in callback fix passes boundary tests but still needs a real browser-to-desktop test. No hosted authentication deployment is required by the current design. Hosted services remain unchanged, as requested.

The desktop bundles the actual Nova Web components and styles. Next APIs, account data, billing, integrations, and agent admission stay hosted. A compiled Bun gateway retains signed web/harness cookies in the OS keyring and forwards the existing API streams. The CLI workspace engine, computer device worker, and local Codex companion execute locally. See [architecture](docs/ARCHITECTURE.md), [parity inventory](docs/PARITY.md), and [validation](docs/VALIDATION.md).

From the monorepo root:

```sh
bun install
bun run --cwd apps/nova-desktop dev
```

Requires Rust, Xcode command-line tools on macOS, and Cua Driver 0.62.1 at build time. Set `NOVA_CUA_DRIVER=/absolute/path/to/cua-driver` if it is not at `~/.local/bin/cua-driver`. Codex 0.173.0 is pinned in the workspace and copied with its vendor resources. The packaged application includes these runtimes and does not need Bun, Node, Codex, Cua, or a development checkout installed. Local Git operations require system Git; PR publishing uses the existing companion's `gh` authentication.

`dev` builds the frontend and sidecar, then runs the local native app under Tauri’s development process in your terminal. `dev:signed` builds and launches a certificate-signed debug Nova.app on macOS for privacy permission testing; it uses APPLE_SIGNING_IDENTITY, or the single installed Apple Development identity. Quit the running Nova instance before switching modes. For frontend iteration in another terminal, use `bun run --cwd apps/nova-desktop watch:frontend`, then reload Nova with Cmd+R. Both development and packaged builds use `http://127.0.0.1:47831`; close the other instance first. Native instance activation focuses an already-running application.

Production packaging:

```sh
bun run --cwd apps/nova-desktop package
```

Packaging signs Nova, its helpers, and the native Install Nova.app using APPLE_SIGNING_IDENTITY (or the single installed Apple Development identity). The DMG contains Install Nova.app: open it to see the responsive video installer, then choose Install Nova. The installer defaults to /Applications, supports another location, and asks before replacing an existing app. It validates signatures before replacing the old copy. Finder itself does not display the video; mounting a DMG cannot automatically launch an executable.

macOS arm64 outputs:

- `apps/nova-desktop/src-tauri/target/release/bundle/macos/Nova.app`
- `apps/nova-desktop/src-tauri/target/release/bundle/dmg/Nova_0.2.0_aarch64.dmg`

The package command uses certificate signing; direct Tauri builds still default to ad-hoc signing. Public distribution requires a Developer ID Application identity and Apple notarization credentials; Apple Development builds are for testing. Notarization is not configured on this machine. Windows/Linux packaging has not been validated.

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

## Computer use

For macOS permission testing, use `bun run --cwd apps/nova-desktop dev:signed`. This launches a certificate-signed bundle. The bare development executable can inherit the launching terminal’s privacy identity, and ad-hoc builds can invalidate grants when rebuilt. After switching from an old ad-hoc build, grant access to the signed Nova.app once; subsequent builds signed with the same certificate retain that identity.

Open **Settings → Computer use** in Nova Desktop. The **This Mac** card checks account registration, Accessibility, and Screen Recording using the bundled driver. No companion installation, pairing code, or project folder is required. Run the bundled **Nova.app**, then use **Request access** to register Nova in macOS’s permission lists and grant the required permissions, then **Refresh checks**. macOS may require you to quit and reopen Nova after changing permissions.

Choose **Enable computer use** to allow control, then send `/computer-use <task>` in chat. Computer tasks use Nova’s Supercode harness even when a local coding agent is selected. Accessibility is required for reading controls, clicking, and typing; Screen Recording is required for captures. Checking permissions does not enable control or grant permissions. The local service reports registration failures directly, including an unavailable hosted computer API.

## Local Cursor Agent

Nova detects an existing `cursor-agent` installation from PATH, `~/.local/bin`, or `~/.cursor/bin`. The Cursor editor's `cursor` launcher alone is not the agent CLI. Install the Cursor CLI separately if needed and run `cursor-agent login` in a terminal. Nova delegates authentication to the CLI without copying its credential files or requiring a Cursor Cloud API key.

In **Settings → Models → Your connections**, click **Refresh local agents**, then enable **Cursor Agent · Local**. Enabling a provider never opens a folder picker or requires a Codex login. If Cursor rejects requests with an authentication error, use **Sign in to Cursor** in the connections list to reauthorize the CLI in your browser. Select **Local agents → Cursor Agent · CLI default** in the chat model picker. Requests use the selected project workspace when available, or Nova’s own `~/.nova/local-agent-workspace` folder for chat without a project. Requests use Cursor's configured default model and tool permissions, including file edits and commands when allowed. Nova does not force-approve tools. Cursor account limits still apply; sign-in, permission and usage failures appear in chat. Stop cancels the running CLI process. Local conversation history is held in memory and is lost on reload.

## Sign-in handoff

Nova Web sends users to the CLI client's existing GitHub sign-in page. Desktop starts a temporary loopback listener at one of the already-supported Nova local origins (`http://nova.localhost:3003`, falling back to port 3000). A short-lived HttpOnly browser cookie binds the returned one-time token to the pending desktop sign-in attempt. The gateway redeems it through Nova Web's existing `/api/auth/cli/callback`, keeping signed web and harness cookies out of the frontend.

This uses the existing deployed sign-in page and does not require the previously proposed hosted callback/capability changes. The real browser handoff and transition into Nova's main workspace remain unverified after this latest fix.

The new Nova `/api/nova/client-actions` route also needs deployment for the five server actions used by connected repositories and pull-request screens. It calls the existing authenticated functions; it does not introduce separate review business logic.

Service logs: `~/Library/Logs/ai.supercode.nova/service.log` on macOS. Native folder grants must be re-established after restart. Sessions and user preferences retain their existing hosted and local persistence. Live authentication, a real agent turn, cancellation, approvals, restart recovery, computer permissions, external integrations, and authenticated visual comparisons remain release gates, listed individually in the parity checklist.

## Background media

Nova Web and Desktop share `/nova/site-bg.mp4`, an optimized 1080p copy of the supplied video, with `/nova/site-bg-poster.jpg` as fallback. Playback pauses when the page is hidden or reduced motion is enabled. Appearance settings retain ASCII and original-image modes. The DMG contains Install Nova.app, which uses the same video and poster in its resizable native window.

To regenerate the media from the original clip, run `bun apps/nova-desktop/scripts/prepare-background.ts /path/to/site-bg.mp4`. The conversion removes the original clip’s black matte before producing the responsive cover video and poster. The custom installer uses an AVPlayerLayer with resizeAspectFill, updates its frame on every layout pass, and displays the poster when Reduce Motion is enabled. It supports windows from 640 × 460 upward. The still image remains available for direct Tauri DMG builds, but the package command uses the custom installer instead.

Installer checks (macOS):

```sh
swiftc -module-cache-path /tmp/nova-installer-swift-cache apps/nova-desktop/installer/Installation.swift apps/nova-desktop/installer/tests/main.swift -o /tmp/nova-installer-tests
/tmp/nova-installer-tests
```

These tests install signed fixture apps into a temporary folder and verify approved replacement, refusal without approval, signature failures, and cleanup. They never modify /Applications.
