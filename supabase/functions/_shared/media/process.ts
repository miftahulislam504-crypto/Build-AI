// Opens everything a customer sent in one batch of messages and turns it into two things:
//  - readable lines that are saved in the chat as part of the customer's message, and
//  - a hint for the AI for this turn only (which product to look up, what to ask the customer).
//
// The hint never contains prices or stock: those still come from search_items, so the output guard
// keeps checking every number against shop data.
import type { MediaResolution, MediaUsage, TurnMedia } from "../ai/types.ts";
import type { ChannelAttachment } from "../channels/types.ts";
import { type DownloadResult, downloadMedia, SUPPORTED_IMAGE_MIMES } from "./fetch.ts";
import { checkAudio, checkImage } from "./inspect.ts";
import { analysePicture } from "./picture.ts";
import { emptyUsage, type MediaDeps, type PictureOutcome, type VoiceOutcome } from "./types.ts";
import { transcribeVoice } from "./voice.ts";

export interface MediaResolver {
  /**
   * Prepares the opening of the pictures and voice messages in these events. Null when there is
   * nothing to open (or media is switched off): the worker then uses the old "please write" note.
   * No file is read before resolve() is called.
   */
  prepare(
    events: Array<{ attachmentTypes: string[]; attachments?: ChannelAttachment[] }>,
    context: { shopId: string; maxChars: number; download?: MediaDownloader },
  ): TurnMedia | null;
}

/**
 * Opens a file that has a media id instead of a link (WhatsApp). The worker supplies it for a
 * WhatsApp channel: it asks Meta for the link and downloads it with the channel's token.
 */
export type MediaDownloader = (attachment: ChannelAttachment, maxBytes: number, timeoutMs: number) => Promise<DownloadResult>;

interface Notes {
  line: string;
  hint: string | null;
}

