// Exercise the same parser, guards and controllers as a network request.
export function localRequest(app, format = 'json') {
  return async (url, payload) => {
    const response = await app.inject({
      method: payload ? 'POST' : 'GET', url, payload,
      headers: { host: 'localhost:4317', origin: 'http://localhost:4317', 'content-type': 'application/json' },
    });
    return [response.statusCode, format === 'json' ? response.json() : response.body];
  };
}
