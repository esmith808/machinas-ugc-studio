/** One saved reference on a board: a pin (image) or a video to study, with its source and teardown. */
import { useStudio } from "../../app/studio.tsx";
import { CopyButton, Fold } from "../../components/bits.tsx";
import { BOARD_ICON, PLATFORM_ICON } from "../../components/glyphs.ts";
import { Icon } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { ImageFrame, VideoFrame, type Source } from "../../components/Media.tsx";
import type { Board, ProjectDetail, Reference } from "../../lib/contract.ts";
import { BOARD_LABEL, PLATFORM_LABEL, secs } from "../../lib/format.ts";

/** A URL worth linking to, from the reference's own fields. */
function sourceUrl(r: Reference): string | null {
  if (r.source_url) return r.source_url;
  return /^https?:\/\//i.test(r.source) ? r.source : null;
}

/** The board a pin can move to: pins live on Character or Aesthetic, videos stay on Structure. */
export function otherBoard(r: Pick<Reference, "kind" | "board">): Board | null {
  if (r.kind !== "image") return null;
  return r.board === "character" ? "aesthetic" : "character";
}

export function RefCard({ r, d, prefer, onOpen }: { r: Reference; d: ProjectDetail; prefer: Source; onOpen?: () => void }) {
  const { file, reveal, updateReference, removeReference } = useStudio();
  const move = otherBoard(r);
  const teardown = d.teardowns[r.id];
  const url = sourceUrl(r);
  const path = r.kind === "image" ? r.file : (r.proxy_file ?? r.file);
  const shown = file(path);

  return (
    <article className={`card ref is-${r.kind}`}>
      {r.kind === "image" ? (
        <ImageFrame info={file(r.file)} alt={`Reference ${r.id}`} fallbackAspect="3:4" onOpen={onOpen} />
      ) : (
        <VideoFrame proxy={file(r.proxy_file)} raw={file(r.file)} prefer={prefer} aspect={d.project.aspect_ratio} label={`Reference ${r.id}`} muted />
      )}
      <div className="card-body">
        <div className="card-head">
          <span className="card-id mono">{r.id}</span>
          {r.platform ? (
            <span className="kind">
              <Icon name={PLATFORM_ICON[r.platform]} />
              {PLATFORM_LABEL[r.platform]}
            </span>
          ) : null}
          {r.duration_s ? (
            <span className="card-meta num">
              <Icon name="clock" />
              {secs(r.duration_s)}
            </span>
          ) : null}
        </div>
        {url ? (
          <a className="ext card-source" href={url} target="_blank" rel="noopener noreferrer">
            <span>{url.replace(/^https?:\/\/(www\.)?/i, "")}</span>
            <Icon name="external" />
          </a>
        ) : r.kind === "video" ? (
          <span className="card-source mono">{r.source}</span>
        ) : null}
        {r.note ? <p className="card-note">{r.note}</p> : null}
        {teardown ? (
          <Fold summary="Teardown" className="fold-inline">
            <Markdown source={teardown} />
          </Fold>
        ) : null}
        <div className="ref-tools">
          {move ? (
            <button type="button" className="btn-ghost" onClick={() => void updateReference(r.id, { board: move })} title={`Move to the ${BOARD_LABEL[move]} board`}>
              <Icon name={BOARD_ICON[move]} />
              To {BOARD_LABEL[move]}
            </button>
          ) : null}
          <span className="ref-icons">
            <CopyButton text={shown?.abs} label="Copy path" icon="copy" compact />
            {shown?.exists && path ? (
              <button type="button" className="btn-ghost icon-only" onClick={() => void reveal(path)} aria-label={`Reveal ${r.id} in Finder`} title="Reveal in Finder">
                <Icon name="folder" />
              </button>
            ) : null}
            <button type="button" className="btn-ghost icon-only ref-remove" onClick={() => void removeReference(r.id)} aria-label={`Remove ${r.id} from the Moodboard`} title="Remove from the Moodboard">
              <Icon name="trash" />
            </button>
          </span>
        </div>
      </div>
    </article>
  );
}
