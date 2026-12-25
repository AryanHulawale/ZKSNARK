// What Vite puts into the pages, for the few of their files that tests load without it.
interface ImportMeta {
  readonly env?: { readonly VITE_HOSTED?: string };
}
