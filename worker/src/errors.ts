/** A refusal, as the HTTP API and the tools both answer it. */
export class HoraError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly id?: string,
  ) {
    super(message);
  }

  body(): Record<string, string> {
    return { error: this.code, message: this.message, ...(this.id === undefined ? {} : { id: this.id }) };
  }
}

export const invalid = (message: string) => new HoraError(400, "invalid_request", message);
export const notFound = () => new HoraError(404, "not_found", "Not found.");
export const conflict = () => new HoraError(409, "version_conflict", "This changed since it was read. Reload it before saving.");
export const forbidden = (message: string) => new HoraError(403, "forbidden", message);
