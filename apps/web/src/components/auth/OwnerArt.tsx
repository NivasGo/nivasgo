/**
 * The owner log in and sign-up picture (Srini, owner walk fixes 2026-12-07: "a PG/hostel-owner image, shared room
 * or warden desk, no hotel look"): a shared room drawn in the brand tokens: two single cots with coral blankets,
 * a steel locker unit, a window and a ceiling fan. Vector, so nothing to license, strip or compress, and it stays
 * sharp at every size. `crop` shows the band with the beds (the slim banner on phones).
 */
export function OwnerArt({ crop = false, className }: { crop?: boolean; className?: string }) {
  return (
    <svg
      viewBox={crop ? "0 330 800 300" : "0 0 800 800"}
      preserveAspectRatio="xMidYMid slice"
      className={className}
      aria-hidden
      focusable="false"
    >
      {/* Wall, floor and skirting. */}
      <rect x="0" y="0" width="800" height="560" className="fill-accent-tint" />
      <rect x="0" y="560" width="800" height="240" className="fill-surface-subtle" />
      <rect x="0" y="552" width="800" height="10" className="fill-line" />
      {/* Ceiling fan. */}
      <rect x="397" y="0" width="6" height="64" className="fill-ink-muted" />
      <rect x="300" y="62" width="200" height="10" rx="5" className="fill-ink-muted" />
      <circle cx="400" cy="67" r="14" className="fill-ink" />
      {/* Window with four panes and a sill. */}
      <rect x="150" y="136" width="220" height="200" rx="8" className="fill-ink-hover" />
      <rect x="162" y="148" width="92" height="82" rx="3" className="fill-surface" />
      <rect x="266" y="148" width="92" height="82" rx="3" className="fill-surface" />
      <rect x="162" y="242" width="92" height="82" rx="3" className="fill-surface" />
      <rect x="266" y="242" width="92" height="82" rx="3" className="fill-surface" />
      <rect x="140" y="334" width="240" height="10" rx="4" className="fill-line-input" />
      {/* Two single cots, side view: headboard, footboard, rail, mattress, pillow, blanket. */}
      {[40, 300].map((x) => (
        <g key={x}>
          <rect x={x} y="420" width="12" height="190" rx="4" className="fill-ink" />
          <rect x={x + 198} y="470" width="12" height="140" rx="4" className="fill-ink" />
          <rect x={x} y="528" width="210" height="12" rx="4" className="fill-ink" />
          <rect x={x + 12} y="494" width="186" height="34" rx="6" className="fill-surface" />
          <rect
            x={x + 18}
            y="478"
            width="58"
            height="24"
            rx="10"
            className="fill-surface stroke-line-input"
            strokeWidth="2"
          />
          <rect x={x + 88} y="488" width="114" height="42" rx="6" className="fill-accent" />
          <rect x={x + 88} y="488" width="114" height="10" rx="5" className="fill-accent-text" />
        </g>
      ))}
      {/* A suitcase under the first cot, a bag under the second. */}
      <rect x="120" y="570" width="80" height="40" rx="6" className="fill-ink-hover" />
      <rect x="146" y="562" width="28" height="10" rx="4" className="fill-ink" />
      <rect x="390" y="580" width="60" height="30" rx="10" className="fill-ink-muted" />
      {/* Locker unit: four doors with vents and handles. */}
      <rect x="570" y="250" width="190" height="360" rx="8" className="fill-line-input" />
      {[
        [580, 260],
        [670, 260],
        [580, 435],
        [670, 435],
      ].map(([x = 0, y = 0]) => (
        <g key={`${x}-${y}`}>
          <rect x={x} y={y} width="80" height="165" rx="4" className="fill-surface-subtle" />
          {[0, 1, 2].map((i) => (
            <rect
              key={i}
              x={x + 16}
              y={y + 16 + i * 10}
              width="48"
              height="4"
              rx="2"
              className="fill-line-input"
            />
          ))}
          <rect x={x + 62} y={y + 70} width="8" height="28" rx="3" className="fill-ink" />
        </g>
      ))}
      {/* Room number plate on the locker unit: the coral step from the logo. */}
      <rect x="625" y="222" width="80" height="22" rx="6" className="fill-ink" />
      <rect x="645" y="230" width="40" height="6" rx="3" className="fill-accent" />
    </svg>
  );
}
