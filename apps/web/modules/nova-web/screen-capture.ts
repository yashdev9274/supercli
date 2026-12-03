import { novaClientPlatform } from "@super/nova/client-platform"

export async function captureScreen(): Promise<File> {
  const native = novaClientPlatform()?.captureScreen
  if (native) return native()
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen capture is unavailable in this browser")
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
  const video = document.createElement("video")
  try {
    video.srcObject = stream
    video.muted = true
    await video.play()
    if (!video.videoWidth || !video.videoHeight) throw new Error("The selected screen is unavailable")
    const canvas = document.createElement("canvas")
    const scale = Math.min(1, 1920 / video.videoWidth, 1920 / video.videoHeight)
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Could not capture the selected screen")
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (!blob) throw new Error("Could not capture the selected screen")
    return new File([blob], "screen-capture.jpg", { type: "image/jpeg" })
  } finally {
    video.srcObject = null
    stream.getTracks().forEach((track) => track.stop())
  }
}
