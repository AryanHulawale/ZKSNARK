// What a page or a program does when the server says it is asked too often (429): it waits as
// long as the server says, and asks again. The server did nothing yet, so any request can be
// sent twice.

type Answer = { status: number; headers: { get(name: string): string | null } };

const MOST_WAIT = 30; // s: a question is signed a minute at most before it reaches the server
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function patiently<T extends Answer>(send: () => Promise<T>, { times = 5, wait = sleep } = {}): Promise<T> {
  for (let i = 1; ; i++) {
    const answer = await send();
    if (answer.status !== 429 || i >= times) return answer;
    const seconds = Number(answer.headers.get("retry-after"));
    // A little more, and not the same for everybody, so that they don't all come back at once.
    await wait((Math.min(MOST_WAIT, seconds > 0 ? seconds : 1) + Math.random()) * 1000);
  }
}
