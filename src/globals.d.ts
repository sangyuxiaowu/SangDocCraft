/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

/** Vite 原始文本导入：模板正文以 .md 文件维护，通过 ?raw 载入 */
declare module '*.md?raw' {
  const content: string;
  export default content;
}

/** 该包只发布 CJS，没有自带类型声明 */
declare module 'turndown-plugin-gfm' {
  import type TurndownService from 'turndown';
  export const gfm: TurndownService.Plugin;
  export const tables: TurndownService.Plugin;
  export const strikethrough: TurndownService.Plugin;
  export const taskListItems: TurndownService.Plugin;
}