/** Quotes and line breaks would break the bracketed lines, so they are replaced. */
function quoted(text: string): string {
  return text.replace(/["\u201C\u201D]/g, "'").replace(/\s+/g, " ").trim();
}

export function pictureNotes(outcome: PictureOutcome): Notes {
  switch (outcome.kind) {
    case "matched":
      return {
        line: `[Picture] Product photo. It is the shop item "${outcome.item}".`,
        hint:
          `[Picture: the customer sent a photo that matches the shop item "${outcome.item}". Before you say a price or stock number, call search_items for "${outcome.item}". ` +
          `Then answer what the customer wants to know about it. If they only sent the photo, tell them what the item is, its price and whether it is available, and ask if they want to order it. Do not mention that you matched a photo.]`,
      };
    case "options": {
      const list = outcome.items.map((i) => `"${i}"`).join(", ");
      return {
        line: `[Picture] Product photo. Possible shop items: ${list}${outcome.verified ? "" : " (not checked against the shop's photos)"}.`,
        hint:
          `[Picture: the photo could not be matched to one item with certainty. Possible shop items: ${list}. Call search_items for them, show the customer these options with price and availability, and ask which one they mean or whether they can describe it. ` +
          `Do not say the photo is one of them for sure.]`,
      };
    }
    case "no_match":
      return {
        line: `[Picture] Product photo, not found in the shop.${outcome.summary ? ` Looks like: ${quoted(outcome.summary)}.` : ""}`,
        hint:
          `[Picture: the photo shows a product that is not in the shop's catalog${outcome.summary ? ` (it looks like: ${quoted(outcome.summary)})` : ""}. Tell the customer you could not find this item, and ask them to describe it or send its name. ` +
          `Then call ask_owner with reason unknown_info so the owner can check. Never invent a product or a price.]`,
      };
    case "payment":
      return {
        line: "[Picture] Payment screenshot (not checked).",
        hint:
          "[Picture: it looks like a payment screenshot. You cannot check payments. Thank the customer, say the shop will check it, and do not say a payment is received or verified. If an order is being placed, pass customer_says_advance_paid=true to submit_order.]",
      };
    case "other":
      return {
        line: `[Picture] Not a product${outcome.summary ? `: ${quoted(outcome.summary)}` : ""}.`,
        hint:
          `[Picture: the photo is not a product${outcome.summary ? ` (${quoted(outcome.summary)})` : ""}. If it seems to show a problem with an order the customer received, call ask_owner with reason complaint. Otherwise politely say you can only help with the shop's products and orders, and ask what they need.]`,
      };
    case "unclear":
      return {
        line: outcome.reason === "too_small" ? "[Picture] Too small to see." : "[Picture] Too unclear to see.",
        hint:
          "[Picture: the photo is too small or unclear to tell what the product is. Politely ask the customer to send a clearer, closer photo, or to write what they want. " +
          "Do not guess what it shows and do not call ask_owner for this.]",
      };
    case "multiple":
      return {
        line: "[Picture] Several different products in one photo.",
        hint:
          "[Picture: the photo shows several different products. Ask the customer which one they mean, or to send one photo per product. Do not guess and do not call ask_owner for this.]",
      };
    case "failed":
      return {
        line: "[Picture] Could not be opened.",
        hint: "[Picture: the system could not open the photo. Ask the customer to send it again, or to describe what they want in writing.]",
      };
  }
}

export function voiceNotes(outcome: VoiceOutcome): Notes {
  switch (outcome.kind) {
    case "transcript": {
      const parts: string[] = [];
      if (outcome.confidence === "medium") {
        parts.push(
          "[Voice message: some words were unclear. If a product, variant (size or colour), quantity, name, phone number or address matters for the answer, confirm it with the customer in writing before you act on it. An order is not submitted from this message.]",
        );
      }
      if (outcome.hasNumbers) {
        parts.push(
          "[Voice message: it contains numbers, and numbers heard in a voice message can be wrong. Before you use a phone number, address detail or quantity from it, repeat it to the customer and ask them to confirm it in writing. An order is not submitted from this message: wait for their written reply.]",
        );
      }
      return {
        line: `[Voice message${outcome.confidence === "medium" ? ", partly unclear" : ""}] "${quoted(outcome.text)}"`,
        hint: parts.length > 0 ? parts.join("\n") : null,
      };
    }
    case "unclear":
      return {
        line: "[Voice message] Could not be understood.",
        hint:
          "[Voice message: the system could not understand it. Politely ask the customer to say it again more slowly, or to write their message. Do not guess what they said.]",
      };
    case "too_long":
      return {
        line: "[Voice message] Too long to open.",
        hint:
          `[Voice message: it is longer than the assistant listens to (about ${outcome.max} seconds). Politely ask the customer to send a shorter voice message, or to write what they want. Do not guess what they said.]`,
      };
    case "failed":
      return {
        line: "[Voice message] Could not be opened.",
        hint: "[Voice message: the system could not open it. Politely ask the customer to write their message.]",
      };
  }
}

const UNOPENED_LINE = "[Video or file] Cannot be opened.";
const UNOPENED_HINT =
  "[The customer also sent a video or file that you cannot open. If it matters, ask them to describe it in writing.]";

export function createMediaResolver(deps: MediaDeps): MediaResolver {
  const { config } = deps;
  const log = deps.log ?? (() => {});

  /** Downloads by link (Messenger) or by media id through the channel's downloader (WhatsApp). */
  async function fetchFile(
    attachment: ChannelAttachment,
    maxBytes: number,
    download: MediaDownloader | undefined,
  ): Promise<DownloadResult | null> {
    if (attachment.mediaId && download) return await download(attachment, maxBytes, config.downloadTimeoutMs);
    if (attachment.url) return await downloadMedia(deps.fetchFn, attachment.url, maxBytes, config.downloadTimeoutMs);
    return null;
  }

  async function openPicture(
    shopId: string,
    attachment: ChannelAttachment,
    usage: MediaUsage,
    download: MediaDownloader | undefined,
  ): Promise<{ outcome: PictureOutcome; tooLarge: boolean }> {
    const downloaded = await fetchFile(attachment, config.maxImageBytes, download);
    if (!downloaded) return { outcome: { kind: "failed", reason: "no_link" }, tooLarge: false };
    if (!downloaded.ok) {
      log(`picture download failed: ${downloaded.reason}`);
      return { outcome: { kind: "failed", reason: `download_${downloaded.reason}` }, tooLarge: downloaded.reason === "too_large" };
    }
    if (!downloaded.mime || !SUPPORTED_IMAGE_MIMES.has(downloaded.mime)) {
      log(`picture type not supported: ${downloaded.mime ?? "unknown"}`);
      return { outcome: { kind: "failed", reason: `unsupported_image:${downloaded.mime ?? "unknown"}` }, tooLarge: false };
    }
    // S4: a broken or tiny picture is answered here, without paying for a model call.
    const inspected = checkImage(downloaded.bytes, downloaded.mime, config);
    if (!inspected.ok) {
      log(`picture not opened: ${inspected.reason}`);
      return {
        outcome: inspected.reason === "too_small" ? { kind: "unclear", reason: "too_small" } : { kind: "failed", reason: "malformed_image" },
        tooLarge: false,
      };
    }
    const result = await analysePicture(deps, shopId, { bytes: downloaded.bytes, mime: downloaded.mime });
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.llmCalls += result.usage.llmCalls;
    if (result.outcome.kind === "failed") log(`picture step failed: ${result.outcome.reason}`);
    return { outcome: result.outcome, tooLarge: false };
  }

  async function openVoice(attachment: ChannelAttachment, usage: MediaUsage, download: MediaDownloader | undefined): Promise<VoiceOutcome> {
    const downloaded = await fetchFile(attachment, config.maxAudioBytes, download);
    if (!downloaded) return { kind: "failed", reason: "no_link" };
    if (!downloaded.ok) {
      log(`voice download failed: ${downloaded.reason}`);
      return { kind: "failed", reason: `download_${downloaded.reason}` };
    }
    if (!downloaded.mime) {
      log("voice type not recognised");
      return { kind: "failed", reason: "unknown_audio_type" };
    }
    // S4: the length is read from the file header. A long, short or broken file costs no model call.
    const inspected = checkAudio(downloaded.bytes, downloaded.mime, config);
    if (!inspected.ok) {
      log(`voice not opened: ${inspected.reason}`);
      if (inspected.reason === "too_long") return { kind: "too_long", seconds: inspected.seconds, max: config.maxAudioSeconds };
      if (inspected.reason === "too_short") return { kind: "unclear", heard: "" };
      return { kind: "failed", reason: "malformed_audio" };
    }
    const result = await transcribeVoice(deps, { bytes: downloaded.bytes, mime: downloaded.mime });
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.llmCalls += result.usage.llmCalls;
    if (result.outcome.kind === "failed") log(`voice step failed: ${result.outcome.reason}`);
    return result.outcome;
  }

  return {
    prepare(events, context) {
      if (!config.enabled) return null;
      const all: ChannelAttachment[] = events.flatMap((e) => e.attachments ?? e.attachmentTypes.map((type) => ({ type, url: null })));
      const openable = all.filter((a) => a.type === "image" || a.type === "audio");
      if (openable.length === 0) return null;

      const placeholder = all
        .map((a) => (a.type === "image" ? "[Picture]" : a.type === "audio" ? "[Voice message]" : "[Video or file]"))
        .join("\n");

      return {
        placeholder,
        async resolve(): Promise<MediaResolution> {
          const usage = emptyUsage();
          const lines: string[] = [];
          const hints: string[] = [];
          const labels: string[] = [];
          let pictures = 0;
          let voices = 0;
          let skippedPictures = 0;
          let skippedVoices = 0;
          let unopened = false;
          // S4: set when a voice message may have been misheard in a way that matters for an order.
          let needsWrittenConfirmation = false;

          // In the order the customer sent them.
          for (const attachment of all) {
            if (attachment.type === "image") {
              if (pictures >= config.maxImagesPerBatch) {
                skippedPictures++;
                continue;
              }
              pictures++;
              const { outcome, tooLarge } = await openPicture(context.shopId, attachment, usage, context.download);
              const notes = pictureNotes(outcome);
              lines.push(tooLarge ? "[Picture] Too large to open." : notes.line);
              if (notes.hint) hints.push(notes.hint);
              labels.push("media:picture", `media:picture_${outcome.kind}`);
            } else if (attachment.type === "audio") {
              if (voices >= config.maxAudiosPerBatch) {
                skippedVoices++;
                continue;
              }
              voices++;
              const outcome = await openVoice(attachment, usage, context.download);
              if (outcome.kind === "transcript" && (outcome.confidence !== "high" || outcome.hasNumbers)) needsWrittenConfirmation = true;
              const notes = voiceNotes(outcome);
              lines.push(notes.line);
              if (notes.hint) hints.push(notes.hint);
              labels.push("media:voice", `media:voice_${outcome.kind}`);
            } else {
              unopened = true;
            }
          }

          if (skippedPictures > 0) lines.push(`[Picture] ${skippedPictures} more not opened.`);
          if (skippedVoices > 0) lines.push(`[Voice message] ${skippedVoices} more not opened.`);
          if (skippedPictures + skippedVoices > 0) {
            hints.push("[The customer sent more files than can be opened at once. Say so briefly and ask them to send the important one on its own.]");
          }
          if (unopened) {
            lines.push(UNOPENED_LINE);
            hints.push(UNOPENED_HINT);
          }

          return {
            text: lines.join("\n").slice(0, context.maxChars),
            hint: hints.length > 0 ? hints.join("\n") : null,
            usage,
            labels,
            needsWrittenConfirmation,
          };
        },
      };
    },
  };
}

