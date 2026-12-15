/** Error envelope — mirrors FastAPI's two shapes:
 *
 *  - HTTPException        → `{"detail": "<message>"}` (4xx/5xx raised by code)
 *  - RequestValidationError → `{"detail": [{loc, msg, type, ...}]}` (422)
 *
 * Throwing `ApiError` anywhere in a handler produces the matching envelope
 * via the global `onError` hook in index.ts.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: unknown,
  ) {
    super(typeof detail === 'string' ? detail : 'API error');
    this.name = 'ApiError';
  }
}

/** Raise an HTTP error with a FastAPI-style `{"detail": string}` body. */
export function httpError(status: number, detail: string): never {
  throw new ApiError(status, detail);
}

export interface FieldError {
  loc: (string | number)[];
  msg: string;
  type: string;
  input?: unknown;
}

/** Raise a 422 with a FastAPI-style validation-error list. */
export function validationError(errors: FieldError | FieldError[]): never {
  throw new ApiError(422, Array.isArray(errors) ? errors : [errors]);
}

/** Single-field shorthand: `validationError('body', 'email', 'msg')`. */
export function fieldError(
  where: 'body' | 'query' | 'path',
  field: string,
  msg: string,
  type = 'value_error',
  input?: unknown,
): never {
  const e: FieldError = { loc: [where, field], msg, type };
  if (input !== undefined) e.input = input;
  throw new ApiError(422, [e]);
}
