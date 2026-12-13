export class UpstreamError extends Error {
  constructor(message, {
    status = 502,
    code = "upstream_error",
    type = "upstream_error",
    retryable = false,
    provider = null,
    upstreamStatus = null,
    detail = null,
  } = {}) {
    super(message);
    this.name = "UpstreamError";
    this.status = status;
    this.code = code;
    this.type = type;
    this.retryable = retryable;
    this.provider = provider;
    this.upstreamStatus = upstreamStatus;
    this.detail = detail;
  }
}

export function isRetryableStatus(status) {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export function friendlyStatus(status) {
  if (status === 400) return 400;
  if (status === 401 || status === 403) return 502;
  if (status === 404) return 404;
  if (status === 429) return 429;
  if (status >= 500) return 502;
  return status || 502;
}
