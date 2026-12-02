# Contributing to Supercode

Thanks for helping improve Supercode. This repository contains several applications and shared packages; contributions to documentation, tests, accessibility, reliability, and all application areas are welcome.

## Before you start

- Small bug fixes, documentation, and focused maintenance changes are welcome directly as pull requests.
- For a new application or provider, a large feature, an architectural change, a new service dependency, or a breaking change, open an issue first and agree on the approach with a maintainer before investing in implementation.
- Search existing issues and pull requests for related work. Describe what you plan to do so others can coordinate with you. Do not include secrets or personal data in reports.
- Report vulnerabilities privately using [the security policy](.github/SECURITY.md). Follow the [code of conduct](.github/CODE_OF_CONDUCT.md).

## Setup

The root pins Bun 1.2.21 in `package.json` and `.bun-version`; `.node-version` specifies Node 22. Some applications have additional requirements: check their own README and CI workflow. In particular, Nova Desktop's preview workflow currently uses Bun 1.4.5, and Nova Agent documents Node 24 or newer. Native macOS applications require Xcode.

For dashboard development:

```bash
git clone https://github.com/yashdev9274/supercli.git
cd supercli
bun install
bun run db:generate:all
cp apps/web/.env.example apps/web/.env.local
# Set DATABASE_URL and the authentication settings in apps/web/.env.local.
docker compose up -d
bun run db:migrate
bun run dev:web
```

The dashboard runs at http://localhost:3003. Docker supplies local PostgreSQL; an existing PostgreSQL instance also works. Configure GitHub OAuth and other credentials only for the features you need. The web development command also runs generation and migration. Never commit `.env.local` or real credentials.

The postinstall script attempts to generate database clients but logs failures as warnings. Run `bun run db:generate:all` explicitly after installation and after schema changes so failures are visible. Dashboard migrations use the web environment; for terminal migrations configure `DATABASE_URL_TERMINAL` and run `bun run --cwd packages/db-terminal db:migrate`.

## Find your application

Commands are run from the repository root. The table identifies directories in this checkout, not a promise that every application is production-ready. Consult the linked README or package scripts for prerequisites and current limitations.

| Area | Directory | Start or build | Focused checks / details |
| --- | --- | --- | --- |
| Dashboard and Nova Web | `apps/web` | `bun run dev:web` | `bun run --cwd apps/web typecheck`; `bun run --cwd apps/web lint` |
| CLI agent and server | `apps/supercode-cli/server` | `bun run supercode` or `bun run dev:terminal-server` | `bun test path/to/file.test.ts`; [server README](apps/supercode-cli/server/README.md) |
| Terminal web client | `apps/supercode-cli/client` | `bun run dev:terminal` | `bun run --cwd apps/supercode-cli/client typecheck`; [client README](apps/supercode-cli/client/README.md) |
| Nova Desktop | `apps/nova-desktop` | `bun run --cwd apps/nova-desktop tauri dev` | [Desktop README](apps/nova-desktop/README.md); desktop preview CI includes native and sidecar checks |
| Supercode Desktop | `apps/supercode-desktop` | Generate the Xcode project as described in its README | [Desktop README](apps/supercode-desktop/README.md); macOS/Xcode required |
| Jarvis | `apps/jarvis` | Build the Jarvis Xcode scheme | [Jarvis README](apps/jarvis/ReadMe.md); macOS/Xcode required |
| Nova Agent | `apps/nova-agent` | `bun run --cwd apps/nova-agent dev` | `bun run --cwd apps/nova-agent test`; [agent README](apps/nova-agent/README.md) |
| API | `apps/api` | `bun run dev:api` | `bun run --cwd apps/api typecheck` |
| Docs site | `apps/docs` | `bun run dev:docs` | `bun run --cwd apps/docs typecheck` |
| Marketplace | `apps/marketplace` | `bun run dev:marketplace` | `bun run --cwd apps/marketplace typecheck`; [README](apps/marketplace/README.md) |
| Superdesign | `apps/superdesign` | `bun run dev:superdesign` | `bun run --cwd apps/superdesign typecheck` |

`packages/` contains shared code: agent, provider, Codex and Nova runtimes; auth, billing, secrets and WhatsApp integrations; dashboard, design and UI components; SDKs and skills; and the `db`, `db-terminal` and `superdesign-db` database packages. Check each package's `package.json` and README where present before changing its public interface. Changes to shared packages can affect several applications.

## Checks

```bash
bun run db:generate:all       # generate the dashboard and terminal Prisma clients
bun test path/to/file.test.ts # focused Bun test
bun run lint                 # workspace lint scripts
bun run typecheck            # workspace typecheck scripts
bun test                     # root Bun test discovery
```

`bun run check` runs lint, typecheck and root Bun test discovery sequentially. CI runs these as separate jobs and explicitly generates both Prisma clients. Turbo runs scripts only where workspaces define them; some lint and typecheck scripts are currently placeholders. Passing these commands therefore does not mean every application, native target, or integration was checked. Run the relevant application-specific checks as well, and state any limitations in the PR. Desktop workflows run additional platform-specific checks.

When modifying `packages/db/prisma/schema.prisma` or `packages/db-terminal/prisma/schema.prisma`, create and review the appropriate migration and regenerate the corresponding client. Do not run a migration against a database you do not intend to change.

## Pull requests

1. Create a descriptive branch, for example `fix/terminal-auth` or `docs/desktop-setup`.
2. Keep the change focused. Add tests for meaningful behavior and update documentation when the workflow or interface changes.
3. Run the relevant checks. In the PR, list the actual commands and results and explain any checks you could not run.
4. Link the issue or discussion, describe the problem and solution, and include before/after screenshots for UI changes or a short recording when interaction or motion matters.
5. Respond to review feedback. Maintainers may ask to narrow a change, request more evidence, or close work that does not fit the project's direction; an early issue helps avoid wasted effort.

Use the existing code style and conventions in the area you change. Conventional commits such as `fix(cli): handle expired sessions` are encouraged. Do not commit generated secrets or unrelated changes.

## Maintainers

See [the maintainer playbook](.github/MAINTAINING.md) for triage, review, ownership, CI and release practices. For help, use an existing issue or [Discussions](https://github.com/yashdev9274/supercli/discussions).
