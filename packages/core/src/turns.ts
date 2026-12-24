// Lets other work have its turn in the middle of a long calculation. A timer would do the
// same, but a browser makes those wait a second or more in a tab that isn't showing.
export function letOthersWork(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
