import {
  HEARTBEAT_INTERVAL_MS,
  PROTOCOL_VERSION,
  WEB_SOCKET_CLOSE_CODES,
  parseServerEvent,
  type ClientAction,
  type FullSnapshot,
  type ServerEvent,
} from "../../shared/protocol";

export type RealtimeConnectionState =
  | "CONNECTING"
  | "CONNECTED"
  | "RECONNECTING"
  | "RETRY_REQUIRED"
  | "DUPLICATE_TAB"
  | "SESSION_INVALIDATED"
  | "TECHNICAL_UNAVAILABLE"
  | "PROTOCOL_MISMATCH";

export type RealtimeSynchronizationState =
  "AWAITING_SNAPSHOT" | "SYNCHRONIZED" | "RECOVERING_GAP";

export type RealtimeTransportSnapshot = Readonly<{
  connectionState: RealtimeConnectionState;
  synchronizationState: RealtimeSynchronizationState;
  protocolVersion: typeof PROTOCOL_VERSION;
  roomRevision: number | null;
  fullSnapshot: FullSnapshot | null;
  reconnectAttempt: number;
  activeMatchId: string | null;
}>;

export type RealtimeTransport = Readonly<{
  getState: () => RealtimeTransportSnapshot;
  send: (action: ClientAction) => boolean;
  retry: () => void;
  stop: () => void;
}>;

export type RealtimeEventContext = Readonly<{
  fullSnapshotBeforeEvent: FullSnapshot | null;
  roomRevisionBeforeEvent: number | null;
  activeMatchIdBeforeEvent: string | null;
}>;

type VisibilitySource = Readonly<{
  hidden: boolean;
  addEventListener: (type: "visibilitychange", listener: () => void) => void;
  removeEventListener: (type: "visibilitychange", listener: () => void) => void;
}>;

type LocationSource = Readonly<{ protocol: string; host: string }>;

type RealtimeTransportOptions = Readonly<{
  onState: (state: RealtimeTransportSnapshot) => void;
  onEvent?:
    ((event: ServerEvent, context: RealtimeEventContext) => void) | undefined;
  onSnapshot?: ((snapshot: FullSnapshot) => void) | undefined;
  createWebSocket?: ((url: string) => WebSocket) | undefined;
  visibility?: VisibilitySource | undefined;
  location?: LocationSource | undefined;
  random?: (() => number) | undefined;
  heartbeatIntervalMs?: number | undefined;
  maximumReconnectAttempts?: number | undefined;
}>;

const RECONNECT_BASE_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000];
const WEB_SOCKET_OPEN = 1;
const WEB_SOCKET_CLOSING = 2;

