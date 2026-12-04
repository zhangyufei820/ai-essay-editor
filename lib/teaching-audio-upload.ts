// Inline audio is base64 encoded. Leave room below the provider's 20 MB request limit.
export const TEACHING_AUDIO_MAX_BYTES = 14 * 1024 * 1024

const AUDIO_FORMATS: Record<string, { mime: string; aliases: string[] }> = {
  ".mp3": { mime: "audio/mpeg", aliases: ["audio/mp3", "audio/x-mp3"] },
  ".mpga": { mime: "audio/mpeg", aliases: ["audio/mpga"] },
  ".m4a": { mime: "audio/mp4", aliases: ["audio/m4a", "audio/x-m4a"] },
  ".wav": { mime: "audio/wav", aliases: ["audio/x-wav", "audio/wave", "audio/vnd.wave"] },
  ".webm": { mime: "audio/webm", aliases: ["video/webm"] },
  ".ogg": { mime: "audio/ogg", aliases: ["application/ogg"] },
}

export const TEACHING_AUDIO_FILE_ACCEPT = Object.keys(AUDIO_FORMATS).join(",")

export function getTeachingAudioUploadMime(file: Pick<File, "name" | "type">): string | null {
  const suffix = file.name.lastIndexOf(".")
  if (suffix < 1) return null
  const extension = file.name.slice(suffix).toLowerCase()
  const format = AUDIO_FORMATS[extension]
  if (!format) return null

  const type = file.type.split(";", 1)[0].trim().toLowerCase()
  return !type || type === "application/octet-stream" || type === format.mime || format.aliases.includes(type)
    ? format.mime
    : null
}

export function isTeachingAudioUpload(file: Pick<File, "name" | "type">): boolean {
  return getTeachingAudioUploadMime(file) !== null
}
