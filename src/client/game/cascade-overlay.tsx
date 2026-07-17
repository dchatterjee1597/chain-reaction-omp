import type { CSSProperties } from "react";

import type { PublicMatchParticipant } from "../../shared/protocol";
import type { TravellingOrb } from "./presentation";

type TravellerStyle = CSSProperties &
  Readonly<{
    "--travel-x": string;
    "--travel-y": string;
    "--orb-colour": string;
    "--travel-duration": `${number}ms`;
  }>;

export function CascadeOverlay({
  travellers,
  players,
  travelMs,
}: Readonly<{
  travellers: readonly TravellingOrb[];
  players: readonly PublicMatchParticipant[];
  travelMs: number;
}>) {
  const colours = new Map(
    players.map(
      ({ participantId, colour }) => [participantId, colour] as const,
    ),
  );
  return (
    <div className="cascade-overlay" aria-hidden="true" data-cascade-overlay>
      {travellers.map((traveller) => {
        const duration = String(travelMs) as `${number}`;
        const style: TravellerStyle = {
          gridRowStart: traveller.sourceRow + 1,
          gridColumnStart: traveller.sourceColumn + 1,
          "--travel-x": `calc(${String(traveller.deltaColumn)} * (100% + 1px))`,
          "--travel-y": `calc(${String(traveller.deltaRow)} * (100% + 1px))`,
          "--orb-colour": colours.get(traveller.ownerPlayerId) ?? "#F4F6FF",
          "--travel-duration": `${duration}ms`,
        };
        return (
          <span
            className="cascade-traveller"
            style={style}
            key={traveller.key}
            data-traveller-key={traveller.key}
          >
            <span className="orb-sphere" />
          </span>
        );
      })}
    </div>
  );
}
