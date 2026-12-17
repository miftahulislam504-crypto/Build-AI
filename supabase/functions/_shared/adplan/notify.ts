// "Your ad plan is ready" (M11: the plan says a push when the background job ends). The project has no push
// service, so, as for the other alerts, it is an email; inside the app the screen updates by itself.
import type { FetchLike } from "../embedding.ts";
import { sendEmail, type EmailConfig } from "../ai/notify.ts";
import type { AdPlanDb } from "./types.ts";

export interface AdPlanNotifyDeps {
  db: Pick<AdPlanDb, "getNotifyInfo">;
  email: EmailConfig | null;
  fetchFn: FetchLike;
  getOwnerEmail: (ownerId: string) => Promise<string | null>;
}

export interface AdPlanEvent {
  shopId: string;
  title: string;
  ok: boolean;
}

export function adPlanEmail(shopName: string, title: string, ok: boolean, appLink: string): { subject: string; text: string } {
  if (ok) {
    return {
      subject: "EZ Sales AI: your ad plan is ready",
      text: [`Your ad plan for ${title || "your product"} (${shopName}) is ready.`, appLink ? `Open it: ${appLink}` : "Open EZ Sales AI and go to More, Ad plan.", "You can open it again any time, for free."].join("\n"),
    };
  }
  return {
    subject: "EZ Sales AI: your ad plan could not be made",
    text: [`The ad plan for ${title || "your product"} (${shopName}) could not be made. No credit was used.`, appLink ? `Try again: ${appLink}` : "Open EZ Sales AI and go to More, Ad plan to try again."].join("\n"),
  };
}

/** Never throws: an email problem must not turn a finished plan into a failed one. */
export async function notifyAdPlan(deps: AdPlanNotifyDeps, event: AdPlanEvent): Promise<{ sent: boolean; reason?: string }> {
  try {
    const info = await deps.db.getNotifyInfo(event.shopId);
    if (!info) return { sent: false, reason: "no_shop" };
    if (!info.notifyAdPlan) return { sent: false, reason: "turned_off" };
    const to = await deps.getOwnerEmail(info.ownerId);
    if (!to) return { sent: false, reason: "no_owner_email" };
    const link = deps.email && deps.email.appUrl ? `${deps.email.appUrl}/more/ad-plan` : "";
    const content = adPlanEmail(info.shopName, event.title, event.ok, link);
    const result = await sendEmail(deps.email, { to, ...content }, deps.fetchFn);
    return result.sent ? { sent: true } : { sent: false, reason: result.error };
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message.slice(0, 200) : "failed" };
  }
}
