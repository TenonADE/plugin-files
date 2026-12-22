// 代码高亮。语言包各自成为一个文件，用到才读。
import { createHighlighterCore, type GrammarState, type HighlighterCore, type LanguageInput } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { extension } from "../messages.ts";

const LANGUAGES: Record<string, LanguageInput> = {
  bash: () => import("shiki/langs/bash.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  less: () => import("shiki/langs/less.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  make: () => import("shiki/langs/make.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  proto: () => import("shiki/langs/proto.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const ALIASES: Record<string, string> = {
  sh: "bash", zsh: "bash", shell: "bash", h: "c", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", cs: "csharp", patch: "diff", dockerfile: "docker",
  gql: "graphql", htm: "html", conf: "ini", properties: "ini", env: "ini", js: "javascript", mjs: "javascript", cjs: "javascript",
  json5: "jsonc", webmanifest: "json", map: "json", kt: "kotlin", kts: "kotlin", mk: "make", makefile: "make", md: "markdown", mdx: "markdown",
  py: "python", pyi: "python", rb: "ruby", gemfile: "ruby", rakefile: "ruby", rs: "rust", ts: "typescript", mts: "typescript", cts: "typescript",
  svg: "xml", plist: "xml", xsd: "xml", yml: "yaml",
};

/** 认识的语言名，不认识时返回 undefined，按纯文本显示。 */
export function language(name: string) {
  const id = name.toLowerCase();
  const found = ALIASES[id] ?? id;
  return Object.hasOwn(LANGUAGES, found) ? found : undefined;
}
export const languageOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  // tsconfig 一类的 JSON 允许注释。
  if (/^(ts|js)config.*\.json$/.test(name)) return "jsonc";
  return language(extension(path) || name) ?? (/^(\.env|dockerfile)/i.test(name) ? language(name.startsWith(".") ? "env" : "dockerfile") : undefined);
};

let core: Promise<HighlighterCore> | undefined;

async function load(lang: string) {
  core ??= createHighlighterCore({
    themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
    langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  const highlighter = await core;
  if (!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(LANGUAGES[lang]!);
  return highlighter;
}

export interface Block {
  text: string;
  code: HTMLElement;
  /** 高亮过后，这一段结束时的语法状态。 */
  state?: GrammarState;
}

/** 从头逐段高亮，已经高亮过的跳过。每次占用不超过一帧，不影响滚动。 */
export async function highlight(blocks: Block[], lang: string, signal: AbortSignal) {
  const highlighter = await load(lang);
  let started = performance.now();
  let grammarState: GrammarState | undefined;
  for (const block of blocks) {
    if (performance.now() - started > 12) {
      await new Promise(next => setTimeout(next));
      started = performance.now();
    }
    if (signal.aborted) return;
    if (!block.state) {
      const result = highlighter.codeToTokens(block.text, {
        lang, themes: { light: "github-light", dark: "github-dark" }, defaultColor: false, tokenizeMaxLineLength: 2000,
        ...(grammarState && { grammarState }),
      });
      block.state = result.grammarState;
      block.code.replaceChildren(...result.tokens.flatMap((line, at) => {
        const spans: Node[] = line.map(({ content, htmlStyle }) => {
          const span = document.createElement("span");
          for (const [name, value] of Object.entries(htmlStyle ?? {})) span.style.setProperty(name, value);
          span.textContent = content;
          return span;
        });
        return at ? [document.createTextNode("\n"), ...spans] : spans;
      }));
    }
    grammarState = block.state;
  }
}