export function createRealtimeTransport(
  options: RealtimeTransportOptions,
): RealtimeTransport {
  const visibility = options.visibility ?? document;
  const locationSource = options.location ?? window.location;
  const createSocket =
    options.createWebSocket ?? ((url: string): WebSocket => new WebSocket(url));
  const random = options.random ?? Math.random;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;
  const maximumReconnectAttempts = options.maximumReconnectAttempts ?? 8;

  let stopped = false;
  let terminal = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let snapshotRequestPending = false;
  let snapshot: RealtimeTransportSnapshot = {
    connectionState: "CONNECTING",
    synchronizationState: "AWAITING_SNAPSHOT",
    protocolVersion: PROTOCOL_VERSION,
    roomRevision: null,
    fullSnapshot: null,
    reconnectAttempt: 0,
    activeMatchId: null,
  };

  const publish = (patch: Partial<RealtimeTransportSnapshot>): void => {
    snapshot = { ...snapshot, ...patch };
    options.onState(snapshot);
  };

  const clearReconnect = (): void => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearHeartbeat = (): void => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const sendRaw = (action: ClientAction): boolean => {
    if (socket?.readyState !== WEB_SOCKET_OPEN) {
      return false;
    }
    socket.send(JSON.stringify(action));
    return true;
  };

  const requestSnapshot = (
    synchronizationState: Exclude<RealtimeSynchronizationState, "SYNCHRONIZED">,
  ): void => {
    if (snapshotRequestPending) {
      return;
    }
    snapshotRequestPending = true;
    publish({ synchronizationState });
    if (
      !sendRaw({
        protocolVersion: PROTOCOL_VERSION,
        type: "REQUEST_FULL_SNAPSHOT",
        payload: {},
      })
    ) {
      snapshotRequestPending = false;
    }
  };

  const startHeartbeat = (): void => {
    clearHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (socket?.readyState === WEB_SOCKET_OPEN) {
        sendRaw({
          protocolVersion: PROTOCOL_VERSION,
          type: "CLIENT_HEARTBEAT",
          payload: { clientTimestamp: Date.now() },
        });
      }
    }, heartbeatIntervalMs);
  };

  const scheduleReconnect = (): void => {
    clearReconnect();
    if (stopped || terminal) {
      return;
    }
    if (snapshot.reconnectAttempt >= maximumReconnectAttempts) {
      publish({
        connectionState: "RETRY_REQUIRED",
        synchronizationState: "AWAITING_SNAPSHOT",
      });
      return;
    }
    const attempt = snapshot.reconnectAttempt + 1;
    const base =
      RECONNECT_BASE_DELAYS_MS[
        Math.min(attempt - 1, RECONNECT_BASE_DELAYS_MS.length - 1)
      ] ?? 15_000;
    const jittered = Math.min(
      15_000,
      Math.max(0, Math.round(base * (0.8 + random() * 0.4))),
    );
    publish({
      connectionState: "RECONNECTING",
      synchronizationState: "AWAITING_SNAPSHOT",
      reconnectAttempt: attempt,
    });
    reconnectTimer = setTimeout(connect, jittered);
  };

  const handleTerminalEvent = (event: ServerEvent): boolean => {
    if (event.type === "DUPLICATE_SESSION") {
      terminal = true;
      clearHeartbeat();
      clearReconnect();
      publish({ connectionState: "DUPLICATE_TAB" });
      return true;
    }
    if (event.type === "SESSION_INVALIDATED") {
      terminal = true;
      clearHeartbeat();
      clearReconnect();
      publish({ connectionState: "SESSION_INVALIDATED" });
      return true;
    }
    if (event.type === "PROTOCOL_MISMATCH") {
      terminal = true;
      clearHeartbeat();
      clearReconnect();
      publish({ connectionState: "PROTOCOL_MISMATCH" });
      return true;
    }
    return false;
  };

  const handleEvent = (event: ServerEvent): void => {
    const context: RealtimeEventContext = {
      fullSnapshotBeforeEvent: snapshot.fullSnapshot,
      roomRevisionBeforeEvent: snapshot.roomRevision,
      activeMatchIdBeforeEvent: snapshot.activeMatchId,
    };
    if (handleTerminalEvent(event)) {
      options.onEvent?.(event, context);
      return;
    }
    if (event.type === "FULL_SNAPSHOT") {
      if (
        snapshot.roomRevision !== null &&
        event.roomRevision < snapshot.roomRevision
      ) {
        return;
      }
      const fullSnapshot = event.payload.snapshot;
      const matchId =
        fullSnapshot.category === "ADMIN" || fullSnapshot.category === "GUEST"
          ? (fullSnapshot.match?.matchId ?? null)
          : null;
      snapshotRequestPending = false;
      publish({
        connectionState: "CONNECTED",
        synchronizationState: "SYNCHRONIZED",
        roomRevision: event.roomRevision,
        fullSnapshot,
        reconnectAttempt: 0,
        activeMatchId: matchId,
      });
      options.onSnapshot?.(fullSnapshot);
      options.onEvent?.(event, context);
      return;
    }
    if (
      snapshot.roomRevision !== null &&
      event.roomRevision < snapshot.roomRevision
    ) {
      return;
    }
    if (snapshot.roomRevision === null) {
      requestSnapshot("AWAITING_SNAPSHOT");
      return;
    }
    if (snapshot.synchronizationState !== "SYNCHRONIZED") {
      return;
    }
    if (event.roomRevision > snapshot.roomRevision + 1) {
      requestSnapshot("RECOVERING_GAP");
      return;
    }
    if (
      snapshot.activeMatchId !== null &&
      event.matchId !== null &&
      event.matchId !== snapshot.activeMatchId &&
      event.type !== "GAME_STARTED"
    ) {
      return;
    }
    let activeMatchId = snapshot.activeMatchId;
    if (event.type === "ROOM_RESET") {
      activeMatchId = null;
    } else if (event.type === "GAME_STARTED") {
      activeMatchId = event.payload.match.matchId;
    }
    publish({ roomRevision: event.roomRevision, activeMatchId });
    options.onEvent?.(event, context);
  };

  const onMessage = (event: MessageEvent<unknown>): void => {
    if (typeof event.data !== "string") {
      socket?.close(
        WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
        "Invalid server message",
      );
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(event.data) as unknown;
    } catch {
      socket?.close(
        WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
        "Invalid server message",
      );
      return;
    }
    const parsed = parseServerEvent(value);
    if (parsed === null) {
      socket?.close(
        WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
        "Invalid server message",
      );
      return;
    }
    handleEvent(parsed);
  };

  const onOpen = (): void => {
    startHeartbeat();
  };

  const onClose = (event: CloseEvent): void => {
    clearHeartbeat();
    socket = null;
    snapshotRequestPending = false;
    if (event.code === WEB_SOCKET_CLOSE_CODES.TECHNICAL_UNAVAILABLE) {
      terminal = true;
      clearReconnect();
      publish({
        connectionState: "TECHNICAL_UNAVAILABLE",
        synchronizationState: "AWAITING_SNAPSHOT",
      });
      return;
    }
    if (!stopped && !terminal) {
      scheduleReconnect();
    }
  };

  const onError = (): void => {
    if (socket !== null && socket.readyState < WEB_SOCKET_CLOSING) {
      socket.close();
    }
  };

  function connect(): void {
    clearReconnect();
    if (stopped || terminal || socket !== null) {
      return;
    }
    publish({
      connectionState:
        snapshot.reconnectAttempt === 0 ? "CONNECTING" : "RECONNECTING",
      synchronizationState: "AWAITING_SNAPSHOT",
    });
    const scheme = locationSource.protocol === "https:" ? "wss:" : "ws:";
    const nextSocket = createSocket(`${scheme}//${locationSource.host}/api/ws`);
    socket = nextSocket;
    nextSocket.addEventListener("open", onOpen);
    nextSocket.addEventListener("message", onMessage);
    nextSocket.addEventListener("close", onClose);
    nextSocket.addEventListener("error", onError);
  }

  const onVisibilityChange = (): void => {
    if (
      !visibility.hidden &&
      !stopped &&
      !terminal &&
      snapshot.connectionState !== "CONNECTED"
    ) {
      clearReconnect();
      if (socket !== null && socket.readyState < WEB_SOCKET_CLOSING) {
        socket.close();
      } else {
        socket = null;
        connect();
      }
    }
  };

  visibility.addEventListener("visibilitychange", onVisibilityChange);
  options.onState(snapshot);
  connect();

  return {
    getState(): RealtimeTransportSnapshot {
      return snapshot;
    },
    send(action): boolean {
      if (
        action.type === "CLIENT_HEARTBEAT" ||
        action.type === "REQUEST_FULL_SNAPSHOT"
      ) {
        return sendRaw(action);
      }
      return (
        snapshot.connectionState === "CONNECTED" &&
        snapshot.synchronizationState === "SYNCHRONIZED" &&
        sendRaw(action)
      );
    },
    retry(): void {
      if (stopped || terminal) {
        return;
      }
      publish({
        reconnectAttempt: 0,
        connectionState: "RECONNECTING",
        synchronizationState: "AWAITING_SNAPSHOT",
      });
      clearReconnect();
      connect();
    },
    stop(): void {
      if (stopped) {
        return;
      }
      stopped = true;
      clearReconnect();
      clearHeartbeat();
      visibility.removeEventListener("visibilitychange", onVisibilityChange);
      if (socket !== null) {
        socket.removeEventListener("open", onOpen);
        socket.removeEventListener("message", onMessage);
        socket.removeEventListener("close", onClose);
        socket.removeEventListener("error", onError);
        if (socket.readyState < WEB_SOCKET_CLOSING) {
          socket.close(
            WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
            "Client shutdown",
          );
        }
      }
      socket = null;
    },
  };
}
