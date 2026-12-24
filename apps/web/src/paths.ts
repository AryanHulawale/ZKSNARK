// The address of a screen, however it is written. The app used to be five pages whose
// addresses ended in .html, and those still work.

export function screenPath(pathname: string): string {
  const [screen = "", ...rest] = pathname.replace(/\.html$/, "").split("/").filter(Boolean);
  const name = screen.toLowerCase();
  return name === "" || name === "index" ? "/" : `/${[name, ...rest].join("/")}`;
}
