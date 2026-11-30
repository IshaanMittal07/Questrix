import {
  CATEGORY_TINT,
  HEX_BADGE_PATH,
  ICON_ART,
  type HabitIconKey,
  isHabitIconKey,
} from "@/lib/habits/icon-art";

type Props = {
  icon: string | null | undefined;
  /** Badge size in px (the glyph is scaled to match). */
  size?: number;
  /** Draws the glyph alone, without the hex badge. */
  bare?: boolean;
  className?: string;
};

/**
 * A habit's icon in the Questrix hex badge, tinted by the icon's category
 * (#121). Decorative: the habit's title always sits beside it, so it's
 * hidden from assistive tech. Unknown values (an old cached row) draw the
 * neutral "star".
 */
export function HabitIcon({ icon, size = 40, bare = false, className }: Props) {
  const key: HabitIconKey = isHabitIconKey(icon) ? icon : "star";
  const art = ICON_ART[key];
  const tint = CATEGORY_TINT[art.category];
  const glyph = (
    <g
      fill="none"
      stroke={tint}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {art.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </g>
  );
  if (bare) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        className={className}
        data-icon={key}
      >
        {glyph}
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={className}
      data-icon={key}
    >
      <path
        d={HEX_BADGE_PATH}
        fill={tint}
        fillOpacity={0.16}
        stroke={tint}
        strokeOpacity={0.55}
        strokeWidth={1.5}
      />
      <g transform="translate(9 9) scale(1.25)">{glyph}</g>
    </svg>
  );
}
