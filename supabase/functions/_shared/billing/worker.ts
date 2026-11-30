// Run on a schedule (for example every hour): ends plans that ran out, then sends the reminder emails that
// are due. An email is marked as sent only after it was sent, so a failed one is tried again next time.
import { noticeEmail, type NotifyDeps } from "./notify.ts";
import { sendEmail } from "../ai/notify.ts";

export interface WorkerResult {
  expired: number;
  sent: number;
  skipped: number;
  failed: number;
}

export async function runBillingWorker(deps: NotifyDeps): Promise<WorkerResult> {
  const result: WorkerResult = { expired: 0, sent: 0, skipped: 0, failed: 0 };
  result.expired = await deps.db.expirePlans();

  // Without an email setup nothing can be sent, and nothing is marked, so it goes out once it is set up.
  if (!deps.email) return result;

  const notices = await deps.db.dueNotices();
  for (const notice of notices) {
    try {
      const to = await deps.getOwnerEmail(notice.ownerId);
      if (!to) {
        await deps.db.claimNotice(notice.shopId, notice.kind, notice.periodEnd);
        result.skipped++;
        continue;
      }
      const sent = await sendEmail(deps.email, { ...noticeEmail(notice, deps.billingUrl), to }, deps.fetchFn);
      if (!sent.sent) {
        result.failed++;
        continue;
      }
      await deps.db.claimNotice(notice.shopId, notice.kind, notice.periodEnd);
      result.sent++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
