import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

const {
  SERVER_THEME_SNAPSHOT,
  THEME_STORAGE_KEY,
  ensureThemeClientSynced,
  getThemeClientSnapshot,
  getThemeServerSnapshot,
} = await import("@/lib/theme");
const { ThemeSelector } = await import("@/components/layout/ThemeSelector");

test("Initial client theme snapshot matches server snapshot to prevent hydration mismatch", () => {
  assert.deepEqual(getThemeClientSnapshot(), getThemeServerSnapshot());
  assert.equal(SERVER_THEME_SNAPSHOT.hydrated, false);
  assert.equal(SERVER_THEME_SNAPSHOT.preference, "system");
  assert.equal(SERVER_THEME_SNAPSHOT.resolvedTheme, "light");

  const themeSrc = fs.readFileSync(
    path.join(projectRoot, "src/lib/theme.ts"),
    "utf8",
  );
  assert.ok(themeSrc.includes("useEffect("));
  assert.equal(themeSrc.includes('typeof window !== "undefined",\n    setTheme'), false);

  const selectorSrc = fs.readFileSync(
    path.join(projectRoot, "src/components/layout/ThemeSelector.tsx"),
    "utf8",
  );
  assert.equal(selectorSrc.includes("suppressHydrationWarning"), false);
});

test("ThemeSelector renders uniform aria-pressed=false during SSR/first pass and syncs persisted theme in post-hydration effect", () => {
  // Server render must produce all three theme buttons unselected (`aria-pressed="false"`).
  const ssrHtml = renderToString(createElement(ThemeSelector));
  const pressedTrueMatches = ssrHtml.match(/aria-pressed="true"/g) ?? [];
  const pressedFalseMatches = ssrHtml.match(/aria-pressed="false"/g) ?? [];
  assert.equal(pressedTrueMatches.length, 0);
  assert.equal(pressedFalseMatches.length, 3);

  // Even when browser globals exist before useEffect fires, pre-effect snapshot remains identical to SSR.
  const store = new Map([[THEME_STORAGE_KEY, "dark"]]);
  const rootClassSet = new Set();
  const rootEl = {
    classList: {
      toggle(name, force) {
        if (force) rootClassSet.add(name);
        else rootClassSet.delete(name);
      },
    },
    style: {},
    dataset: {},
  };

  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
  };
  globalThis.document = { documentElement: rootEl };

  try {
    // Still identical to SSR before post-hydration effect runs
    assert.deepEqual(getThemeClientSnapshot(), getThemeServerSnapshot());

    // Post-hydration effect syncs persisted dark theme
    ensureThemeClientSynced();
    assert.deepEqual(getThemeClientSnapshot(), {
      preference: "dark",
      resolvedTheme: "dark",
      hydrated: true,
    });
    assert.equal(rootClassSet.has("dark"), true);

    // Switch to light and re-sync
    store.set(THEME_STORAGE_KEY, "light");
    ensureThemeClientSynced();
    assert.deepEqual(getThemeClientSnapshot(), {
      preference: "light",
      resolvedTheme: "light",
      hydrated: true,
    });
    assert.equal(rootClassSet.has("dark"), false);

    // Switch to system while OS prefers dark
    store.set(THEME_STORAGE_KEY, "system");
    globalThis.window.matchMedia = () => ({ matches: true, addEventListener() {} });
    ensureThemeClientSynced();
    assert.deepEqual(getThemeClientSnapshot(), {
      preference: "system",
      resolvedTheme: "dark",
      hydrated: true,
    });
    assert.equal(rootClassSet.has("dark"), true);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
});
