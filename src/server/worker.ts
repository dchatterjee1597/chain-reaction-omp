import { PRIMARY_ROOM_NAME } from "../shared/constants";

export { GameRoom } from "./game-room";

const API_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

function apiError(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: API_HEADERS });
}

function healthResponse(request: Request): Response {
  if (request.method !== "GET") {
    return apiError(405, "Method not allowed");
  }

  return Response.json(
    {
      status: "ok",
      service: "chain-reaction-omp",
      milestone: 0,
    },
    { headers: API_HEADERS },
  );
}

async function webSocketResponse(
  request: Request,
  env: Env,
): Promise<Response> {
  if (
    request.method !== "GET" ||
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
  ) {
    return apiError(426, "WebSocket upgrade required");
  }

  const url = new URL(request.url);
  const origin = request.headers.get("Origin");

  if (origin === null || origin !== url.origin) {
    return apiError(403, "Origin not allowed");
  }

  const room = env.GAME_ROOM.getByName(PRIMARY_ROOM_NAME);
  return room.fetch(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/api/health") {
        return healthResponse(request);
      }

      if (url.pathname === "/api/ws") {
        return await webSocketResponse(request, env);
      }

      return apiError(404, "API route not found");
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "unhandled_api_error",
          method: request.method,
          path: url.pathname,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return apiError(500, "Internal server error");
    }
  },
} satisfies ExportedHandler<Env>;
