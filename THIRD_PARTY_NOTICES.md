# Third-party notices

## `packages/ltcgen` (published npm package)

The published `ltcgen` package has **no runtime dependencies**. Its WAV writer,
LTC encoder, LTC decoder, timecode math and CLI are implemented in this
repository under the MIT license (see [LICENSE](LICENSE)).

The build and test toolchain (TypeScript, Vitest, `@vitest/coverage-v8`,
`@types/node`, Wrangler) is not included in the published package.

## `apps/web` (web UI bundle)

The static web app bundle includes open-source libraries, each under the MIT
license:

| Package | License | Copyright |
| --- | --- | --- |
| Svelte | MIT | Copyright (c) 2016-2026 Svelte contributors |
| Vite (runtime helpers, if any) | MIT | Copyright (c) 2019-present VoidZero Inc. and Vite contributors |

Their license texts are reproduced in the bundled `THIRD_PARTY_NOTICES.txt`
asset and in their respective packages under `node_modules`.

## Interoperability test oracle (not distributed)

`scripts/interop*.mjs` optionally invoke the externally installed
[`ltc-tools`](https://github.com/x42/ltc-tools) binaries (`ltcgen`, `ltcdump`)
and their `libltc` dependency to cross-check output. Those programs are
licensed GPL-2.0 and LGPL-3.0 respectively. They are **not** dependencies of
this repository, are not installed by `npm install`, and no code from them is
copied, linked, or redistributed here. See [docs/INTEROP.md](docs/INTEROP.md).

## License compliance checks

`npm run licenses:check` walks the production dependency tree and fails if any
runtime dependency is outside the allowlist of permissive licenses (MIT, ISC,
Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, CC0-1.0, Unlicense, Zlib,
BlueOak-1.0.0). Dev tooling is not redistributed and is checked through normal
`npm audit` / Dependabot review.
