import { fileURLToPath, URL } from "node:url"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url))
export default defineConfig({
  plugins: [react(), tailwind(), {
    name: "server-boundary",
    transform(source, id) {
      if (!id.includes("node_modules") && /^\s*["']use server["']/.test(source)) {
        throw new Error(`Server module imported into Nova Desktop: ${id}`)
      }
    },
  }],
  publicDir: "../web/public",
  resolve: { alias: [
    { find: "next/navigation", replacement: local("./src/adapters/navigation.ts") },
    { find: "next/image", replacement: local("./src/adapters/image.tsx") },
    { find: "@/lib/auth-client", replacement: local("./src/adapters/auth.ts") },
    { find: "@/modules/dashboard/actions/analytics", replacement: local("./src/adapters/actions.ts") },
    { find: "@/modules/dashboard/actions", replacement: local("./src/adapters/actions.ts") },
    { find: "@", replacement: local("../web") },
  ], dedupe: ["react", "react-dom", "@tanstack/react-query"] },
  define: { "process.env.NEXT_PUBLIC_TERMINAL_URL": JSON.stringify("https://supercode-terminal.vercel.app") },
  build: { target: "es2022", sourcemap: true },
})
