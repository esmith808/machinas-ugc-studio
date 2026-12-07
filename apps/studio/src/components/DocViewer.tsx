/** A markdown file from the project, rendered or raw, with a plain copy button. */
import { useState } from "react";
import { CopyButton, Segmented } from "./bits.tsx";
import { Icon } from "./Icon.tsx";
import { Markdown } from "./Markdown.tsx";

export function DocViewer({ name, text }: { name: string; text: string }) {
  const [mode, setMode] = useState<"rendered" | "raw">("rendered");
  return (
    <div className="doc">
      <div className="doc-head">
        <span className="doc-name">
          <Icon name="file" />
          {name}
        </span>
        <div className="doc-tools">
          <Segmented
            label={`${name} view`}
            value={mode}
            onChange={setMode}
            options={[
              { value: "rendered", label: "Rendered" },
              { value: "raw", label: "Raw" },
            ]}
          />
          <CopyButton text={text} label="Copy" title={`Copy ${name}`} />
        </div>
      </div>
      <div className="doc-body">{mode === "raw" ? <pre className="doc-raw">{text}</pre> : <Markdown source={text} />}</div>
    </div>
  );
}
