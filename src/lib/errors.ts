export class ConflictError extends Error {
  constructor(public code: string, msg: string) { super(msg); this.name = 'ConflictError'; }
}
