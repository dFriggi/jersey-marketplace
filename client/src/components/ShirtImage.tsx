import { useState } from "react";
import { ShirtArt } from "./ShirtArt";

// a foto da camisa; sem foto, ou se ela não carregar, a camisa desenhada nas cores do time
export function ShirtImage({
  photos,
  team,
  season,
  className = "",
}: {
  photos: string[];
  team: string;
  season: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const photo = photos[0];

  return (
    <div
      className={`flex items-center justify-center overflow-hidden bg-gradient-to-b from-white to-brand-mist ${className}`}
    >
      {photo && !failed ? (
        <img
          src={photo}
          alt={`Camisa do ${team} ${season}`}
          loading="lazy"
          className="h-full w-full object-contain p-3 mix-blend-multiply"
          onError={() => setFailed(true)}
        />
      ) : (
        <ShirtArt team={team} className="h-4/5 w-4/5" />
      )}
    </div>
  );
}
