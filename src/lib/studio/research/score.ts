/** Outlier scoring for videos: how far a post outran what its creator's audience predicts. */
import type { ItemMetrics, ItemScores } from "./types.ts";

export function computeOutlierScores(
  metrics: ItemMetrics,
  authorFollowers: number | null,
  publishedAt: string | null,
): ItemScores {
  const views = Math.max(metrics.views, metrics.likes * 12, 1);
  const weightedEng =
    metrics.likes + metrics.comments * 3 + metrics.shares * 5 + metrics.saves * 4;
  const engagement_rate = Math.min(weightedEng / views, 2);

  const followerBase = Math.max(authorFollowers ?? 15000, 1000);
  const creator_lift = views / followerBase;

  let recencyFactor = 0.85;
  if (publishedAt) {
    const ts = Date.parse(publishedAt);
    if (!Number.isNaN(ts)) {
      const daysOld = Math.max(0, (Date.now() - ts) / (1000 * 60 * 60 * 24));
      recencyFactor = Math.exp(-daysOld / 120);
    }
  }

  // Blend log-scaled creator lift (0-55), engagement quality (0-30), and reach floor (0-15)
  const liftPts = Math.min(55, Math.log10(1 + creator_lift * 4) * 26);
  const engPts = Math.min(30, engagement_rate * 220);
  const reachPts = Math.min(15, Math.log10(1 + views / 1000) * 5);
  const outlier_score = Math.round((liftPts + engPts + reachPts) * (0.7 + 0.3 * recencyFactor) * 10) / 10;

  return {
    outlier_score: Math.min(100, outlier_score),
    creator_lift: Math.round(creator_lift * 10) / 10,
    engagement_rate: Math.round(engagement_rate * 1000) / 1000,
  };
}
