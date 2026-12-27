// Preloaded only in the disposable integration server. Send provider replies
// to the same loopback fixture as the model and reject all public fetches.
const local = new URL(process.env.OPENAI_BASE_URL);
if (local.hostname !== "127.0.0.1") throw new Error("Expected a local integration fixture.");
const nativeFetch = global.fetch;
global.fetch = (request, init) => {
  const url = new URL(request.url || request);
  if (["api.telegram.org", "graph.facebook.com"].includes(url.hostname)) {
    return nativeFetch(new URL("/reply/" + url.hostname, local), init);
  }
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("External traffic disabled.");
  return nativeFetch(request, init);
};
