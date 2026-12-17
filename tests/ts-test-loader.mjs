import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") {
    return { url: "virtual:next-server", shortCircuit: true };
  }
  if (specifier === "next/navigation") {
    return { url: "virtual:next-navigation", shortCircuit: true };
  }
  if (specifier === "next/cache") {
    return { url: "virtual:next-cache", shortCircuit: true };
  }
  if (specifier === "next/headers") {
    return { url: "virtual:next-headers", shortCircuit: true };
  }
  if (specifier === "@supabase/ssr" || specifier === "@supabase/supabase-js") {
    return { url: "virtual:supabase", shortCircuit: true };
  }

  if (specifier.startsWith("@/")) {
    const base = path.join(projectRoot, "src", specifier.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
  }

  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL?.startsWith("file:")
  ) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const base = path.resolve(parentDir, specifier);
    if (!fs.existsSync(base)) {
      for (const ext of [".ts", ".tsx"]) {
        if (fs.existsSync(`${base}${ext}`)) {
          return { url: pathToFileURL(`${base}${ext}`).href, shortCircuit: true };
        }
      }
    }
  }

  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === "virtual:next-server") {
    return {
      format: "module",
      source:
        "export async function connection() {} export class NextResponse { static json(b,i){return {b,s:i?.status??200};} static next(){return {cookies:{getAll:()=>[],set(){}}};} static redirect(u){return {url:String(u),cookies:{getAll:()=>[],set(){}}};} }",
      shortCircuit: true,
    };
  }
  if (url === "virtual:next-navigation") {
    return {
      format: "module",
      source:
        "export function redirect(u){throw new Error(`REDIRECT:${u}`);} export function notFound(){throw new Error('NOT_FOUND');}",
      shortCircuit: true,
    };
  }
  if (url === "virtual:next-cache") {
    return {
      format: "module",
      source: "export function revalidatePath() {}",
      shortCircuit: true,
    };
  }
  if (url === "virtual:next-headers") {
    return {
      format: "module",
      source:
        "export async function cookies(){return {getAll:()=>[],get:()=>undefined,set(){}};}",
      shortCircuit: true,
    };
  }
  if (url === "virtual:supabase") {
    return {
      format: "module",
      source:
        "export function createServerClient(){return {};} export function createClient(){return {};}",
      shortCircuit: true,
    };
  }

  if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
    const filePath = fileURLToPath(url);
    const source = fs.readFileSync(filePath, "utf8");
    const transpiled = ts.transpileModule(source, {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
        verbatimModuleSyntax: false,
      },
    });
    return {
      format: "module",
      source: transpiled.outputText,
      shortCircuit: true,
    };
  }

  return nextLoad(url, context);
}
