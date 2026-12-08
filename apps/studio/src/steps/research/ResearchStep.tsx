/**
 * Step 1 — Research: what this ad is built from. Three live feeds (Pinterest, TikTok,
 * Instagram) and the project Moodboard they save into.
 */
import type { StepProps } from "../../app/studio.tsx";
import { PageHead } from "../../components/bits.tsx";
import { PLATFORM_ICON, STEP_ICON } from "../../components/glyphs.ts";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { PLATFORMS, type Platform } from "../../lib/contract.ts";
import { PLATFORM_LABEL } from "../../lib/format.ts";
import { hrefFor, linkClick } from "../../lib/router.ts";
import "../../styles/steps/research.css";
import { GetHookdFeed } from "./GetHookdFeed.tsx";
import { FeedFrame } from "./FeedFrame.tsx";
import { MoodboardView } from "./MoodboardView.tsx";

export type ResearchTab = "moodboard" | Platform;

/** The tab a path segment names; anything else is the Moodboard. */
export function researchTab(sub: string | null): ResearchTab {
  return PLATFORMS.find((p) => p === sub) ?? "moodboard";
}

export default function ResearchStep({ detail, sub }: StepProps) {
  const tab = researchTab(sub);
  const refs = detail.project.references;
  const pins = refs.filter((r) => r.kind === "image").length;
  const videos = refs.length - pins;
  const tabs: ReadonlyArray<{ id: ResearchTab; label: string; icon: IconName; count?: number }> = [
    { id: "moodboard", label: "Moodboard", icon: "bookmark", count: refs.length },
    ...PLATFORMS.map((p) => ({ id: p, label: PLATFORM_LABEL[p], icon: PLATFORM_ICON[p] })),
  ];

  return (
    <>
      <PageHead icon={STEP_ICON.research} title="Research" lead={<>{refs.length === 0 ? "No references saved" : `${pins} ${pins === 1 ? "pin" : "pins"} · ${videos} ${videos === 1 ? "video" : "videos"} on the Moodboard`}</>} leadClass="num">
        <nav className="rtabs" aria-label="Research">
          {tabs.map(({ id, label, icon, count }) => {
            const href = hrefFor({ key: detail.summary.key, step: "research", sub: id });
            return (
              <a key={id} href={href} onClick={linkClick(href)} className="rtab" data-tab={id} aria-current={tab === id ? "page" : undefined}>
                <Icon name={icon} />
                {label}
                {count ? <span className="num">{count}</span> : null}
              </a>
            );
          })}
        </nav>
      </PageHead>
      {tab === "moodboard" ? <MoodboardView detail={detail} /> : tab === "gethookd" ? <GetHookdFeed key={detail.summary.key} detail={detail} /> : <FeedFrame key={tab} detail={detail} platform={tab} />}
    </>
  );
}
