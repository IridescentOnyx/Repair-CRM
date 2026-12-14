// Talks to the Express server that serves these pages.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let onUnauthorized = () => {};

// The app sets this so any 401 from a data route brings back the sign-in screen.
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler;
}

export async function request(url, { method = 'GET', body } = {}) {
  const options = { method, headers: {} };
  if (body instanceof FormData) {
    options.body = body; // The browser sets the multipart boundary itself.
  } else if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }

  let result = null;
  if (response.status !== 204 && (response.headers.get('content-type') || '').includes('application/json')) {
    result = await response.json().catch(() => null);
  }
  if (response.status === 401 && !url.startsWith('/auth/')) onUnauthorized();
  if (!response.ok) throw new ApiError(response.status, result?.error || `Request failed (${response.status})`);
  return result;
}

export const api = {
  get: url => request(url),
  post: (url, body) => request(url, { method: 'POST', body }),
  patch: (url, body) => request(url, { method: 'PATCH', body }),
  delete: url => request(url, { method: 'DELETE' }),
};
