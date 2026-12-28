/** A failed call, carrying the server's stable problem code and, for 429, the wait in seconds. */
export class ApiError extends Error {
  constructor(
    public code: string,
    public status: number,
    message: string,
    public retryAfter?: number,
    /** Per-field validation errors of a 422. */
    public fields: { field: string; code: string; message: string }[] = [],
  ) {
    super(message);
  }
}

type Problem =
  | {
      code?: string;
      detail?: string;
      title?: string;
      errors?: { field: string; code: string; message: string }[];
    }
  | undefined;

/** The ApiError for a failed response: its Problem code, message, Retry-After and field errors. */
export function failure(error: unknown, response: Response): ApiError {
  const p = error as Problem;
  const retry = Number(response.headers.get("Retry-After"));
  return new ApiError(
    p?.code ?? "internal",
    response.status,
    p?.detail ?? p?.title ?? "Request failed",
    retry > 0 ? retry : undefined,
    p?.errors ?? [],
  );
}
