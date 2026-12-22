/** A refusal with the HTTP status the route should answer. */
export class InternetsperreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'InternetsperreError'
  }
}
