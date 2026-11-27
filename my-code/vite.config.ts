import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { transformFromAstSync } from '@babel/core'
import flow from '@babel/preset-flow'
import hermesParser from 'hermes-parser'

// This playground lives in <react-repo>/my-code, so the React source it runs
// against is one level up.
const REPO_ROOT = path.resolve(__dirname, '..')
const P = (...p: string[]) => path.resolve(REPO_ROOT, 'packages', ...p).replace(/\\/g, '/')

// ============================================================================
// WHY THIS CONFIG EXISTS
// ============================================================================
//
// By default `import { StrictMode } from 'react'` resolves to node_modules,
// i.e. the PRE-BUILT bundle. This config makes the same import resolve to the
// REAL SOURCE in ./packages, so you can:
//
//   - set breakpoints in packages/react-reconciler/src/*.js
//   - step through renderWithHooks, beginWork, commitMutationEffects, ...
//
// Three problems have to be solved:
//
//   1. React source is Flow-typed (`.js` with `type`, `import type`, `{| |}`,
//      and Flow's `component(...props)` syntax).
//      → parse with hermes-parser, then strip types with @babel/preset-flow.
//        This is exactly what React's own test runner does:
//        [SOURCE] scripts/jest/preprocessor.js:110-124
//
//   2. React source uses bare module ids like 'react-reconciler/src/...',
//      'shared/ReactSymbols', 'scheduler' that only exist inside the repo.
//      → alias them to ./packages/*.
//
//   3. The reconciler imports the abstract host config './ReactFiberConfig',
//      which throws by design ("must be shimmed by a specific renderer").
//      → redirect it to the DOM fork, exactly like scripts/rollup/forks.js:235
//        does for the official build.
//
// ============================================================================

function flowPlugin() {
  return {
    name: 'react-source-flow',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const file = id.replace(/\\/g, '/')
      if (!file.includes('/packages/')) return null
      if (file.includes('/node_modules/')) return null
      if (!file.endsWith('.js')) return null
      if (file.includes('/__tests__/')) return null

      // hermes-parser understands every Flow construct React uses,
      // including the `component(...props)` syntax that @babel/parser
      // cannot parse. `babel: true` returns a Babel-compatible AST.
      const ast = hermesParser.parse(code, {
        babel: true,
        sourceType: 'module',
      })

      const result = transformFromAstSync(ast as any, code, {
        filename: file,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        presets: [flow],
      })
      if (!result || result.code == null) return null
      return { code: result.code, map: result.map as any }
    },
  }
}

function hostConfigPlugin() {
  return {
    name: 'react-host-config',
    enforce: 'pre' as const,
    resolveId(source: string, importer?: string) {
      if (source !== './ReactFiberConfig' || !importer) return null
      const from = importer.replace(/\\/g, '/')
      if (!from.includes('/packages/react-reconciler/src/')) return null
      // Same fork the official build picks for the DOM renderer:
      // [SOURCE] scripts/rollup/forks.js:235-267
      //          packages/react-reconciler/src/forks/ReactFiberConfig.dom.js
      return P('react-reconciler/src/forks/ReactFiberConfig.dom.js')
    },
  }
}

// Bare ids that must resolve to the local source, not to node_modules.
// A dedicated `resolveId` hook is used (instead of only `resolve.alias`)
// because Vite's dependency optimizer resolves entry points separately, and
// we need this mapping to win in every phase.
const EXACT_SOURCE: Record<string, string> = {
  react: 'react/index.js',
  'react/jsx-runtime': 'react/jsx-runtime.js',
  'react/jsx-dev-runtime': 'react/jsx-dev-runtime.js',
  'react-dom': 'react-dom/index.js',
  'react-dom/client': 'react-dom/client.js',
  scheduler: 'scheduler/index.js',
}

function sourceResolvePlugin() {
  return {
    name: 'react-source-resolve',
    enforce: 'pre' as const,
    resolveId(source: string) {
      const target = EXACT_SOURCE[source]
      return target ? P(target) : null
    },
  }
}

export default defineConfig(({ mode }) => {
  const isDev = mode !== 'production'

  return {
    // Use a dedicated cache dir so a stale `node_modules/.vite` (built before
    // the aliases existed) can never shadow the real React source.
    cacheDir: 'node_modules/.vite-react-source-v4',

    plugins: [
      sourceResolvePlugin(),
      flowPlugin(),
      hostConfigPlugin(),
      // Only run the React Babel plugin on YOUR files. React's own source
      // contains no JSX (it uses createElement), so it needs no JSX transform.
      react({ include: [/\/src\//, /to_do\.tsx$/] }),
    ],

    resolve: {
      alias: [
        // ---- internal packages (referenced by bare id inside the source) ----
        { find: /^react-reconciler\//, replacement: P('react-reconciler') + '/' },
        { find: /^react-dom-bindings\//, replacement: P('react-dom-bindings') + '/' },
        { find: /^react-client\//, replacement: P('react-client') + '/' },
        { find: /^scheduler\//, replacement: P('scheduler') + '/' },
        { find: /^shared\//, replacement: P('shared') + '/' },
        // ---- deep imports into the packages themselves ----
        { find: /^react\//, replacement: P('react') + '/' },
        { find: /^react-dom\//, replacement: P('react-dom') + '/' },
      ],
    },

    define: {
      // [SOURCE] packages/shared/ReactFeatureFlags.js
      __DEV__: JSON.stringify(isDev),
      __PROFILE__: 'false',
      __EXPERIMENTAL__: 'true',
      __VARIANT__: 'false',
      __TEST__: 'false',
      __UMD__: 'false',
      __GLOBAL__: 'false',
    },

    optimizeDeps: {
      // Vite's dependency scanner runs esbuild BEFORE any plugin, so it cannot
      // parse Flow syntax and must never walk into ./packages.
      // Disabling the optimizer means every module (React included) is served
      // as individual source through the pipeline above, where `flowPlugin`
      // strips the Flow types before esbuild ever sees the code.
      // `disabled` is officially deprecated in favour of `noDiscovery`, but
      // with this Vite version `noDiscovery` alone still lets the pre-bundler
      // run over index.html and choke on Flow syntax. `disabled: true` is the
      // only switch that reliably stops it. (It prints a one-line warning.)
      disabled: true,
      noDiscovery: true,
      include: [],
      exclude: [],
    },

    server: {
      port: 3000,
      // open: true,
      fs: { allow: [REPO_ROOT] },
    },
  }
})
