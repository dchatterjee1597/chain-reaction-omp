import { resolveMove } from "../../src/engine";
import { applyRoomCommand } from "../../src/server/room/domain";
import {
  ROOM_MODEL_VERSION,
  VERSION_ONE_PALETTE,
} from "../../src/server/room/constants";
import type {
  DomainServices,
  EntropyChannel,
  IdKind,
  InternalActor,
  Participant,
  RoomAggregate,
  RoomCommand,
} from "../../src/server/room/types";

type ServiceOptions = Readonly<{
  now?: number;
  turnDraws?: readonly number[];
  colourDraws?: readonly number[];
  resolveEngineMove?: DomainServices["resolveEngineMove"];
}>;

export function createTestServices(
  options: ServiceOptions = {},
): DomainServices {
  const counters = new Map<IdKind, number>();
  const draws: Record<EntropyChannel, number[]> = {
    TURN_ORDER: [...(options.turnDraws ?? [])],
    COLOUR: [...(options.colourDraws ?? [])],
  };
  return {
    now: options.now ?? 1_000_000,
    createOpaqueId(kind): string {
      const count = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, count);
      return `${kind.toLowerCase()}-${String(count)}`;
    },
    nextUint32(channel): number {
      return draws[channel].shift() ?? 0;
    },
    resolveEngineMove: options.resolveEngineMove ?? resolveMove,
  };
}

export function createParticipant(
  index: number,
  overrides: Partial<Participant> = {},
): Participant {
  const isAdmin = index === 0;
  const id = isAdmin ? "admin" : `player-${String(index)}`;
  return {
    id,
    isAdmin,
    username: isAdmin ? "Admin" : `Player ${String(index)}`,
    usernameKey: isAdmin ? "admin" : `player ${String(index)}`,
    connected: true,
    lobbyRole: "PLAYING",
    ready: true,
    approvedAt: 100 + index,
    ...overrides,
  };
}

export function createReadyLobby(playerCount = 2): RoomAggregate {
  return {
    room: {
      modelVersion: ROOM_MODEL_VERSION,
      roomRevision: 0,
      phase: "LOBBY",
      participants: Array.from({ length: playerCount }, (_, index) =>
        createParticipant(index),
      ),
      pendingAdmissions: [],
      adminConnected: true,
      adminHoldExpiresAt: null,
      match: null,
    },
    deadlines: [],
    exceptionalDiagnostics: [],
  };
}

export function actorFor(
  aggregate: RoomAggregate,
  participantId: string,
): InternalActor {
  return aggregate.room.participants.find(
    (participant) => participant.id === participantId,
  )?.isAdmin
    ? { type: "ADMIN", participantId }
    : { type: "PARTICIPANT", participantId };
}

export function startReadyLobby(
  aggregate: RoomAggregate,
  services: DomainServices = createTestServices(),
): RoomAggregate {
  const transition = applyRoomCommand(
    aggregate,
    {
      type: "START_GAME",
      clientActionId: "start-action",
      actor: { type: "ADMIN", participantId: "admin" },
    },
    services,
  );
  if (!transition.mutated) {
    throw new Error(`Start fixture failed: ${transition.result.status}`);
  }
  return transition.aggregate;
}

export function placeCurrentPlayer(
  aggregate: RoomAggregate,
  services: DomainServices,
  row = 2,
  column = 5,
): RoomAggregate {
  const match = aggregate.room.match;
  if (match === null) {
    throw new Error("Place fixture requires a match.");
  }
  const currentPlayer = match.players[match.currentTurnOrderIndex];
  if (currentPlayer === undefined) {
    throw new Error("Place fixture requires a current player.");
  }
  const command: RoomCommand = {
    type: "PLACE_ORB",
    clientActionId: "place-action",
    actor: actorFor(aggregate, currentPlayer.participantId),
    matchId: match.matchId,
    turnNumber: match.turnNumber,
    row,
    column,
  };
  const transition = applyRoomCommand(aggregate, command, services);
  if (!transition.mutated) {
    throw new Error(`Place fixture failed: ${transition.result.status}`);
  }
  return transition.aggregate;
}

export const EXPECTED_PALETTE = VERSION_ONE_PALETTE;
