import { runDesktopService } from "./desktop-bootstrap"

await runDesktopService().catch(() => {
  process.stderr.write("Nova service startup failed\n")
  process.exitCode = 1
})
