import { useId } from "react";
import { teamColors } from "../lib/teams";

// silhueta de camisa de futebol: ombros, mangas curtas e corpo reto
const SHIRT =
  "M70 22 L52 28 L22 48 L34 78 L50 70 L50 180 L150 180 L150 70 L166 78 L178 48 L148 28 L130 22 Q100 44 70 22 Z";

// a camisa desenhada nas cores do time, para quando ela não tem foto
export function ShirtArt({ team, className = "" }: { team: string; className?: string }) {
  const id = useId();
  const clip = `shirt-${id}`;
  const shade = `shade-${id}`;
  const { base, accent, third, pattern } = teamColors(team);

  return (
    <svg viewBox="0 0 200 200" className={className} role="img" aria-label={`Camisa do ${team}`}>
      <defs>
        <clipPath id={clip}>
          <path d={SHIRT} />
        </clipPath>
        <linearGradient id={shade} x1="0" x2="1">
          <stop offset="0" stopColor="#000" stopOpacity="0.12" />
          <stop offset="0.5" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.12" />
        </linearGradient>
      </defs>

      <ellipse cx="100" cy="186" rx="56" ry="6" fill="#0d4bb8" opacity="0.12" />

      <g clipPath={`url(#${clip})`}>
        <rect width="200" height="200" fill={base} />

        {pattern === "vertical" &&
          [0, 1, 2, 3, 4, 5, 6].map((i) => (
            <rect key={i} x={50 + i * 15} y="0" width="8" height="200" fill={third && i % 2 === 1 ? third : accent} />
          ))}

        {pattern === "horizontal" &&
          [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <rect key={i} x="0" y={30 + i * 20} width="200" height="10" fill={third && i % 2 === 1 ? third : accent} />
          ))}

        {pattern === "sash" && <path d="M40 40 L70 30 L170 170 L140 185 Z" fill={accent} />}

        {/* punhos das mangas */}
        <path d="M22 48 L34 78 L41 74 L29 45 Z M178 48 L166 78 L159 74 L171 45 Z" fill={accent} opacity="0.9" />

        <rect width="200" height="200" fill={`url(#${shade})`} />
      </g>

      {/* gola */}
      <path d="M70 22 Q100 44 130 22" fill="none" stroke={accent} strokeWidth="6" strokeLinecap="round" />
      <path d={SHIRT} fill="none" stroke="#0f172a" strokeOpacity="0.18" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}
