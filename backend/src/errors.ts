export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function invalid(code: string, message: string): never {
  throw new ApiError(400, code, message);
}
