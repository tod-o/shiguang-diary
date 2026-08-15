/**
 * 一键构建脚本：
 *  1. 用 esbuild 把 Cubism Framework（TS 源码）+ live2dstage.ts 打包为单一浏览器文件
 *  2. 复制 Core / Shaders / 模型 到 static/live2d/
 *
 * 构建产物全部入库，运行时零构建（只需 python app.py）。
 * 用法：cd live2d-src && npm install && npm run build
 */
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

// v2/ 目录（本文件位于 live2d-src/scripts/ 下）
const ROOT = path.resolve(import.meta.dirname, "..", "..");
// Live2D SDK 所在目录（character/ 与项目同级）
const SDK = process.env.LIVE2D_SDK || path.resolve(ROOT, "..", "character", "CubismSdkForWeb-5-r.5");
const OUT = path.join(ROOT, "static", "live2d");

if (!existsSync(path.join(SDK, "Core", "live2dcubismcore.min.js"))) {
  console.error(`未找到 Live2D SDK：${SDK}`);
  console.error("请确认 character/CubismSdkForWeb-5-r.5 存在，或用环境变量 LIVE2D_SDK 指定 SDK 路径。");
  process.exit(1);
}

mkdirSync(path.join(OUT, "core"), { recursive: true });
mkdirSync(path.join(OUT, "shaders"), { recursive: true });
mkdirSync(path.join(OUT, "models"), { recursive: true });

// 1) 打包 Framework + 集成代码
console.log("→ esbuild 打包 live2d.bundle.js ...");
await build({
  entryPoints: [path.join(ROOT, "live2d-src", "live2dstage.ts")],
  bundle: true,
  outfile: path.join(OUT, "live2d.bundle.js"),
  format: "iife",
  minify: process.env.MINIFY !== "0",
  sourcemap: true,
  target: ["es2020"],
  logLevel: "info",
  alias: { "@framework": path.join(SDK, "Framework", "src") },
});

// 2) 复制 Core（渲染核心）
console.log("→ 复制 Core ...");
cpSync(path.join(SDK, "Core", "live2dcubismcore.min.js"), path.join(OUT, "core", "live2dcubismcore.min.js"), { force: true });

// 3) 复制 Shaders（运行时 fetch 用）
console.log("→ 复制 Shaders ...");
cpSync(path.join(SDK, "Framework", "Shaders", "WebGL"), path.join(OUT, "shaders"), { recursive: true, force: true });

// 4) 复制模型
const MODELS = ["Hiyori", "Ren", "Mao", "Natori"];
for (const m of MODELS) {
  const src = path.join(SDK, "Samples", "Resources", m);
  if (!existsSync(src)) {
    console.warn(`⚠ 模型目录不存在，跳过：${src}`);
    continue;
  }
  console.log(`→ 复制模型 ${m} ...`);
  cpSync(src, path.join(OUT, "models", m), { recursive: true, force: true });
}

console.log("✅ 构建完成 →", OUT);
