"use client";

import type { HighlighterCore } from "shiki/core";

let highlighter: HighlighterCore | null = null;
let pending: Promise<HighlighterCore> | null = null;

export async function getHighlighter(): Promise<HighlighterCore> {
  if (highlighter) return highlighter;
  if (pending) return pending;
  pending = (async () => {
    const { createHighlighterCore } = await import("shiki/core");
    const { createOnigurumaEngine } = await import("shiki/engine/oniguruma");
    const [python, githubDark] = await Promise.all([
      import("shiki/langs/python.mjs"),
      import("shiki/themes/github-dark.mjs"),
    ]);
    highlighter = await createHighlighterCore({
      themes: [githubDark.default],
      langs: [python.default],
      engine: createOnigurumaEngine(import("shiki/wasm")),
    });
    return highlighter;
  })();
  return pending;
}

export async function highlightPython(code: string): Promise<string> {
  if (!code) return "";
  const h = await getHighlighter();
  return h.codeToHtml(code, { lang: "python", theme: "github-dark" });
}
