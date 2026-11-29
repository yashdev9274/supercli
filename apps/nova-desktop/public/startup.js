window.addEventListener("error", (event) => {
  const root = document.getElementById("root")
  if (root && root.textContent === "Loading Nova…") root.textContent = `Nova could not start: ${event.message || "A required resource failed to load."}`
}, true)
window.addEventListener("unhandledrejection", (event) => {
  const root = document.getElementById("root")
  if (root && root.textContent === "Loading Nova…") root.textContent = `Nova could not start: ${String(event.reason)}`
})
