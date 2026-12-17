// Emails the operator when this month's AI chat tokens reach 80% and 100% of the budget.
export interface BudgetDeps {
  budget: number; // tokens per month, 0 turns the alert off
  now: () => Date;
  tokensSince(iso: string): Promise<number>;
  claim(key: string): Promise<boolean>; // false when this alert was already sent
  release(key: string): Promise<void>;
  send(subject: string, text: string): Promise<boolean>;
}

export async function checkBudget(deps: BudgetDeps): Promise<"off" | "ok" | "sent" | "failed"> {
  if (!(deps.budget > 0)) return "off";
  const month = new Date(deps.now().getTime() + 6 * 3_600_000).toISOString().slice(0, 7); // Asia/Dhaka
  const used = await deps.tokensSince(`${month}-01T00:00:00+06:00`);
  const level = [100, 80].find((p) => used >= (deps.budget * p) / 100);
  if (!level || !(await deps.claim(`${month}:${level}`))) return "ok";
  const sent = await deps.send(
    `AI budget ${level}% used (${month})`,
    `Chat replies have used ${used} of ${deps.budget} tokens this month.`,
  );
  if (!sent) await deps.release(`${month}:${level}`);
  return sent ? "sent" : "failed";
}
