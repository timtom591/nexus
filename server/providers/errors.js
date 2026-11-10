'use strict';

// Shared error codes for provider calls. Every error carries a fixed `code` (and `status` for HTTP
// failures) so logs and the CLI can say what went wrong without printing prompts, transcripts,
// response bodies or keys. Messages are fixed strings too.
//
//   PROVIDER_AUTH         401/403: key missing, wrong or not allowed
//   PROVIDER_RATE_LIMIT   429: rate limit or out of credit
//   PROVIDER_OVERLOADED   529, or an "overloaded_error" body: provider busy, try later
//   PROVIDER_SERVER       other 5xx
//   PROVIDER_HTTP         any other non-2xx (e.g. 400 bad request)
//   PROVIDER_TIMEOUT      no reply within the timeout
//   PROVIDER_NETWORK      could not reach the provider
//   PROVIDER_BAD_RESPONSE 2xx but the body was not JSON

function providerError(message, code, status) {
  const e = new Error(message);
  e.code = code;
  if (status) e.status = status;
  return e;
}

function networkError(label, err) {
  const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
  return providerError(`${label} request failed`, timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK');
}

function codeForStatus(status, errorType) {
  if (status === 401 || status === 403) return 'PROVIDER_AUTH';
  if (status === 429) return 'PROVIDER_RATE_LIMIT';
  if (status === 529 || errorType === 'overloaded_error') return 'PROVIDER_OVERLOADED';
  if (status >= 500) return 'PROVIDER_SERVER';
  return 'PROVIDER_HTTP';
}

// Reads only the error *type* from a failed response (e.g. "overloaded_error"). The body itself is
// never kept, logged or put in the message.
async function httpError(label, res) {
  let errorType;
  try {
    const body = await res.json();
    if (body && body.error && typeof body.error.type === 'string') errorType = body.error.type;
  } catch {
    // Body not JSON: the status alone decides.
  }
  return providerError(`${label} provider returned ${res.status}`, codeForStatus(res.status, errorType), res.status);
}

module.exports = { providerError, networkError, httpError, codeForStatus };
