// Keeps the app in this browser, so that it opens without a connection (public/sw.js). Called
// once every screen's code has been fetched: those are the files it is told to keep.

export async function worksOffline(): Promise<void> {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;
    active?.postMessage({ using: performance.getEntriesByType("resource").map((file) => file.name) });
  } catch {
    // Not everywhere: a page opened through a certificate the browser doesn't know, or a
    // private window. The app works there as before, with a connection.
  }
}
