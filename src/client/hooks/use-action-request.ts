import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, createClientActionId } from "../api/client";

export type ActionOperation = (
  clientActionId: string,
  signal: AbortSignal,
) => Promise<unknown>;

type Attempt = Readonly<{
  clientActionId: string;
  operation: ActionOperation;
}>;

export type ActionRequest = Readonly<{
  pending: boolean;
  error: ApiError | null;
  run: (operation: ActionOperation) => void;
  retry: () => void;
  clearError: () => void;
}>;

export function useActionRequest(onSuccess: () => void): ActionRequest {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const attemptRef = useRef<Attempt | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const onSuccessRef = useRef(onSuccess);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, []);

  const execute = useCallback((attempt: Attempt): void => {
    if (controllerRef.current !== null) {
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    attemptRef.current = attempt;
    setPending(true);
    setError(null);
    void attempt
      .operation(attempt.clientActionId, controller.signal)
      .then(() => {
        if (mountedRef.current && !controller.signal.aborted) {
          attemptRef.current = null;
          onSuccessRef.current();
        }
      })
      .catch((caught: unknown) => {
        if (mountedRef.current && !controller.signal.aborted) {
          setError(caught instanceof ApiError ? caught : new ApiError(0));
        }
      })
      .finally(() => {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
        if (mountedRef.current) {
          setPending(false);
        }
      });
  }, []);

  return {
    pending,
    error,
    run(operation): void {
      execute({ clientActionId: createClientActionId(), operation });
    },
    retry(): void {
      if (attemptRef.current !== null) {
        execute(attemptRef.current);
      }
    },
    clearError(): void {
      setError(null);
      attemptRef.current = null;
    },
  };
}
