/** An error that is safe to show to the user: carries the HTTP status and message to answer with. */
export class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}
