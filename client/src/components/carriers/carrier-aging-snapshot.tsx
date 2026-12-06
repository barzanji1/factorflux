import { useEffect, useRef, useState } from "react";
import "./carrier-aging-snapshot.css";

type AgingRow = { bucket: string; amount: number };

function dollars(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function categoryLabel(bucket: string) {
  return bucket === "Current" || /\bdays\b/i.test(bucket) ? bucket : `${bucket} days`;
}

function useAgingTextFit() {
  const segmentRef = useRef<HTMLDivElement>(null);
  const percentageRef = useRef<HTMLSpanElement>(null);
  const [fitsPercentage, setFitsPercentage] = useState(false);

  useEffect(() => {
    const segment = segmentRef.current;
    if (!segment) return;
    const measure = () => {
      const percentageWidth = percentageRef.current?.scrollWidth ?? Infinity;
      setFitsPercentage(segment.clientWidth >= percentageWidth + 18);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(segment);
    return () => observer.disconnect();
  }, []);

  return { segmentRef, percentageRef, fitsPercentage };
}

function AgingSegment({ row, total, color, first, last }: {
  row: AgingRow;
  total: number;
  color: string;
  first: boolean;
  last: boolean;
}) {
  const { segmentRef, percentageRef, fitsPercentage } = useAgingTextFit();
  const share = Number.isFinite(row.amount) && row.amount > 0 && Number.isFinite(total) && total > 0
    ? row.amount / total
    : 0;
  const percentage = share * 100;
  const percentageLabel = percentage > 0 && percentage < 0.01 ? "<0.01%" : `${percentage.toFixed(2)}%`;
  const title = `${row.bucket}: ${dollars(row.amount)} (${percentageLabel})`;

  return <div
      ref={segmentRef}
      className={`carrier-aging-segment${first ? " is-first" : ""}${last ? " is-last" : ""}`}
      style={{ flexBasis: `${share * 100}%`, backgroundColor: color }}
      title={title}
      role="img"
      tabIndex={0}
      aria-label={title}
      data-aging-segment={row.bucket}
    >
      <span ref={percentageRef} className="carrier-aging-measure" aria-hidden="true">{percentageLabel}</span>
      {fitsPercentage && <span className="carrier-aging-percentage">{percentageLabel}</span>}
    </div>;
}

function AgingCaption({ bucket, share }: { bucket: string; share: number }) {
  const trackRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(false);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const measure = () => setFits(track.clientWidth >= (labelRef.current?.scrollWidth ?? Infinity) + 6);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, []);

  return <span ref={trackRef} className="carrier-aging-caption-track" style={{ flexBasis: `${share * 100}%` }}>
    <span ref={labelRef} className={`carrier-aging-caption-label${fits ? "" : " is-hidden"}`}>
      {categoryLabel(bucket)}
    </span>
  </span>;
}

export function CarrierAgingSnapshot({ aging, total, colors, carrierProfile }: {
  aging: AgingRow[];
  total: number;
  colors: string[];
  carrierProfile: boolean;
}) {
  const positive = aging
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => Number.isFinite(row.amount) && row.amount > 0);
  const zero = aging.filter(row => !Number.isFinite(row.amount) || row.amount <= 0);
  const totalLabel = dollars(total);
  const summary = aging.map(row => `${row.bucket}: ${dollars(row.amount)}`).join("; ");

  return <div className={`carrier-aging-snapshot min-h-52 ${carrierProfile ? "is-profile" : "is-legacy"}${positive.length > 2 ? " is-dense" : ""}`}>
    <strong className="carrier-aging-total">{totalLabel}</strong>
    <div className="carrier-aging-bar-wrap">
      <div className="carrier-aging-bar" role="group" aria-label={`Aging distribution. ${summary}`}>
        {positive.map(({ row, index }, position) =>
          <AgingSegment
            key={row.bucket}
            row={row}
            total={total}
            color={colors[index] ?? colors[0]}
            first={position === 0}
            last={position === positive.length - 1}
          />,
        )}
      </div>
    </div>
    <div className="carrier-aging-captions" aria-hidden="true">
      {positive.map(({ row }) =>
        <AgingCaption key={row.bucket} bucket={row.bucket} share={Number.isFinite(row.amount) && total > 0 ? row.amount / total : 0} />,
      )}
    </div>
    <div className="carrier-aging-legend" aria-label="Aging balances">
      {positive.map(({ row, index }) => <div className="carrier-aging-legend-item" key={row.bucket}>
        <span className="carrier-aging-swatch" style={{ backgroundColor: colors[index] ?? colors[0] }} aria-hidden="true" />
        <span className="carrier-aging-legend-copy">
          <span>{categoryLabel(row.bucket)}</span>
          <strong>{dollars(row.amount)}</strong>
        </span>
      </div>)}
    </div>
    {zero.length > 0 && <div className="carrier-aging-zeroes">
      {zero.map(row => `${row.bucket}: ${dollars(Number.isFinite(row.amount) ? row.amount : 0)}`).join(" · ")}
    </div>}
  </div>;
}
