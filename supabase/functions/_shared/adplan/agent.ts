// The link between an ad plan and the shop's EZ Sales AI agent (plan M11: for Click-to-WhatsApp and
// Click-to-Messenger goals the plan is built with the agent in mind). Everything here is worked out from
// facts in the database and from the benchmark range: is the channel connected, is the agent paused,
// how many chats a day the budget can bring, how many chats the plan's daily AI replies can answer.
import type { AdGoal, AdPlanSettings, AgentCheck, AgentInfo, AgentVerdict, BenchmarkOut, Budget, ChannelInfo } from "./types.ts";
import { isMessagesGoal } from "./types.ts";

export function agentCheck(goal: AdGoal, budget: Budget, benchmarks: BenchmarkOut[], info: AgentInfo, settings: AdPlanSettings): AgentCheck | null {
  if (!isMessagesGoal(goal)) return null;
  const channel: "whatsapp" | "messenger" = goal === "messages_whatsapp" ? "whatsapp" : "messenger";
  const state: ChannelInfo = channel === "whatsapp" ? info.whatsapp : info.messenger;
  const place = channel === "whatsapp" ? "WhatsApp number" : "Messenger Page";
  const label = channel === "whatsapp" ? "WhatsApp" : "Messenger";

  const cost = benchmarks.find((b) => b.metric === "cost_per_message");
  const chats = cost && cost.low > 0 && cost.high > 0 ? { low: Math.floor(budget.daily / cost.high), high: Math.floor(budget.daily / cost.low) } : null;
  const limit = info.planRepliesPerDay;
  const capacity = limit > 0 ? { low: Math.floor(limit / settings.repliesPerChatHigh), high: Math.floor(limit / settings.repliesPerChatLow) } : null;

  const notes: string[] = [];
  let verdict: AgentVerdict;

  if (!state.connected) {
    verdict = "not_connected";
    notes.push(
      state.needsReconnect
        ? `Reconnect your ${place} in More, Agents before the ads go live. Until then nobody answers the chats.`
        : `Connect your ${place} in More, Agents before the ads go live. Without it nobody answers the chats.`,
    );
  } else if (state.paused) {
    verdict = "paused";
    notes.push(`Your ${label} agent is paused. Turn it on in More, Agents before the ads go live.`);
  } else if (limit <= 0) {
    verdict = "no_plan";
    notes.push("Your plan has no AI replies yet, so the agent cannot answer the chats. Choose a plan on the website.");
  } else if (!chats || !capacity) {
    verdict = "unknown";
  } else if (chats.low > capacity.high) {
    verdict = "over";
  } else if (chats.high > capacity.low) {
    verdict = "tight";
  } else {
    verdict = "ok";
  }

  if (state.connected && channel === "whatsapp") {
    notes.push(
      state.mode === "ads_and_direct"
        ? "WhatsApp is in ads-and-direct mode: direct chats also use your free monthly allowance of service messages. Watch the count in More, Agents."
        : "WhatsApp is in ads-only mode: the agent answers the chats that start from your ads while Meta's free window is open. That suits this plan.",
    );
  }

  if (chats && capacity && (verdict === "ok" || verdict === "tight" || verdict === "over")) {
    notes.push(
      `At this budget the ads can bring roughly ${chats.low} to ${chats.high} chats a day (from the benchmark range, an estimate). Your plan's ${limit} AI replies a day cover roughly ${capacity.low} to ${capacity.high} chats.`,
    );
    if (verdict === "tight") notes.push("This can be tight: if the AI replies run out, the agent stops for the day. Lower the daily budget, or add extra messages on the website when you need them.");
    if (verdict === "over") notes.push("The ads can bring more chats than your plan's AI replies can answer. Lower the daily budget or choose a bigger plan on the website, or chats will go unanswered.");
  }

  return { channel, connected: state.connected, verdict, plan_replies_per_day: limit, chats_per_day: chats, capacity_per_day: capacity, notes };
}
