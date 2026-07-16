import type { DomainServices, EntropyChannel, IdKind } from "./types";
import { resolveMove } from "../../engine";

function createOpaqueId(_kind: IdKind): string {
  return crypto.randomUUID();
}

function nextUint32(_channel: EntropyChannel): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  const value = values[0];
  if (value === undefined) {
    throw new Error("Secure entropy did not return a value.");
  }
  return value;
}

export function createProductionDomainServices(now: number): DomainServices {
  return { now, createOpaqueId, nextUint32, resolveEngineMove: resolveMove };
}
