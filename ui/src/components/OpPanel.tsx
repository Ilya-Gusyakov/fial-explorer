// Floating operation panel: bottom-right glass card with the live progress of
// the running copy/move/delete queue, then its outcome for a moment. The card
// collapses into a compact pill on click and expands back on click or when a
// new operation starts.
import { useEffect, useState } from "react";

import { formatSize } from "../format";
import { opDetail, opPercent, opTitle, type OpJob } from "../state/opJob";
import { useStore } from "../state/store";

function JobIcon({ job }: { job: OpJob }) {
  if (job.state === "done") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M3.2 8.6 6.4 11.6 12.8 4.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (job.state === "error") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M4.6 4.6 11.4 11.4M11.4 4.6 4.6 11.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (job.state === "cancelled") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M4.2 8h7.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (job.kind === "delete") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M2.8 4.8h10.4M6.2 4.8V3.4h3.6v1.4M4.3 4.8l.6 8.4h6.2l.6-8.4M6.7 7.2v3.8M9.3 7.2v3.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (job.kind === "copy") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <rect
          x="5.4"
          y="5.4"
          width="8"
          height="8"
          rx="1.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <path
          d="M10.4 5.4V4a1.6 1.6 0 0 0-1.6-1.6H4A1.6 1.6 0 0 0 2.4 4v4.8A1.6 1.6 0 0 0 4 10.4h1.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M2.4 8h10.2M8.8 4l4 4-4 4M4.4 4.6v6.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function OpPanel() {
  const job = useStore((state) => state.opJob);
  const [collapsed, setCollapsed] = useState(false);
  const jobId = job?.id;

  // A fresh operation always opens the full card, even if the previous one was
  // collapsed by the user.
  useEffect(() => {
    setCollapsed(false);
  }, [jobId]);

  if (job === null) {
    return null;
  }

  const running = job.state === "running";
  const percent = opPercent(job);
  const indeterminate = running && percent === null;
  const detail = opDetail(job, (bytes) => formatSize(bytes, "file"));
  const canCancel = running && job.opId !== null && job.kind !== "delete";
  const stateClass = running ? "" : ` op-panel--${job.state}`;

  if (collapsed) {
    return (
      <button
        type="button"
        className={`op-panel-pill${stateClass}`}
        data-kind={job.kind}
        aria-label={`${opTitle(job)}: ${detail}. Развернуть`}
        data-tip="Развернуть"
        onClick={() => setCollapsed(false)}
      >
        <span className="op-panel__icon" aria-hidden="true">
          <JobIcon job={job} />
        </span>
        <span className="op-panel-pill__title">{opTitle(job)}</span>
        {running && percent !== null && (
          <span className="op-panel-pill__percent">{percent}%</span>
        )}
        {indeterminate && <span className="op-panel-pill__dot" aria-hidden="true" />}
      </button>
    );
  }

  const fillStyle =
    indeterminate
      ? undefined
      : { width: running ? `${percent ?? 0}%` : "100%" };

  return (
    <section
      className={"op-panel" + stateClass}
      data-kind={job.kind}
      role="status"
      aria-live="polite"
    >
      <div className="op-panel__head">
        <span className="op-panel__icon" aria-hidden="true">
          <JobIcon job={job} />
        </span>
        <div className="op-panel__text">
          <span className="op-panel__title">{opTitle(job)}</span>
          <span className="op-panel__name" data-tip={job.path}>
            {job.name}
          </span>
        </div>
        {running && job.count > 1 && (
          <span className="op-panel__count">
            {job.index} из {job.count}
          </span>
        )}
        {canCancel && (
          <button
            type="button"
            className="op-panel__cancel"
            disabled={job.cancelling}
            onClick={() => useStore.getState().cancelOpJob()}
          >
            {job.cancelling ? "Останавливаю…" : "Отмена"}
          </button>
        )}
        <button
          type="button"
          className="op-panel__collapse"
          aria-label="Свернуть"
          data-tip="Свернуть"
          onClick={() => setCollapsed(true)}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
            <path
              d="M3.5 6 8 10.5 12.5 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      <div
        className={
          indeterminate ? "op-panel__bar op-panel__bar--indeterminate" : "op-panel__bar"
        }
        aria-hidden="true"
      >
        <span className="op-panel__fill" style={fillStyle} />
      </div>
      <div className="op-panel__meta">
        <span className="op-panel__detail">{detail}</span>
        {running && percent !== null && (
          <span className="op-panel__percent">{percent}%</span>
        )}
      </div>
    </section>
  );
}
