// On the hosted site there is no solver behind /api/solver, so send those calls to the helper on this
// laptop. The laptop start (localhost) keeps its own proxy.
if (!['127.0.0.1', 'localhost'].includes(location.hostname)) {
  const send = window.fetch.bind(window);
  window.fetch = (url, options) =>
    send(String(url).replace(/^\/api\/solver(?=\/)/, 'http://127.0.0.1:8765'), options);
}
