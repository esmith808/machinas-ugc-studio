/**
 * The lift badge: views ÷ the creator's followers, in three tiers (a rising line from 5×, a
 * flame from 20×, and the flame on red with a glow from 100×). When the follower count
 * was unknown the lift is measured against a typical account, so the badge is outlined and
 * reads `~12×`: an estimate has to look like one.
 */
import { Icon } from "../../../components/Icon.tsx";
import type { LibraryItem } from "../../../lib/contract.ts";
import { compact, liftText, liftTier } from "../../../lib/format.ts";

type Scored = Pick<LibraryItem, "creator_lift" | "lift_estimated" | "views" | "author_followers" | "outlier_score" | "engagement_rate">;

/** The sum behind the badge, in words. */
export function liftBreakdown(item: Scored): string {
  const text = liftText(item.creator_lift, item.lift_estimated);
  if (!text) return "No lift: this item has no view count";
  const base = item.lift_estimated || !item.author_followers ? "a typical account (followers unknown)" : `${compact(item.author_followers)} followers`;
  const parts = [`${compact(item.views)} views ÷ ${base} = ${text}`];
  if (item.outlier_score !== null) parts.push(`outlier score ${item.outlier_score}`);
  if (item.engagement_rate !== null) parts.push(`engagement ${(item.engagement_rate * 100).toFixed(1)}%`);
  return parts.join(" · ");
}

export function LiftBadge({ item }: { item: Scored }) {
  const text = liftText(item.creator_lift, item.lift_estimated);
  if (!text) return null;
  const tier = liftTier(item.creator_lift);
  return (
    <span className={`lift is-${tier}${item.lift_estimated ? " is-est" : ""} num`} title={liftBreakdown(item)}>
      {tier >= 2 ? <Icon name="flame" /> : tier === 1 ? <Icon name="trending" /> : null}
      {text}
    </span>
  );
}
