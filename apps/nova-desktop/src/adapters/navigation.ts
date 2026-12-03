import { useSyncExternalStore } from "react"

const subscribe = (notify: () => void) => {
  window.addEventListener("popstate", notify)
  return () => window.removeEventListener("popstate", notify)
}
function navigate(path: string, replace = false) {
  const url = new URL(path, window.location.href)
  if (url.origin !== window.location.origin) throw new Error("Product navigation must stay in Nova")
  window.history[replace ? "replaceState" : "pushState"](null, "", url)
  window.dispatchEvent(new PopStateEvent("popstate"))
}
const router = {
  push: (path: string) => navigate(path),
  replace: (path: string) => navigate(path, true),
  refresh: () => window.dispatchEvent(new PopStateEvent("popstate")),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  prefetch: (_path: string) => {},
}
export const useRouter = () => router
export const usePathname = () => useSyncExternalStore(subscribe, () => window.location.pathname)
