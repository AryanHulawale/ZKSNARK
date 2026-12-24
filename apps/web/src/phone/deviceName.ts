// What a browser is willing to say about the device it runs on, for the speed test.

export type Hints = { model?: string; platform?: string; platformVersion?: string; fullVersionList?: { brand: string; version: string }[] };

export function deviceName({ model, platform, platformVersion, fullVersionList = [] }: Hints, threads: number): string {
  const browser = fullVersionList.find((b) => !/not.*brand|^chromium$/i.test(b.brand)) ?? fullVersionList[0];
  const system = platform && `${platform} ${versionOf(platform, platformVersion ?? "")}`.trim();
  return [model, system, browser && `${browser.brand} ${browser.version.split(".")[0]}`, `${threads} threads`].filter(Boolean).join(", ");
}

// Windows gives a number of its own: 13 and up is Windows 11, 1 to 10 is Windows 10, and
// 0 is something older.
function versionOf(platform: string, version: string): string {
  if (platform !== "Windows") return version.replace(/(\.0)+$/, "");
  const number = Number.parseInt(version, 10);
  return number >= 13 ? "11" : number >= 1 ? "10" : "";
}
