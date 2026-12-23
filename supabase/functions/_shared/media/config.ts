// Tunable numbers for pictures and voice messages (Phase 5). Defaults live here; each can be
// overridden with a function secret named MEDIA_* so nothing needs a code change.

export interface MediaConfig {
  /** Master switch. Off means pictures and voice get the old "please write" reply. */
  enabled: boolean;
  /** A customer picture or voice file larger than this is not opened. */
  maxImageBytes: number;
  maxAudioBytes: number;
  /**
   * A voice message longer than this is not opened (S4). The length is read from the file header, so it costs no
   * model call. Customers who send a long one are asked to send a shorter one or to write.
   */
  maxAudioSeconds: number;
  /**
   * For an audio type whose length cannot be read (anything but MP4/M4A, Ogg, WAV and FLAC), only files up to this
   * size are opened: size alone says little about length for low quality formats.
   */
  maxUnknownLengthAudioBytes: number;
  /** A picture whose shorter side has fewer pixels than this is "too small to see", with no model call (S4). */
  minImageSide: number;
  /** At most this many pictures and voice messages are opened per customer message batch. */
  maxImagesPerBatch: number;
  maxAudiosPerBatch: number;
  /** How many shop items are compared with the customer's picture. */
  candidateLimit: number;
  /** Shop photos larger than this are skipped (the app lets owners upload up to 5 MB). */
  maxCandidateImageBytes: number;
  /** Width asked from Supabase image resizing for shop photos (falls back to the original). */
  candidateImageWidth: number;
  /** Seconds to wait for a download before giving up. */
  downloadTimeoutMs: number;
  /** Output budget for one picture or voice step. Thinking models spend part of it. */
  maxOutputTokens: number;
  /** A transcript is cut at this many characters. */
  transcriptMaxChars: number;
  /**
   * The content type sent to Gemini for audio in an MP4 container (Messenger voice clips are AAC in MP4,
   * which is what "M4A" means). The Gemini API audio guide (updated 23 Sep 2026) names "audio/m4a" and not
   * "audio/mp4", so "audio/m4a" is the default. If Gemini refuses it, set the MEDIA_MP4_AUDIO_MIME secret
   * to "audio/mp4", "audio/aac" or "video/mp4"; no code change.
   */
  mp4AudioMime: string;
}

export const DEFAULT_MEDIA_CONFIG: MediaConfig = {
  enabled: true,
  maxImageBytes: 4_000_000,
  maxAudioBytes: 2_500_000,
  maxAudioSeconds: 120,
  maxUnknownLengthAudioBytes: 600_000,
  minImageSide: 64,
  maxImagesPerBatch: 2,
  maxAudiosPerBatch: 2,
  candidateLimit: 4,
  maxCandidateImageBytes: 1_500_000,
  candidateImageWidth: 640,
  downloadTimeoutMs: 15_000,
  maxOutputTokens: 2048,
  transcriptMaxChars: 800,
  mp4AudioMime: "audio/m4a",
};

type NumericKey = Exclude<keyof MediaConfig, "enabled" | "mp4AudioMime">;

const NUMBER_ENV: Record<NumericKey, string> = {
  maxImageBytes: "MEDIA_MAX_IMAGE_BYTES",
  maxAudioBytes: "MEDIA_MAX_AUDIO_BYTES",
  maxAudioSeconds: "MEDIA_MAX_AUDIO_SECONDS",
  maxUnknownLengthAudioBytes: "MEDIA_MAX_UNKNOWN_LENGTH_AUDIO_BYTES",
  minImageSide: "MEDIA_MIN_IMAGE_SIDE",
  maxImagesPerBatch: "MEDIA_MAX_IMAGES_PER_BATCH",
  maxAudiosPerBatch: "MEDIA_MAX_AUDIOS_PER_BATCH",
  candidateLimit: "MEDIA_CANDIDATE_LIMIT",
  maxCandidateImageBytes: "MEDIA_MAX_CANDIDATE_IMAGE_BYTES",
  candidateImageWidth: "MEDIA_CANDIDATE_IMAGE_WIDTH",
  downloadTimeoutMs: "MEDIA_DOWNLOAD_TIMEOUT_MS",
  maxOutputTokens: "MEDIA_MAX_OUTPUT_TOKENS",
  transcriptMaxChars: "MEDIA_TRANSCRIPT_MAX_CHARS",
};

const MIME_PATTERN = /^[a-z]+\/[a-z0-9.+-]+$/;

export function loadMediaConfig(get: (name: string) => string | undefined): MediaConfig {
  const config: MediaConfig = { ...DEFAULT_MEDIA_CONFIG };

  const enabled = get("MEDIA_ENABLED")?.trim().toLowerCase();
  if (enabled === "0" || enabled === "false" || enabled === "off") config.enabled = false;

  for (const key of Object.keys(NUMBER_ENV) as NumericKey[]) {
    const raw = get(NUMBER_ENV[key]);
    if (raw === undefined || raw.trim() === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) config[key] = value;
  }

  const mime = get("MEDIA_MP4_AUDIO_MIME")?.trim().toLowerCase();
  if (mime && MIME_PATTERN.test(mime)) config.mp4AudioMime = mime;

  // Keep the counts sensible: a few files per message, never a flood.
  config.maxImagesPerBatch = Math.min(Math.floor(config.maxImagesPerBatch), 5);
  config.maxAudiosPerBatch = Math.min(Math.floor(config.maxAudiosPerBatch), 5);
  config.candidateLimit = Math.min(Math.floor(config.candidateLimit), 6);
  return config;
}
