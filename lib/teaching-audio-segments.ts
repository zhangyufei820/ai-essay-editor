import {
  ADTS, MP3, MP4, OGG, QTFF, WAVE, WEBM,
  BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink, Input, Output,
  Mp3OutputFormat, Mp4OutputFormat, OggOutputFormat, WavOutputFormat, type AudioCodec,
} from "mediabunny"
import { TEACHING_AUDIO_SEGMENT_BYTES } from "./teaching-audio-upload"

// Copy whole audio packets into playable files. A lesson never needs to be
// decoded into one large PCM buffer, even on devices without WebCodecs.
const SEGMENT_SECONDS = 5 * 60
const PACKET_BUDGET = TEACHING_AUDIO_SEGMENT_BYTES - 1024 * 1024
const MAX_DURATION = 2 * 60 * 60
const TOO_LONG = "单次录音请控制在 2 小时以内，较长录音请分段上传。"
const INVALID_RECORDING = "无法读取这段录音，请检查文件是否完整，或导出为 MP3 后重试。"

async function startSegment(codec: AudioCodec) {
  const [format, extension, type] = codec === "mp3" ? [new Mp3OutputFormat(), "mp3", "audio/mpeg"] as const
    : codec === "aac" ? [new Mp4OutputFormat(), "m4a", "audio/mp4"] as const
    : codec === "opus" || codec === "vorbis" ? [new OggOutputFormat(), "ogg", "audio/ogg"] as const
    : [new WavOutputFormat(), "wav", "audio/wav"] as const
  const target = new BufferTarget()
  const output = new Output({ format, target })
  const source = new EncodedAudioPacketSource(codec)
  output.addAudioTrack(source)
  await output.start()
  return {
    source,
    async finish() {
      await output.finalize()
      if (!target.buffer?.byteLength || target.buffer.byteLength > TEACHING_AUDIO_SEGMENT_BYTES) throw new Error()
      return new File([target.buffer], `classroom.${extension}`, { type })
    },
  }
}

export async function* teachingAudioSegments(file: File, signal?: AbortSignal) {
  const input = new Input({ source: new BlobSource(file), formats: [MP3, MP4, QTFF, ADTS, WAVE, WEBM, OGG] })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error()
    const first = await track.getFirstTimestamp()
    const duration = (await track.computeDuration()) - first
    if (!Number.isFinite(duration) || duration <= 0) throw new Error()
    if (duration > MAX_DURATION) throw new Error(TOO_LONG)
    if (duration <= SEGMENT_SECONDS && file.size <= TEACHING_AUDIO_SEGMENT_BYTES) {
      yield { file, progress: 0 }
      return
    }
    const codec = await track.getCodec()
    const decoderConfig = await track.getDecoderConfig()
    if (!codec || !decoderConfig) throw new Error()
    // Balance the segments to avoid a final request with only a second of trailing silence.
    const count = Math.max(Math.ceil(duration / SEGMENT_SECONDS), Math.ceil(file.size / PACKET_BUDGET))
    const interval = duration / count
    let start = first
    let bytes = 0
    let end = first
    let segment = await startSegment(codec)
    for await (const packet of new EncodedPacketSink(track).packets()) {
      signal?.throwIfAborted()
      if (bytes && (packet.timestamp - start >= interval || bytes + packet.byteLength > PACKET_BUDGET)) {
        yield { file: await segment.finish(), progress: (start - first) / duration }
        signal?.throwIfAborted()
        start = packet.timestamp
        bytes = 0
        segment = await startSegment(codec)
      }
      await segment.source.add(packet.clone({ timestamp: packet.timestamp - start }), bytes ? undefined : { decoderConfig })
      bytes += packet.byteLength
      end = packet.timestamp + packet.duration
    }
    if (!bytes || end < first + duration - 1) throw new Error()
    yield { file: await segment.finish(), progress: (start - first) / duration }
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof Error && error.message === TOO_LONG) throw error
    throw new Error(INVALID_RECORDING)
  } finally {
    input.dispose()
  }
}
