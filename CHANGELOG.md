# Changelog

## [0.10.0](https://github.com/cosmicspork/hora/compare/v0.9.2...v0.10.0) (2026-12-31)


### Features

* run hora as a Cloudflare Worker ([#46](https://github.com/cosmicspork/hora/issues/46)) ([f245999](https://github.com/cosmicspork/hora/commit/f24599934bdc44d7bf0503626fb9b38c58ecda0c))

## [0.9.2](https://github.com/cosmicspork/hora/compare/v0.9.1...v0.9.2) (2026-12-17)


### Bug Fixes

* **spa:** update @tracon/ui to 0.80.0 and let Dependabot keep it current ([#43](https://github.com/cosmicspork/hora/issues/43)) ([74e00b3](https://github.com/cosmicspork/hora/commit/74e00b323386a0413fe4cf1453b3faba01d42e57))

## [0.9.1](https://github.com/cosmicspork/hora/compare/v0.9.0...v0.9.1) (2026-12-16)


### Bug Fixes

* **spa:** cut captions that narrate the Drafts and Time zone screens ([#37](https://github.com/cosmicspork/hora/issues/37)) ([0fdea9b](https://github.com/cosmicspork/hora/commit/0fdea9b451ec9839ee817332b261fe791d6636f8))
* **spa:** drop the green "confirmed" badge from the entry editor ([#36](https://github.com/cosmicspork/hora/issues/36)) ([28c02df](https://github.com/cosmicspork/hora/commit/28c02df9ffecb1e2fddf405622f5ad5fa63d815e))
* **spa:** set hora's own words in sans; keep mono for times, durations and ids ([#35](https://github.com/cosmicspork/hora/issues/35)) ([df9aaf6](https://github.com/cosmicspork/hora/commit/df9aaf6a8fb117af2865227fe09a08aaedb68ed0))
* **spa:** show entry history and proposed changes in plain terms, not raw fields ([#38](https://github.com/cosmicspork/hora/issues/38)) ([5343434](https://github.com/cosmicspork/hora/commit/53434340535813af80c5661b7074a37414adf599))

## [0.9.0](https://github.com/cosmicspork/hora/compare/v0.8.0...v0.9.0) (2026-12-09)


### Features

* **spa:** use @tracon/ui's controls, page head, pill headers and queue rows ([#29](https://github.com/cosmicspork/hora/issues/29)) ([a60590c](https://github.com/cosmicspork/hora/commit/a60590c2ab58fd9ab642190e1793f7b1c3e7046b))

## [0.8.0](https://github.com/cosmicspork/hora/compare/v0.7.0...v0.8.0) (2026-12-05)


### Features

* declare each tool's description and input schema in the manifest ([#22](https://github.com/cosmicspork/hora/issues/22)) ([14f9b8c](https://github.com/cosmicspork/hora/commit/14f9b8cf1333280efb3c727d2dd2b7eef995eba1))
* keep the time zone in hora's data ([#25](https://github.com/cosmicspork/hora/issues/25)) ([81bf0a0](https://github.com/cosmicspork/hora/commit/81bf0a05304221687975715d10ee247bf7422845))
* replicated data for Tracon 0.69 (replica, export, read-only serve) ([#24](https://github.com/cosmicspork/hora/issues/24)) ([814b9fd](https://github.com/cosmicspork/hora/commit/814b9fd37c89a8936ea859cb60b1c75cb5d50585))

## [0.7.0](https://github.com/cosmicspork/hora/compare/v0.6.0...v0.7.0) (2026-12-02)


### Features

* **spa:** make room for Tracon's navigation mark and use the shared row tones ([#21](https://github.com/cosmicspork/hora/issues/21)) ([a894e71](https://github.com/cosmicspork/hora/commit/a894e71f6de4ef5f2cc93be32abff96d180b2367))


### Bug Fixes

* ship the fonts' licence texts with the built page ([#16](https://github.com/cosmicspork/hora/issues/16)) ([642b7a9](https://github.com/cosmicspork/hora/commit/642b7a9f4f4f15e4491f8574204fb4ead6a523ec))

## [0.6.0](https://github.com/cosmicspork/hora/compare/v0.5.0...v0.6.0) (2026-11-29)


### Features

* Tracon navigation icon, new favicon and @tracon/ui 0.65 fonts ([#14](https://github.com/cosmicspork/hora/issues/14)) ([1ae800a](https://github.com/cosmicspork/hora/commit/1ae800ad55756aa8247fdb1b21481567b5e678dd))

## [0.5.0](https://github.com/cosmicspork/hora/compare/v0.4.0...v0.5.0) (2026-11-24)


### Features

* **spa:** build the page on Tracon's shared UI kit ([#12](https://github.com/cosmicspork/hora/issues/12)) ([4ade6f4](https://github.com/cosmicspork/hora/commit/4ade6f44b5e2f2fb8fbcf49ddf385145f516ce51))

## [0.4.0](https://github.com/cosmicspork/hora/compare/v0.3.0...v0.4.0) (2026-11-21)


### Features

* record the Tracon session on revisions ([#8](https://github.com/cosmicspork/hora/issues/8)) ([a1bee66](https://github.com/cosmicspork/hora/commit/a1bee66e28da400a669576faea30c6e0ae95d5b7))

## [0.3.0](https://github.com/cosmicspork/hora/compare/v0.2.0...v0.3.0) (2026-11-21)


### Features

* agent tools match the HTTP API, with a parity test ([#6](https://github.com/cosmicspork/hora/issues/6)) ([a32e47b](https://github.com/cosmicspork/hora/commit/a32e47b12c50981d6a77271974fbfc551ffc3763))

## [0.2.0](https://github.com/cosmicspork/hora/compare/v0.1.0...v0.2.0) (2026-11-20)


### Features

* local time tracking with agent drafts, proposals and operator confirmation ([#1](https://github.com/cosmicspork/hora/issues/1)) ([5790c76](https://github.com/cosmicspork/hora/commit/5790c764ce6cef011585dcfb71ccfa395bfb1014))
* run as a Tracon plugin with a UI, released with release-please ([#3](https://github.com/cosmicspork/hora/issues/3)) ([568a80f](https://github.com/cosmicspork/hora/commit/568a80f5df3a62d8f4720f0bf9b4b1bc15a4c6f0))
