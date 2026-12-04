"use client"

import { memo, useEffect, useRef } from "react"

import { BACKGROUND_DEFAULTS, type ChatAppearance } from "../chat-appearance"

const GLYPHS = " .,:;+=xX#%@"

/** Samples a bundled image into a bounded grid; redraws only when the image or viewport changes. */
export const AsciiBackground = memo(function AsciiBackground({
  color = "#a3aaa7",
  image = "/nova/ascii-night.webp",
  appearance,
}: { color?: string; image?: string; appearance?: ChatAppearance }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoBackground = (appearance?.effect ?? BACKGROUND_DEFAULTS.effect) === "video"

  useEffect(() => {
    if (!videoBackground) return
    const video = videoRef.current
    if (!video) return
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    function updatePlayback() {
      if (!video) return
      if (motion.matches || document.hidden) video.pause()
      else void video.play().catch(() => {})
    }
    updatePlayback()
    motion.addEventListener("change", updatePlayback)
    document.addEventListener("visibilitychange", updatePlayback)
    return () => { video.pause(); motion.removeEventListener("change", updatePlayback); document.removeEventListener("visibilitychange", updatePlayback) }
  }, [videoBackground])

  useEffect(() => {
    if (videoBackground) return
    const canvas = canvasRef.current
    const context = canvas?.getContext("2d")
    if (!canvas || !context) return
    const sample = document.createElement("canvas")
    const sampler = sample.getContext("2d", { willReadFrequently: true })
    if (!sampler) return
    const source = new Image()
    let width = 0
    let height = 0
    let disposed = false

    function draw() {
      if (!width || !height || !source.naturalWidth || !source.naturalHeight || !context || !sampler || !canvas) return
      if (appearance?.effect === "image") {
        const scale = Math.max(width / source.naturalWidth, height / source.naturalHeight)
        const imageWidth = source.naturalWidth * scale
        const imageHeight = source.naturalHeight * scale
        context.clearRect(0, 0, width, height)
        context.drawImage(source, (width - imageWidth) / 2, (height - imageHeight) / 2, imageWidth, imageHeight)
        return
      }
      const cell = Math.max(7, width / 180, height / 110)
      const columns = Math.max(1, Math.ceil(width / cell))
      const rows = Math.max(1, Math.ceil(height / (cell * 1.15)))
      sample.width = columns
      sample.height = rows
      const scale = Math.max(columns / source.naturalWidth, rows / source.naturalHeight)
      const imageWidth = source.naturalWidth * scale
      const imageHeight = source.naturalHeight * scale
      sampler.drawImage(source, (columns - imageWidth) / 2, (rows - imageHeight) / 2, imageWidth, imageHeight)
      const pixels = sampler.getImageData(0, 0, columns, rows).data
      context.clearRect(0, 0, width, height)
      context.font = `${cell * 1.05}px ui-monospace, SFMono-Regular, Menlo, monospace`
      context.textAlign = "center"
      context.textBaseline = "middle"
      const tint = /^#[0-9a-f]{6}$/i.test(color) ? [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16)) : [163, 170, 167]
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const i = (y * columns + x) * 4
          const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2]
          const luminance = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255
          const glyph = GLYPHS[Math.min(GLYPHS.length - 1, Math.floor(luminance * GLYPHS.length))]
          if (glyph === " ") continue
          const nx = (x / columns - 0.5) * 2
          const ny = (y / rows - 0.5) * 2
          const centerFade = 1 - 0.45 * Math.exp(-(nx * nx * 4 + (ny + 0.05) ** 2 * 6))
          context.globalAlpha = (0.3 + luminance * 0.45) * centerFade
          context.fillStyle = `rgb(${Math.round(red * 0.8 + tint[0] * 0.2)}, ${Math.round(green * 0.8 + tint[1] * 0.2)}, ${Math.round(blue * 0.8 + tint[2] * 0.2)})`
          context.fillText(glyph, (x + 0.5) * cell, (y + 0.5) * cell * 1.15)
        }
      }
      context.globalAlpha = 1
    }

    source.onload = () => { if (!disposed) draw() }
    source.onerror = () => { if (!disposed) { context.fillStyle = color; context.globalAlpha = 0.1; context.fillText("·", width / 2, height / 2); context.globalAlpha = 1 } }
    source.src = image
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return
      width = entry.contentRect.width
      height = entry.contentRect.height
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      draw()
    })
    resize.observe(canvas)
    return () => { disposed = true; source.onload = null; source.onerror = null; resize.disconnect() }
  }, [color, image, appearance?.effect, videoBackground])

  const background = appearance?.background ?? "#0e0e10"
  const fade = appearance?.bottomFade ?? BACKGROUND_DEFAULTS.bottomFade
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 select-none overflow-hidden">
    {videoBackground ? <video ref={videoRef} src="/nova/site-bg.mp4" poster="/nova/site-bg-poster.jpg" muted loop playsInline preload="metadata" tabIndex={-1} className="block h-full w-full object-cover" style={{ opacity: (appearance?.imageOpacity ?? BACKGROUND_DEFAULTS.imageOpacity) / 100, filter: `brightness(${appearance?.brightness ?? BACKGROUND_DEFAULTS.brightness}%) blur(${appearance?.blur ?? BACKGROUND_DEFAULTS.blur}px)`, backgroundImage: "url(/nova/site-bg-poster.jpg)", backgroundSize: "cover", backgroundPosition: "center" }} /> : <canvas ref={canvasRef} className="block h-full w-full" style={{ opacity: (appearance?.imageOpacity ?? BACKGROUND_DEFAULTS.imageOpacity) / 100, filter: `brightness(${appearance?.brightness ?? BACKGROUND_DEFAULTS.brightness}%) blur(${appearance?.blur ?? BACKGROUND_DEFAULTS.blur}px)` }} />}
    <div className="absolute inset-0" style={{ backgroundColor: background, opacity: (appearance?.overlayOpacity ?? BACKGROUND_DEFAULTS.overlayOpacity) / 100 }} />
    {fade > 0 && <div className="absolute inset-0" style={{ background: `linear-gradient(to bottom, transparent ${100 - fade}%, ${background} 100%)` }} />}
  </div>
})
