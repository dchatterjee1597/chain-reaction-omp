import type { LobbyPrerequisites } from "../api/types";

const REQUIREMENTS = [
  ["adminConnectedAndReady", "Admin is connected and ready to play"],
  ["playingParticipantCountValid", "2–8 participants are selected to play"],
  ["usernamesUnique", "All usernames are unique"],
  ["allPlayingParticipantsReady", "All selected players are ready"],
] as const;

export function PrerequisiteChecklist({
  prerequisites,
}: Readonly<{ prerequisites: LobbyPrerequisites }>) {
  return (
    <ul className="prerequisite-list" aria-label="Game-start requirements">
      {REQUIREMENTS.map(([key, label]) => {
        const satisfied = prerequisites[key];
        return (
          <li
            key={key}
            className={
              satisfied ? "requirement requirement--met" : "requirement"
            }
          >
            <span className="requirement__icon" aria-hidden="true">
              {satisfied ? "✓" : "×"}
            </span>
            <span>
              {label} — {satisfied ? "satisfied" : "not yet satisfied"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
