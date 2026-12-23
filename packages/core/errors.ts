/** An error raised by the services, with the details some of them attach. */
export interface ServiceError extends Error {
  code?: string | number;
  url?: string;
  /** Pause until the engine's subscription quota resets. */
  quota?: import('./types.js').Waiting;
  /** Pause until the project's next day. */
  daily?: import('./types.js').Waiting;
  [detail: string]: any;
}

/** The value of a catch clause as an error. An error keeps its identity, so it can be completed and thrown again. */
export function asError(value: unknown): ServiceError {
  return value !== null && typeof value === 'object' && 'message' in value ? value as ServiceError : new Error(String(value));
}

export const errorMessage = (value: unknown) => asError(value).message;
