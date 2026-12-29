# AGENTS.md — project memory for CARTGAIN / recoverflow

Durable notes for agents working in this repo. Read this before starting work.

## What this is
CartGain — a Next.js 14.2 (App Router) + TypeScript + Prisma/Postgres SaaS for
cart recovery + an AI "bargain" (negotiation) widget that installs into Shopify
stores. Deploys on Vercel (`https://cart-gain.com`). Branch: `master`.
Remote: `https://github.com/Yashwant2007/CartGain.git`.

Platform: Windows (win32), shell is bash (Git Bash). Working dir:
`C:\Users\Yashwant\Desktop\recoverflow`.

## Commands
- Dev: `npm run dev` · Test: `npm test` (jest) · Typecheck: `npm run typecheck`
  (`tsc --noEmit`) · Lint: `npm run lint` (`next lint`) ·
  Build: `npm run build` (`prisma generate && next build`).
- Targeted tests: `npx jest src/lib/bargain src/app/api/bargain`.
- Deploy web: `vercel --prod --yes` (aliases `https://cart-gain.com`; ~3 min).
  Verify live: `Invoke-RestMethod https://cart-gain.com/api/health` (`curl.exe`
  is unavailable in this shell) → `"release"` must equal
  `git rev-parse --short HEAD`. Health also checks db/redis/env/ai/email.
  Browser acceptance: `npm run test:browser -- https://cart-gain.com` (harness
  default shop is `test6cg.myshopify.com`; `test5cg` was removed).
- Deploy Shopify extension: `shopify app deploy --allow-updates --message "…"`
  (builds + releases; success = "New version released to users"). No prompt.

## Conventions & gotchas
- Commit style: `type(scope): description` (lowercase, imperative).
- Shell is broken for commit messages containing `"` or `₹`. Write the message to
  a file and use `git commit -F <file>` (temp path:
  `C:/Users/DEEPAN~1/AppData/Local/Temp/opencode/commit-*.txt`).
- Shopify CLI churns the **tracked** `extensions/cart-gain-bargain/dist/*`
  (checkout ext). ALWAYS `git checkout -- extensions/cart-gain-bargain/dist/`
  after a Shopify build/deploy. Never commit that churn.
- Prefer `--silent` / piping `head`/`tail` on noisy commands.
- Vercel deploy env: DB + Redis must be reachable; `/api/health` `env.missing`
  should be `[]`.

## Shopify / billing facts
- Shopify CLI authed as `cartgain192007@gmail.com` (org `224514645`).
- Public app: title `CARTGAIN`, apiKey `67beb1794fab10553102c134b63e1277`, app id
  `gid://shopify/App/390792151041`; config `shopify.app.toml`.
- Custom app: client_id `850b64332c8925413d0d6d8d39ede515`
  (`shopify.app.custom.toml`, app `CartGain Custom`, `custom.cart-gain.com`).
- API version in use across `src/lib/shopify.ts`: `2026-04`.
- Admin API is **GraphQL-only** (`shopifyGraphQL()`); the only non-GraphQL Admin
  call is the OAuth token exchange. Webhooks are declared in the TOML configs and
  registered by `shopify app deploy`; the runtime never creates webhooks.
- OAuth scopes: `read_orders,read_customers,read_products,write_discounts`.
  Abandoned checkouts need `read_orders`, not checkout scopes.
- Paid plans use Shopify Billing (`appSubscription*` + capped
  `appUsageRecordCreate`). Razorpay is legacy cancellation only. Custom
  distribution cannot use Shopify Billing (free/manual contract).

## Bargain system map (key files)
- `src/lib/services/bargain.ts` (~2755 lines) — negotiation engine: personas,
  `negotiateStep`, `ruleBasedDecision`, `buildSystemPrompt`, `COMPACT_MASTERY`
  (~line 896), `NEGOTIATION_MASTERY` (~line 212), `computeMinPrice` (~1548).
- `src/lib/bargain/text.ts` — `extractPrice` (complaint-aware), `detectWalkout`.
- `src/lib/bargain/intent.ts` — `analyzeIntent`, `IntentAnalysis.priceComplaint`,
  `shopperIntentToPromptBlock`.
- `src/lib/bargain/recommendations.ts` — `searchRecommendations`,
  `recommendationReason`; verified, sanitized catalog cards.
- `src/lib/bargain/offers.ts` — `buildQuickOffers` (chips; never floor-derived).
- `src/lib/bargain/engine.ts`, `goals.ts`, `discount.ts`, `product-fetcher.ts`,
  `gate.ts`, `policy.ts`, `offer-validation.ts`.
- `src/lib/shopify.ts` — Shopify GraphQL Admin helpers (`shopifyGraphQL`,
  `fetchShopifyProducts`, `fetchAbandonedCheckouts`, `syncAbandonedCheckouts`,
  OAuth/token refresh); REST-shaped objects are returned for downstream callers.
- `src/lib/whatsapp/discovery.ts` — Meta Graph WABA/phone-number discovery for
  the Recipients page (`discoverWhatsAppPhoneNumbers`); scans configured WABA ids
  and `/me/businesses`, dedupes WABAs. `src/lib/whatsapp/store-registry.ts`
  resolves inbound phone-id mappings (ignoring the shared sender) and falls back
  to cart-phone matching.
- Routes: `src/app/api/bargain/{offer,demo,checkout-accept,config,products,
  products/catalog,accept,recommend/event}`; public recovery consent at
  `src/app/api/recovery/opt-in`.
- Recovery: `src/lib/recovery/recipients.ts` (`recordRecipientConsent`,
  `recordWhatsAppConsent`), `src/lib/jobs/processRecoveryJourneys.ts`,
  `src/lib/jobs/processAbandonedCarts.ts`.
- UI: `BargainWidget.tsx` (1997 lines, real storefront embed `/bargain/embed`),
  `StorefrontBargainWidget.tsx` (used by `/s/bargain`), `ShopkeeperStage.tsx`
  (large Akinator-style shopkeeper header + speech line, used by both widgets),
  `ShopkeeperAvatar.tsx` (13 illustrated reactions), `BargainPrimitives.tsx`
  (shared presentational primitives), `src/app/demo/demo-content.tsx` (`/demo`).
- `extensions/storefront-bargain/blocks/*.liquid` — theme extension app blocks;
  `snippets/cg-recovery-capture.liquid` + `assets/recovery-capture.{js,css}`
  render the explicit reminder opt-in, and the checkout UI extension adds the
  same consent action.

## Work log (most recent first)

- `fix(bargain): stop customer-memory queries crashing on missing columns` (committed `0956beeb`, **pushed and deployed live release `0956bee`**, deployment `dpl_C22hLk71EQFruCqVb1QHMkZVJ4kF`). Since migration `20261210120000_add_bargain_intelligence_config` deployed on `2026-12-27T08:49:52Z`, `resolveCustomerMemory` (`src/lib/bargain/customer-memory.ts`) shared one `OR` list between `bargainPurchaseMemory.findMany` and `bargainSession.findMany` via `(prisma as any).bargain...` lookups: `BargainPurchaseMemory` has `customerId` but **no `customerFingerprint`**, and `BargainSession` has `customerFingerprint` (and `customerEmail`/`customerPhone`/`cartToken`) but **no `customerId`**. Prisma threw `PrismaClientValidationError` (`Unknown argument`) on `/api/bargain/start` (line 389, before `bargainSession.create`) and `/api/bargain/offer` (line 1722) — all 50 prod `BargainSession` rows have `customerFingerprint` and **0** sessions were created on/after Dec 27 (`sessionsSinceDec27: 0`). Existing tests mocked `@/lib/db` (and asserted the broken `OR`), so `tsc`/jest never saw Prisma validation. Fix: separate typed `Prisma.BargainPurchaseMemoryWhereInput[]` (`customerEmail`/`customerPhone`/`customerId`/`cartToken`) and `Prisma.BargainSessionWhereInput[]` (`customerEmail`/`customerPhone`/`cartToken`/`customerFingerprint`) arrays, call `prisma.bargainPurchaseMemory.findMany` / `prisma.bargainSession.findMany` **without `as any`**, skip the purchase query when `purchaseOr` is empty, wrap both in one fail-safe try/catch returning `emptyProfile()` on error. Note Prisma 5.22 connects its engine socket **before** validating args (`PrismaClientInitializationError` on unreachable URL for both valid and invalid queries), so new regression suite `src/lib/bargain/__tests__/customer-memory-schema.test.ts` validates captured `where`/`OR`/`orderBy`/`select` keys against `Prisma.dmmf.datamodel.models` field sets with negative controls for both `customerFingerprint` (purchase) and `customerId` (session). Verified: `npx tsc --noEmit` clean, eslint clean, targeted Jest 13 suites / 172 tests, Vercel READY, `/api/health` `release="0956bee"` `env.missing=[]`, and live `test6cg` smoke on product `15700959396119` — `/start` fingerprint-only HTTP **201** (1.88s) and fingerprint+email HTTP **201** (1.37s), `/offer` HTTP **200** `decision:"counter"`, all 2 smoke sessions + 4 messages deleted afterwards (`remainingSmokeRows: 0`). Production feature audit (reported to user, NOT enabled/changed): `paymentAwareEnabled` and `bundleNegotiationEnabled` are `false` on every store in prod DB; `customerMemoryEnabled`/`returningCustomerGreetingsEnabled` are **not read** by runtime code on `master` (memory runs unconditionally); `BargainPurchaseMemory` has **0 rows** (`orders/create` is declared in `shopify.app.toml` and `rememberConfirmedOrder` wired at `webhooks/shopify/route.ts:852` + `src/lib/woocommerce/order-attribution.ts:70`, but `cartsRecovered`/`RecoveredCart`/`sessionsPurchasedAt` are all 0 so no order has landed, and `rememberConfirmedOrder` swallows errors via `.catch(() => {})` and is not passed `customerFingerprint` by the webhook); COD `MerchantConfig` `rtoReductionEnabled`/`rtoIncentive` is merged only in `offer` (`offer/route.ts:1695–1704`) — `start`/`accept` call `normalizePaymentConfig(config)` alone so flat `prepaidSaving` is always null there, and `/api/bargain/accept` (used by `BargainWidget`) never deducts `prepaidIncentivePercent` from the minted code (only `checkout-accept` applies it with `paymentMethod:'prepaid'`, floor-clamped); multi-product `bundle_offer` on `master` is broken end-to-end (`BargainWidget` ignores `bundleOffer`/`bundleOffer.quoteToken`, quote stays `CREATED` with no Shopify code and `discountCode:null`, `/accept` rejects `kind !== 'cart_offer'`, `checkout-accept` requires `ACCEPTED` and `revalidateQuote` compares bundle `listTotal` to single-item price → `PRICE_DRIFT`; working `4f809dbb` `BargainBundleQuote` lives only on `feat/trend-intelligence`), while `cart_offer` IS wired (`checkout-quote`/`offer` → `acceptCartQuoteDeal` mints floor-checked cart code) and unsigned `cart_offer` shares `bundleNegotiationEnabled` with `bundle_offer` in `cart-context-server.ts`; `smartBundleDiscountPercent`, `allowedRecommendationCategories`, `minCartValueForIncentives` are unwired on `master`.

- `fix(shopify): make abandonedCheckoutUrl probing opt-in and stop ACCESS_DENIED re-probes` (`4432944e`) and `fix(jobs): wrap the checkout sync cursor instead of stalling 30 minutes` (`346c9b9e`), **pushed and deployed live release `346c9b9`** (`cart-gain` deployment `dpl_3USf8RtnTKSXoNQnJ5ySmVBft2ww`). `src/lib/shopify.ts` gates `AbandonedCheckout.abandonedCheckoutUrl` (Query B) behind `shouldFetchRecoveryUrls`: `ACCESS_DENIED` is now sticky and never re-probed by sweeps (re-probes only with explicit `probeRecoveryUrls: true`; `AVAILABLE` always probes); when Query B is skipped, `checkedAt`/`Store` capability writes, `cart_recovery_url` audit rows and alerts are all skipped and checkouts carry `token: null` (webhook capture supplies `cartId`, storefront recovery links use `/cart/<cartId>`). Also fixed a cursor bug in `GET /api/jobs/process-carts` (`src/app/api/jobs/process-carts/route.ts`): `checkout_sync_cursor` advanced with `stores.slice(cursorIdx + 1)` and no wrap-around, so once the cursor hit the last active Shopify store `batch` was `[]` until the 30-minute Redis cursor key expired (~35-minute effective sync cadence on single-store `test6cg`, never refreshed while idle). `targetStores` now wraps back to `stores[0]` immediately so checkout sync runs every sweep, and `syncAbandonedCheckouts` rejections are logged instead of silently swallowed. Duplicate Vercel project `recoverflow` (`prj_w6GOjhwJg6RAA6mzizV5nXiJMFP8`) stays inert: git `link: null`, crons `definitions: []`, latest deployment still static placeholder `dpl_BzGcZ3BKRPm7qcuTrt7rmYKhyUe8` — it created NO deployment on either push (do not delete it without explicit user confirmation). Verified live on `346c9b9` across three consecutive natural `pg_cron` sweeps (`09:10`, `09:15`, `09:20` UTC): all 3 logged `Found 4 abandoned checkouts for test6cg.myshopify.com (0 with recovery token, urlAccess=ACCESS_DENIED; webhook capture supplies cart tokens)` (`0 with recovery token` proves Query B was skipped; ~600ms Shopify roundtrip per sweep), all 3 HTTP 200 `status:"processed"` `storesProcessed:5` `messagesFailed:0` in `net._http_response`, **0** non-summary `ACCESS_DENIED` logs, **0** `AbandonedCheckoutRecoveryUrls`/`[recovery-url]`/sync-failure logs, **0** error-level events, **0** `cart_recovery_url` `DataAccessLog` rows since deploy (counts stayed `933` on `test6cg` / `1639` total), `test6cg` `abandonedCheckoutUrlCheckedAt` unchanged at `2026-12-29T06:40:01.179Z`, and `test6cg` `Cart` rows unchanged (`19` rows, `19` with `cartId`, `0` duplicates). `/api/health` `status=ok` `release=346c9b9` `env.missing=[]` `db=ok`; build 65 migrations / 0 pending. Tooling gotchas: Vercel `GET /runtime-logs` requires `?format=lines` for NDJSON, puts `requestPath` at top level, and resets connections with `ECONNRESET` every ~45–60s (supervise + reconnect every 1.5s and dedupe by `timestampInMs|level|message`; `POST /v1/observability/events` is absent from `openapi.vercel.sh`); PowerShell 5.1 `https` requests must set `timeout` + `req.on('timeout', ...)` or they can hang indefinitely; temp dir `C:\Users\Deepanshu Kaushik\AppData\Local\Temp\opencode\` — **never touch `C:\Users\DEEPAN~1`** (8.3 short-name alias for the user home dir).

- `fix(recovery): prevent duplicate reminders from the immediate send and sweep` (committed `dfb2c673`, **pushed and deployed release `dfb2c67`**). A live opt-in on the previous release delivered the same reminder email twice (two `RecoveryReminder` rows on one journey, `08:00:05` and `08:00:07`). The immediate send in `POST /api/recovery/opt-in` and the 5-minute pg_cron sweep both act on the same journey: the sweep's `findMany` picked up the journey the route had just created (`delayMinutes: 0`) while the route was still sending, because the route only marked it `SENT` after the send finished — a check-then-send race, not a double send inside `sendRecoveryReminder` (`processAbandonedCarts` never touches journeys). Delivery is now claimed atomically on both paths with `recoveryJourney.updateMany` → `SENDING` (the `status` column is a free-form `String`, so no migration): the route claims the fresh journey before sending and only proceeds if `count === 1`, marks it `SENT` on success or releases it to `SCHEDULED` if no channel accepted; the sweep replaced its `findUnique` status check with the same atomic claim and `continue`s when another process owns it, releases the claim in its catch block so a failure retries, and resets any `SENDING` row older than 10 minutes at the top of each run so a timed-out function cannot strand a journey. Only the claimant ever sends. Confirmation is now sent only for cart-less product reminders (`!reminderSent && !journeyId`), so a cart-linked journey can no longer produce a reminder + confirmation pair. New tests: `skips a journey another process already claimed instead of double-sending` (sweep), and in the opt-in suite `leaves delivery to the sweep when another process already claimed the journey` + `releases the journey for the sweep when no channel accepts the immediate send`. Verified: `npx tsc --noEmit` clean, `npx next lint --no-cache` clean (`✔ No ESLint warnings or errors`), targeted jest 2 suites/31 tests, recovery+jobs+recovery-API jest **33 suites / 307 tests**, `npx next build` EXIT=0, live `/api/health` `status=ok release=dfb2c67 db=ok redis=ok email=true whatsapp=true env.missing=[]`. Live re-test on `test6cg.myshopify.com` cart `5745b8de62fb0295fb6a9e204079af34`, posted at `08:19:56Z` so it overlapped the `08:20` sweep (send finished `08:20:11`): response `emailSent:true whatsappSent:true reminderSent:true linkedCart:true reminderScheduled:true`, one new journey `cmxlkphha000113gmfz4iaqll` ending `SENT` with **exactly one** email reminder (`01a26e7c-e49c-77a7-ab33-f019ecb6c144`) and one WhatsApp reminder (`delivered`), versus the two-email duplicate left on the pre-fix journey `cmxljzo820001plws9lsmlfrc` (kept as history). Still open: the route sends on every **stored** identity consent, so a request with `whatsapp:false` can still deliver WhatsApp when the identity already consented (pre-existing, undecided); Gmail final placement (Inbox vs Promotions) can only be confirmed by the user.

- `fix(bargain): dock the storefront invitation to the right on desktop` (committed `cdcafba7`, **web unchanged; theme extension released `cartgain-75`**). Follow-up to the widening fix after the live card still looked the same width: the product/cart inline card sits inside the product's narrow info column (measured `368px` on `test6cg`), and `.cg-bargain-inline` is `width: min(560px, 100%)`, so raising the cap could never make it wider — the iframe was column-bound at ~368 and the card rendered ~326px. Added a desktop-only (`@media (min-width: 681px)`) rule that docks `.cg-bargain-inline:not(.cg-bargain-inline--floating)` to the viewport's bottom-right (`position: fixed; z-index: 1005; right/bottom: max(18px, env(safe-area-inset-*)); width: min(520px, calc(100vw - 32px))`), so the published invitation floats "on the side" at ~520px instead of inside the column; mobile keeps the in-flow card unchanged, the app-embed launcher is excluded via `:not(--floating)`, and an empty/disabled widget still hides through `.cg-bargain-block.is-hidden { display:none !important }`. The controller only sets the iframe `height` (never position), so the fixed wrapper is safe. Live verified with headless Chrome (site-isolation disabled to reach the iframe): desktop 1280×900 → `.cg-bargain-inline` `position:fixed`, right/bottom 18px, wrapper **520×154**, invitation card **478×112** (`maxW 520`, was ~326×159), `docOverflow:false`; mobile 390×844 → `position:static`, wrapper 360×201, card **318×159** (`maxW 440`), `docOverflow:false` — mobile unchanged. Clicking the invitation still opens the side drawer (`hasDrawer:true, is-open:true, backdrop visible, body overflow hidden`); the only console entries are the known Shopify/page noise (theme 404s, `shop.app` CSP framing, benign behavioral-beacon CORS), zero widget exceptions. Only a Shopify release was needed (`shopify app deploy` → `cartgain-75`, new asset UUID `01a26545-6cbc-7b8f-bf91-759b5c6a4e7b`), the generated `extensions/cart-gain-bargain/dist/` churn was restored, and **no Vercel deploy** was made (theme CSS + test only; the web runtime stays `2da01c7`/`cartgain-74`-era). Gates: `npx tsc --noEmit` clean, `npx next lint --no-cache` clean, component/bargain+theme Jest **16 suites / 180 tests**, `npm run build` green (added a `storefront-tracker-inclusion` test pinning the desktop docking rule and that it never applies below 681px).

- `fix(shopify): declare network_access allowed_sources so the theme extension can deploy` (committed `c04cc6a0`), `fix(bargain): widen the storefront invitation card` (committed `fbfe3007`), **pushed and deployed release `fbfe300`**. The live storefront Bargain widget was invisible because the theme app-extension assets (`cartgain-72`, UUID `01a251a3-…`) 404'd from Shopify's CDN, and a re-deploy was blocked ("Version couldn't be created") because `shopify.app.toml` for a theme-app-extension app must declare `[network_access] allowed_sources`. Added `[network_access] allowed_sources = [ "https://cart-gain.com" ]`, re-deployed Shopify → **`cartgain-73`** (UUID `01a26505-…`), all 6 extension assets now 200, the handle was repointed, and generated `dist/` churn was restored. Verified live on `/products/aeroflex-smartwatch-x9`: the widget iframe mounts visibly (resizes 120→270 via `cg_resize`), `dwell-config` 200, `bargain/embed` 200, `events/behavioral` 204 (only a benign beacon `ERR_FAILED`). Verified the layout at both sizes: desktop 1280×900 keeps the side rail (`compact:false`, 168px rail, 140×140 avatar for the store's `sm` size, variant `riley`, expression `listening`, overflow 0, zero errors); mobile 390×844 drops the side rail (`compact:true` via `pointer: coarse`) and puts the avatar on top in the header (74×70) so the chat keeps its space (overflow 0, zero errors). Reactions stay wired through `resolveShopkeeperAnimation` → `character.reaction` into both the side stage and the mobile header. Invitation widened in length only: base `max-width` 380→480px, compact 360→460px, mobile/media 340→440px, with `min-height`/padding (breadth) untouched; live measured desktop `380×150`→**`480×112`** (broader and shorter because text wraps less) and mobile `340×159`→**`350×159`** (fills the available width, same height), both overflow 0 / zero errors; the invitation test pin was updated to the new caps. Gates: `tsc --noEmit` clean, `next lint --no-cache` clean, invitation+experience Jest **6 suites / 89 tests**, bargain/experience/component Jest **20 suites / 259 tests**, `npm run build` green; live `/api/health` `status=ok release=fbfe300 envMissing=[]`. Documentation-only follow-up commit; the deployed runtime is `fbfe3007`.

- `fix(bargain): size the side shopkeeper from the experience avatar size` (committed `02d185e2`, **deployed release `02d185e`**). Desktop: the bargain side-rail shopkeeper now reads `avatarSize` (sm/md/lg) from Bargain Experience instead of the fixed 272px rail / 252x276 box (md = 200px rail, 168px avatar), so the chat gains ~72-104px and the oversized avatar plus dead white space beside it are gone; reactions still flow from character state to both the desktop stage and the mobile header (`data-avatar-size` + CSS vars on `.cg-stage.cg-stage--side`). Verified at 1280x900: 40px header avatar, 111px header, rail per avatarSize, 83px strip, overflow 0, no errors. Mobile: header avatar cell grew 52x52 to 74x70 (70px art, 4px gutters), header 128px, chat 525px, keyboard lift still exact (dialog 0-560, strip/prompt/helper hidden), overflow 0. Verified: typecheck, lint clean, bargain Jest **15 suites / 176 tests**, `npm run build` green, live `/api/health` `status=ok release=02d185e envMissing=[]`, `npm run test:browser -- https://cart-gain.com` 5/5 zero overflow/errors.

- `fix(bargain): enlarge the mobile header shopkeeper` (committed `01d1df96`, **deployed release `01d1df9`**). Grew the real mobile header avatar from 52px to 64px and tightened the mobile header grid gap from 8px to 4px so the shopkeeper reads clearly and the centre whitespace is mostly filled, without stretching the sprite (each expression cell is still square). Desktop is untouched: the direct and drawer headers keep their 40px avatar, the side stage stays 272px, the product strip stays 83px, and the mobile-only row is not rendered. Measured live at 390x844: avatar 64x64 centred at x=163 (title ends 159, right group starts 231), header 122px, strip 58px at y=125, chat 531px, composer 60px, zero overflow; the keyboard spoof (visible 560, inset 284) still puts the dialog at exactly 0/560 with strip, prompt row and helper hidden and a 360px transcript. Desktop CDP at 1280x900: 40px avatar, 111px header, 272px stage, 83px strip, no mobile row, zero overflow/errors. Verified: `npm run typecheck --silent`, `npx next lint --no-cache` (no warnings), bargain Jest **15 suites / 174 tests** (`--runInBand`), `npm run build` green, live `/api/health` `status=ok` `release=01d1df9` `envMissing=[]`, and `npm run test:browser -- https://cart-gain.com` 5/5 with zero errors/overflow. This docs log entry is a follow-up commit only; the deployed runtime code is `01d1df9`.

- `fix(bargain): polish the mobile widget and lift it above the keyboard` (committed `4250e688`, **deployed release `4250e68`**), `fix(bargain): slim the mobile product card and hide it while typing` (`e852126`), `fix(bargain): anchor the embedded panel to the visual viewport` (`2ffa3f0`), `fix(bargain): hide the composer helper while the keyboard is open` (`a7dc19a`, **live release `a7dc19a`**). Compact (≤680px / container ≤520px) aerial pass with the desktop panel untouched: the 96px header avatar is now a 52px avatar centred by a `minmax(0,1fr) auto minmax(0,1fr)` grid row, the tab/trust rows lost ~10px of padding and the strip's compact card is `dense` (38px thumb, 6px padding, smaller title/price/badge), cutting the mobile top chrome from 121px to 110px and the product strip from 82px to 58px so the transcript is 543px on a 390×844 phone. The composer shrank to a compact 40px input / 38px send with the prompt chips in a 28px row (full-width name-price button, labels hidden) and the panel draws safe-area padding. Keyboard handling is now real rather than `dvh` hope: `useVisualViewportMetrics` reports `inset = max(0, innerHeight - vv.height - vv.offsetTop)` and `visibleHeight`, the root exposes `--cg-kb-inset`/`--cg-visible-height`/`cg-keyboard-open` (threshold 120px, never `offsetTop`-subtracted or iOS page-scroll falsely reads closed), the non-embed `.cg-panel-fixed` is lifted and capped by CSS, and the Shopify embed dialog is now bottom-anchored with inline `height/max-height: var(--cg-visible-height)` + `translateY(calc(-1 * var(--cg-kb-inset)))` — the earlier lift only reached the non-embed panel because the embed dialog is absolutely positioned inside the fixed root. While the keyboard is open the product strip, prompt row and helper row hide (the helper needed `!important` because it carries an inline `display: flex`) and the chat log scrolls to the newest reply. Desktop and the non-compact layout keep the old sizes (`dense` is only passed when `isCompact`). Verified: `npm run typecheck --silent`, lint clean, bargain Jest **15 suites / 174 tests** (`--runInBand`), full Jest **306 suites / 3268 tests** (1 skipped; the parallel-only `storefront-demo-save` flake stays a known `--runInBand` case), `npm run build` green, `npm run test:browser -- https://cart-gain.com` 5/5 with zero overflow/errors, live `/api/health` `status=ok` `release=a7dc19a` `env.missing=[]`, and a headless-Chrome 390×844 CDP pass: closed dialog 390×844, strip 113→171 (58px), chat 171→714, zero overflow/errors; spoofed keyboard (visible 560, inset 284) put the dialog at exactly y=0 h=560 with strip/prompt/helper `display:none` and a 372px transcript. Still unverified visually in a real iOS/Android keyboard: the visual-viewport math is measured in emulation only.

- `feat(bargain): make the shopkeeper product-aware with an AI-first reply path` (committed `40fd20b3`), `fix(bargain): keep the shopkeeper visible on small screens` (`d46a99c9`), `fix(recovery): label the WhatsApp CTAs clearly` (`f4a54e77`), `test(ai): stop pinning exact provider timeout numbers` (`1683c4ec`), **pushed and deployed (live release `856d70b`, which also carries the separate `perf(bargain)` commit that landed on top)**. The primary API was being bypassed: a greeting, a joke or a "convince me" was answered from a canned template that mentioned nothing about the product, so the model never saw the shopper's real question. Canned copy is now fallback-only — `negotiateStep` sends every real conversational turn (greeting, small talk, hesitation, joke, banter, flattery, off-topic, trend talk, product question) to the model with the full mastery and playbook, while only the deterministic paths stay deterministic (abuse firewall, absurd offer, over-list accept, best-price math, value/budget clarification, and the degenerate modes `nonsense|random|emoji_only|probe|insult`; `shouldForceCompactPrompt` in `src/lib/bargain/live-turn.ts` is the single gate). New `src/lib/bargain/selling-bridge.ts` ties the shopper's need in their own words to the verified product anchors (merchant-approved selling points → catalog identity → tags → compare-at saving) and asks for ONE next step; it is bounded to 700 chars, comes only from the verified `ProductContext`, and never invents a spec, review, popularity or scarcity. The bridge and the verified product facts are now the FIRST blocks of the per-turn context (a bounded `productContextToCompactPromptBlock` on token-constrained turns), ahead of intent, state and the scenario playbook, and `COMPACT_CONTEXT_CHAR_BUDGET` was raised 3000 → 4600 so the product survives truncation (the prompt-cache prefix is unchanged). A reply that already sells and closes is left alone; a reply with no verified value is grounded by `strengthenSalesPitchReply` with one proven fact plus one close, and the deterministic sales-pitch template is only the offline fallback (`salesPitchRequest` survives every degraded path). Canned replies can no longer repeat themselves (`reflexReplyRepeats` falls through to the model). Role-play is read as banter, not hesitation: "i think i am batman" used to be answered "No rush at all..." — `RE.hesitant` now matches only genuine deferrals and the live-turn classifier maps role-play to `playful` while a real question about a fictional product stays a product question. The shopkeeper is no longer hidden on phones: the side stage is a 104px always-visible rail with the avatar scaled to 52%, and the desktop stage is larger (272px rail, 252×276 avatar); both widgets render it regardless of the compact-chat layout. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (no warnings), full Jest **305 suites / 3249 tests** (1 skipped), `npm run build` (**44/44** static pages), `git diff --check` (LF→CRLF warnings only). Still open: the storefront is password-protected, so the rendered widget could not be verified visually; the concurrent latency work (`src/lib/ai-client.ts` timeouts 6s/12s → 4s/6s, `conversation-utils.ts`, `LivingShopkeeper3D.lazy.tsx`) was left untouched by these commits and landed separately as `perf(bargain)` `856d70bb`, which is the live release.

- `feat(bargain): handle conversational intents and stop the undefined product title` (this commit), **pushed and deployed**. The shopkeeper treated every message as a negotiation: a greeting, a joke, "I had a tough day", a personal story, an unrelated question, a complaint, a goodbye or a thank-you was all funnelled back into a price objection (and counted as "off-topic", so playful shoppers were punished for small talk). `analyzeIntent` now classifies ten conversational intents (`GREETING`, `INTRODUCTION`, `CASUAL_CONVERSATION`, `JOKE_HUMOUR`, `EMOTIONAL_MESSAGE`, `PERSONAL_STORY`, `UNRELATED_QUESTION`, `COMPLAINT`, `GOODBYE`, `ACKNOWLEDGEMENT`) with shopper-intent categories `L`–`T`, and the price/budget/value signals still win whenever the shopper actually raises them ("hi, can you do 700?" stays a bid). `shopperIntentToPromptBlock` gives the engine a persona-appropriate instruction per intent (validate before steering to price, never discount to fix a service complaint, never pressure-sell from a personal story, close briefly on a goodbye), `chatFallback` has a deterministic persona reply for each one, the off-topic counter now only counts prompt-probing and genuinely distracting topics (benign small talk is no longer punished), and the rapid-reply copy stops pushing a price on every turn. The prompt quality rules now say plainly that not every message is a negotiation. **Product title:** `productTitle` could be `undefined`, so the literal string "undefined" leaked into the opening greeting, the prompt and the rapid replies; both `/api/bargain/start` and `/api/bargain/offer` now resolve a title server-side (merchant override → real catalog title → the shopper's own hint → a bounded description slice → a safe "this item"), `buildOpeningMessage` in both the engine and the service never emits an empty/undefined title, and `/api/bargain/start` accepts an optional `productTitle` hint (bounded to 300 chars) from the storefront. The shopkeeper stage is now visible in the compact chat view as well, and the campaign editor stops sending `null` discount fields (the schema accepts them, but the field is simply omitted when the discount is off). Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (no warnings), full Jest **304 suites / 3224 tests** (1 skipped), `npm run build` (**44/44** static pages).

- `fix(recovery): send storefront reminders on WhatsApp and email` (committed `615930cf`), `fix(recovery): negotiate the WhatsApp template parameter count` (`2ac34daa`), `fix(recovery): let the WhatsApp negotiation reach every parameter count` (`37daf468`), `fix(recovery): negotiate the WhatsApp parameter format on 132018` (`f8903fd5`), `fix(db): add the missing MerchantVoice brand knowledge migration` (this commit), **pushed and deployed**. The storefront "Save my reminder"/"Send my reminder" opt-in only ever delivered one channel: the public `POST /api/recovery/opt-in` fired the sends without awaiting them, only sent the WhatsApp channel, and deduped "already sent" globally instead of per channel, so a shopper who consented to both got WhatsApp and never email (and the response said `reminderSent: true` regardless). The route now awaits every send, sends on **every** consented channel (email included), dedupes per channel, and reports the real per-channel outcome (`emailSent`, `whatsappSent`, `whatsappError`, `emailError`, `reminderSent`); `sendRecoveryReminder`/`sendOptInConfirmation` return per-channel results, log failures, and persist a `skipped` `RecoveryReminder` row instead of silently swallowing them; `ReminderOptInWidget` and the theme capture script show which channel actually worked. The WhatsApp sender itself could not survive Meta's template rules: the approved templates disagree on body-parameter count and format, so a fixed shape always failed with `(#132000) Number of parameters does not match the expected number of params` or `(#132018) There's an issue with the parameters in your template`. `src/lib/services/whatsapp.ts` now **negotiates the template shape from Meta's error** — candidates across body-param count (full→0) × named/positional × header+button/header/button/body-only, an attempt ceiling of 24, a per-send budget (`WHATSAPP_SEND_BUDGET_MS`, default 45s) and a timeout (`WHATSAPP_SEND_TIMEOUT_MS`, default 30s) with one retry; count mismatches drop a body param, `132018` flips named↔positional, header/button errors drop that component, and the accepted shape is returned to the caller (`acceptedShape`) so the next send starts from the shape that worked. `src/lib/recovery/journeys/service.ts` now normalizes phones through `normalizeWhatsAppPhone` so one shopper cannot become two identity rows, and `/api/health` reports the live template names/format (`checks.whatsapp.utilityTemplate`, `reminderTemplate`, `paramFormat`, `paramNames`, `imageHeader`, `button`). **Theme editor:** the three storefront blocks now compute `cg_design_mode` from `request.design_mode` (Liquid has no `or` operator and `design_mode` is not a valid app-block object — `{% assign cg_design_mode = design_mode or request.design_mode %}` failed theme validation with `Expected end_of_string but found id`), omit `data-cg-src` in the editor, skip `dwell.js`/`behavioral-tracker.js`, and render `cg-recovery-capture` with `editor: cg_design_mode` so the capture snippet shows a disabled preview instead of POSTing from the editor. The storefront theme extension is released as **`cartgain-71`** (the per-channel capture copy, the editor preview guard, and the Liquid fix). **Production DB defect:** `prisma/schema.prisma` had `MerchantVoice.brandFaq`/`brandSellingPoints` with **no migration**, so every `merchantVoice.findUnique()` in the recovery job threw `The column MerchantVoice.brandFaq does not exist in the current database`; migration `20261206100000_add_merchant_voice_brand_faq` adds both JSONB columns (`ADD COLUMN IF NOT EXISTS`, default `[]`) and was applied with `prisma migrate deploy`. Verified live on `test6cg.myshopify.com`: WhatsApp-only opt-in → `whatsappSent:true`; email-only → `emailSent:true`; both → `emailSent:true, whatsappSent:true, linkedCart:true`; the **abandoned-cart campaign** now delivers on both channels too (cart `5745b8de62fb0295fb6a9e204079af34`: WhatsApp `delivered` with a real `wamid` and `read` receipt, email `delivered` with a Resend id — the campaign rotates one channel per step, email then WhatsApp, so the WhatsApp step only becomes due 24h after the email step). Gates: `npm run typecheck --silent`, `npm run lint -- --no-cache`, targeted recovery/whatsapp suites green (24 suites / 269 tests at `615930cf`, 14 whatsapp tests), full Jest 304 suites / 3222 tests at `615930cf`, `npm run build` OK; live `/api/health` `status=ok`, release matching HEAD, `env.missing=[]`, DB/Redis/billing USD ok.

- `fix(billing): repair Shopify plan-change verification and install conflicts` (committed `725ebd1f`, **pushed and deployed release `725ebd1`**). Fixed the two live errors a merchant hit. **"Billing could not start. We could not verify your previous plan change with Shopify."** Root cause: the by-id `AppSubscription` query asked for `confirmationUrl`, a field the **2026-04 Admin API does not expose on the `AppSubscription` node** (its fields are `createdAt`, `currentPeriodEnd`, `id`, `lineItems`, `name`, `returnUrl`, `status`, `test`, `trialDays`; the confirmation URL is only returned by the `appSubscriptionCreate` mutation — verified against the 2026-04 Shopify docs). Shopify rejected the whole query, so every pending plan change looked unverifiable and the merchant was stuck. The query no longer asks for the field, the approval URL is **persisted when the charge is created** (new `Subscription.pendingConfirmationUrl`, migration `20261205160000_add_subscription_pending_confirmation_url`, applied in production), `getShopifySubscriptionById` now returns a `ShopifySubscriptionLookup { missing, subscription, error }` so an uncertain answer is never mistaken for "gone" and the reason is logged server-side (`[SHOPIFY_BILLING] GraphQL error:`), and `getActiveShopifySubscription` / `reconcileShopifySubscription` never treat a **PENDING** charge as the live subscription (a plan is never granted before the merchant approved the charge; the pending charge can no longer overwrite the live subscription id). `pendingChangeState` now treats only the documented terminal statuses (`CANCELLED`/`DECLINED`/`EXPIRED`) as declined — `FROZEN`, `ACCEPTED` and any unknown status keep the pending state, so a second charge can never be created while the first may be alive. The merchant is never dead-ended: the pending approval URL is returned with the 409 (`PLAN_CHANGE_PENDING`, `pendingConfirmationUrl`, `verificationFailed`) and the dashboard shows an Approve/Cancel banner (with an honest note when the approval link is unavailable). **"Store already linked to another account"** dead-ended the install on a bare `shopify_error` and created a stray account before discovering the conflict; the connected store is now resolved **first**, and a shop owned by another account sends the merchant to `/login?error=StoreConnectedElsewhere&shop=…&host=…` (sign in with the account that owns the store) instead of connecting the same shop twice or handing this person the other account's dashboard (a shop employee is not the account owner); `/api/shopify/connect` answers 409 with `STORE_CONNECTED_ELSEWHERE` and actionable copy. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), targeted suites **10 suites / 105 tests**, full Jest **303 suites / 3183 tests** (1 skipped), `npm run build` (**44/44** static pages), `git diff --check` (LF→CRLF warnings only). Live `/api/health`: `status=ok`, `release=725ebd1` (== `git rev-parse --short=7 HEAD`), `checks.billing.usdConfigured=true`, `env.missing=[]`, DB/Redis ok; production DB confirms the new `pendingConfirmationUrl` column exists and the Pro grant on `test6cg` is untouched (`manualGrant=true`, `revenueShareAccrued=0`). New tests: `src/lib/shopify-billing/__tests__/{subscriptions,plan-change,service}.test.ts`, `src/app/api/payments/create-subscription/__tests__/route.test.ts`, and `src/app/api/shopify/callback/__tests__/store-linked-elsewhere.test.ts`. Still blocked (external only): a real merchant approval of the yearly charge on a dev store; the stale pre-fix pending charge on `test7cg` (`gid://shopify/AppSubscription/30728913052`, created before the URL was persisted) has no approval URL and must be cancelled with "Cancel this change" and re-created (the new URL is stored); Shopify Billing subscribe/cancel on a real store; Partner Dashboard scanner/install; Level 2 protected data; WooCommerce staging credentials; a real paid-order A/B.

- `fix(billing): keep complimentary plans out of the money path` (committed `7296fa09`), `feat(health): report whether the USD billing price set is usable` (committed `f0071ff7`), `fix(billing): roll the usage window of a complimentary plan` (committed `d3433076`), **pushed and deployed release `c47e057`** (the final HEAD). Closed the last code-side live-merchant blockers found in a full production-readiness pass. **Complimentary plans:** a dev-store/partner/support grant has no charge behind it, so the money path must treat it as nothing to collect: the subscription-reminder job would have emailed a merchant a renewal notice for a plan that is never charged, the revenue-share sweep would have created invoices that can never be settled, and revenue share would have accrued for a plan nobody is billed for. All three now skip a complimentary plan (`BargainGate.manualGrant` → `revSharePercent = 0`; `purchase.ts` writes no revenue-share event; the Shopify `orders/create` webhook does not accrue; `processSubscriptionReminders` sends no renewal/expiry mail; `processRevenueShareBilling` invoices nothing) while the recovered value — the real merchant metric — still accrues. The sweep also **rolls the usage window** of a complimentary plan (meters reset, 30-day window advances, no invoice) so a grant that lasts months keeps enforcing its plan limits instead of freezing them at the moment of the grant. **USD prices:** all 13 `SHOPIFY_BILLING_USD_*` vars were **present but empty in production**, which silently made every USD shop un-buyable (Shopify bills each shop in its own currency, so INR merchants were unaffected and nothing looked broken). They now carry the published prices — Growth US$14.99/mo, US$149.90/yr, cap US$60; Pro US$39.99/mo, US$399.90/yr, cap US$120; overage US$0.02/message, US$0.30/US$0.18 per deal, US$0.04 per cart; `SHOPIFY_BILLING_USD_INVOICE_FLOOR=1` — matching the pricing page (US$14.99 / US$39.99 monthly) and the terms page (US$60 / US$120 caps). Because `vercel env pull` returns empty strings for encrypted vars in this shell (and the REST API returns the same for every sensitive var), the only trustworthy verification is a runtime signal: `/api/health` now reports `checks.billing = { status, usdConfigured }` (non-fatal, prices never exposed, a warning is logged when the set is incomplete), and live `usdConfigured=true` proves the values landed. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), full Jest **302 suites / 3171 tests** (1 skipped), `npm run build` (`44/44` static pages), `git diff --check` (LF→CRLF warnings only). Live `/api/health`: `status=ok`, `release=c47e057` (== `git rev-parse --short=7 HEAD`), DB/Redis ok, `env.missing=[]`, `unpadded=false`, AI primary+fallback configured, email (Resend+SMTP) configured with a delivery webhook, WhatsApp appSecret+verifyToken/configured, `checks.billing.usdConfigured=true`, Shopify app bridge ready; public routes `200`, `/api/subscription` + both job routes `401` unauthenticated, the two POST-only routes `405` on GET; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero error matches. The Pro grant on `test6cg.myshopify.com` was re-read from production after the deploy: `plan=pro, status=active, manualGrant=true, revenueShareAccrued=0` with zero open/pending invoices. Still blocked (external only): a real merchant approval of the yearly charge on a dev store, Shopify Billing subscribe/cancel on a real store, a fresh four-scope install and the Partner Dashboard scanner, Level 2 protected data, WooCommerce staging credentials, a real paid-order A/B, and the Partner Dashboard listing must show the same USD prices ($14.99 / $39.99, caps $60 / $120).

- `fix(pricing): show the committed annual total on the pricing page` (committed `04a7792e`), `feat(dashboard): cache dashboard tab data and scope fetches to the resolved store` (committed `b56bc042`), `feat(billing): smooth Shopify plan changes and support complimentary plans` (committed `0256c0f5`), **pushed and deployed release `0256c0f`**. Shipped the four outstanding dashboard/billing asks and repaired the damage a concurrent agent caused to `src/lib/recovery/send.ts` (a truncated rewrite that had dropped `escapeHtml`, null-safe `cartId`, both-channel sends and quiet hours), to the deleted `src/app/api/payments/create-subscription/__tests__/route.test.ts`, and to the weakened `src/app/api/recovery/reminder-set/route.ts` (it had lost the per-contact 5/h limit, the consent-applied verification, the store-row lookup, the journey creation and the immediate send) — all three were restored from the hardened deployed baseline. **Pricing:** the public yearly cards only showed the per-month amount with a `/mo billed yearly` label, so the amount actually committed was invisible; each yearly card now shows the per-cycle amount plus the real committed yearly total, the label is `/mo x 12 cycles`, and the copy explains that Shopify bills the annual tier in 30-day cycles instead of promising one yearly invoice. **Dashboard:** tab data is served from a short-lived client cache with a background refresh, and no request is sent before the store id resolves (a null `storeId` could otherwise ask another store for numbers); the billing banner keeps fetching live subscription state so a plan change is never shown from cache; the Shopify connect ownership check now only treats a *connected* Shopify store as a conflicting owner, so a merchant's own leftover store row cannot block reconnection. **Plan changes:** Shopify requires merchants to change their plan without contacting support, so the dashboard now links straight to Shopify's own approval page for a pending charge (`confirmationUrl` is read back by `getShopifySubscriptionById`) and can withdraw that pending charge through the new authenticated `POST /api/billing/shopify/cancel-pending-change` route (10/5min, shop-scoped, the pending charge is cancelled at Shopify first, and the local pending state is cleared only once Shopify confirms it — an uncertain answer is never treated as a cancellation). **Complimentary plans:** a dev store, partner or support-case grant is now a first-class state (`Subscription.manualGrant`, migration `20261205120000_add_subscription_manual_grant`, applied in production): the Shopify reconcile never downgrades it and the entitlement never expires it, because no charge sits behind it, and the dashboard says "Complimentary plan — granted by CartGain" instead of showing a price and a next-charge date that do not exist. `yashwantkaushik43@gmail.com` / `test6cg.myshopify.com` was granted Pro this way (the previous local-only grant was wiped by the Shopify reconcile on the next dashboard load). Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), full Jest **301 suites / 3163 tests** (1 skipped), `npm run build` (`44/44` static pages), `git diff --check` (LF→CRLF warnings only). Live `/api/health`: `status=ok`, `release=0256c0f` (== `git rev-parse --short=7 HEAD`), DB/Redis ok, `env.missing=[]`; `/pricing` `200` with the new committed-total string in the pricing chunk, `/api/subscription` + `/api/billing/shopify/cancel-pending-change` + `/api/recovery/send-now` + the job route `401` unauthenticated, `/bargain/embed` and `/api/bargain/experience` `200`; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero error matches. Still blocked: a real merchant approval of the yearly charge on a dev store (needs the Shopify admin), Shopify Billing subscribe/cancel on a real store, USD billing env vars, a real paid-order A/B, Partner Dashboard scanner/install, Level 2, and Woo staging credentials.

- `feat(recovery): add storefront reminder opt-in and merchant send-now` (committed `6413e561`), `fix(billing): fail closed when a pending plan charge is uncertain` (committed `89cd476d`), `feat(seo): canonical host redirect, locale alternates and og video helper` (committed `12d51f2a`), `fix(dashboard): show the real annual commitment on the subscription page` (committed `678a05e4`), **pushed and deployed release `678a05e`**. Shipped the concurrently authored recovery-reminder work after hardening it, closed a second plan-change race, and repaired the in-flight SEO edits. **Recovery:** the tracked cart page now renders a real `ReminderOptInWidget` (replacing `CaptureCustomerName.tsx`) that records the consent, links it to the cart and delivers the reminder immediately while the scheduled journey stays alive. The public `POST /api/recovery/reminder-set` is deliberately narrow: the shop must resolve to a real connected store, the contact is rate-limited per IP (10/5min) and per contact hash (5/h), the stored consent must actually apply to the submitted email/phone (mismatch ⇒ 400, nothing sent), and the cart is addressed by the store's own cart token, so no cart from another merchant can be touched; cart/product copy always comes from our own rows, never from the request. The merchant `POST /api/recovery/send-now` sends one of the merchant's own carts on demand: the cart is scoped to the signed-in merchant's store (`id` or `cartId`), the recipient is resolved from the cart's journey link or its consented identity, so a caller can never name an address to message, a discount code is only attached when it matches the merchant's own `Campaign.discountCode`, and per-user (10/5min) + per-cart (3/h) limits apply; no consent ⇒ 409. Messages escape every shopper/store/opt-out value with `escapeHtml`, and the email channel is now sent on its own when consented instead of only as a WhatsApp fallback. **Billing:** the pending-charge lookup treated any non-decline answer as proof the charge was gone, so a slow Shopify answer could clear the pending state of a still-open charge and let the next change start a second replacement charge; the pending state is now cleared only on a confirmed `DECLINED|EXPIRED|CANCELLED` or confirmed absence, and an uncertain answer keeps the state and answers `409 PLAN_CHANGE_PENDING`. **Dashboard:** the annual plan card now shows the committed 12-cycle total next to the per-cycle amount and the monthly revenue-share cap; the copy matches how Shopify really bills (a 30-day cycle, not one yearly invoice) and the amounts use the store's display currency, so a USD shop no longer sees a hardcoded rupee symbol next to a formatted amount. **SEO:** public pages point every locale alternate at the canonical URL, `ogVideo()` is typed against the Next.js metadata types (the previous private shape did not compile: `Metadata['openGraph']['videos']` is `OGVideo | OGVideo[]`), and the canonical-host redirect is now scoped to our own aliases only (www and insecure canonical host → `https://cart-gain.com`); localhost, Vercel previews, `custom.cart-gain.com` and embedded Shopify hosts are untouched and **API requests are never redirected**, because a redirect there moves the call to another deployment and loses the session. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), full Jest **300 suites / 3149 tests** (1 skipped), `npm run build` (`44/44` static pages), `git diff --check` (LF→CRLF warnings only). New tests: reminder-set and send-now route suites, `src/lib/recovery/__tests__/send.test.ts`, and canonical-redirect cases in `src/__tests__/middleware-embed.test.ts`. Live `/api/health`: `status=ok`, `release` == `git rev-parse --short=7 HEAD`, DB/Redis ok, `env.missing=[]`; public routes `200`, `/api/subscription` + both job routes + `/api/merchant/products` `401` unauthenticated, `/api/recovery/send-now` `401` unauthenticated, `/api/recovery/reminder-set` `OPTIONS` `204`; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero error matches. Still blocked: a real merchant approval of the yearly charge on a dev store (needs the Shopify admin), USD billing env vars, Shopify Billing subscribe/cancel on a real store, a real paid-order A/B, Partner Dashboard scanner/install, Level 2, and Woo staging credentials.

- `fix(billing): stop writing razorpay-only columns to subscriptions` (committed `832de4fd`, **pushed and deployed release `832de4f`**). Fixed the live `PrismaClientValidationError: Unknown argument pendingPlanId` on `prisma.subscription.update()`: the Shopify plan-change helpers (`pendingPlanChangeData`, `clearPendingChangeData`, `appliedPlanChangeData`) cleared the pending state with the **RazorpaySubscription** columns (`pendingPlanId`, `pendingStartAt`, `pendingAuthorizedAt`) as well as the Shopify ones, and those values are spread straight into `prisma.subscription.update()`/`upsert()`, where an unknown column is a runtime Prisma validation error (TypeScript cannot see it through a spread). Consequences in production: the Shopify reconcile could never downgrade a cancelled subscription, and the plan-change handshake could never record its pending state. The off-platform pending state lives on the `RazorpaySubscription` row, so it is cleared there and not on the Shopify `Subscription` row. The regression test now pins every key of all three helpers against the real `Subscription` columns from the Prisma DMMF, so an unknown column can never reach the database again. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), targeted billing suites **11 suites / 95 tests**, full Jest **297 suites / 3120 tests**, `npm run build` (`44/44` static pages). The exact failing payload was replayed against the production Prisma client with a non-existent probe id: it now passes client-side validation and only fails with `P2025` (record not found), while the old payload still reproduces `PrismaClientValidationError` (negative control). Live `/api/health`: `status=ok`, `release=832de4f` (== `git rev-parse --short=7 HEAD`), DB/Redis ok, `env.missing=[]`; public routes `200`, `/api/subscription` + both job routes `401` unauthenticated; fresh Vercel logs have zero `Unknown argument`/`PrismaClientValidationError`/`reconcile failed` matches. The one row left stale by the bug (`cmx7s0ja50004oqaqzo7jdfyr`, `plan=growth`, `status=pending`) grants no paid entitlement (entitlement requires `status=active`) and self-heals through the app's own reconcile on the merchant's next dashboard load or the next Shopify billing webhook; it was deliberately not hand-edited.

- `fix(billing): make Shopify annual plans work and support plan changes` (committed `53b2c8e5`, **pushed and deployed release `fbbc1d5`**). Fixed the live "Billing could not start … Annual app subscriptions can not be created with usage based pricing plans" failure: Shopify only allows a usage (revenue-share) line item on a 30-day recurring fee, so the annual tier is now sold as a **discounted 30-day subscription for 12 cycles** (`appRecurringPricingDetails.discount = { value: { amount }, durationLimitInIntervals: 12 }`, recurring = the monthly price) — the revenue-share line item and overage keep working and the 12-cycle total equals the advertised annual price (`resolveShopifyPlanTerms`, `SHOPIFY_ANNUAL_COMMITMENT_DAYS = 12 × 30`). Plan changes (App Store requirement 1.2.3) are now a two-step handshake with **no cancel-first**: the replacement charge is created with `replacementBehavior: STANDARD` while the current subscription stays active, the merchant keeps their current plan and every service until they approve, a decline only discards the pending change, and the pending state is tracked in new `Subscription` columns (`pendingShopifySubscriptionId` unique, `pendingPlan`, `pendingBillingPeriod`, `pendingAmount/Currency`, `pendingAnnualCommitmentEnd`, `pendingStartedAt`) plus the applied terms (`billingPeriod`, `billingAmount/Currency`, `annualCommitmentEnd`, `shopifyNextChargeAt`). The local window stays a 30-day usage/metering window on every tier (monthly limits must still reset monthly) while the annual commitment is anchored on the approval date. `getShopifySubscriptionById` polls a pending charge by gid (`missing` is only true when Shopify confirms absence, so an uncertain answer never discards state); the old-subscription cancellation that Shopify sends when a replacement is approved can no longer downgrade the merchant mid-change. Entitlement is now provider-aware (a Shopify plan never expires on the local period end; `status` is authoritative) and `/api/subscription` always reconciles Shopify, exposes the annual terms (`cycleAmount`, `committedTotal`, `billingModel`, `cycleCount`), the next charge date and the pending-change state. New: renewal/expiry/annual-term/pending-change reminder emails (`src/lib/jobs/processSubscriptionReminders.ts`, idempotent through the new `SubscriptionReminder` table, 7/3/1-day stages), `/api/jobs/subscription-reminders`, and `vercel.json` crons for `/api/jobs/process-billing` (Shopify usage + Woo/Razorpay invoicing — previously never scheduled) and `/api/jobs/subscription-reminders`. The dashboard now shows the annual terms, the committed-rate end date, the next charge and a Shopify "approve in Shopify" banner; cancelling withdraws a pending change before downgrading; the public pricing page explains the 30-day cycles and carries the chosen period into signup → plan selection. Migrations `20261204120000_add_shopify_billing_plan_terms` and `20261204130000_add_subscription_reminders` are applied in production. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), `npx prisma validate` (standing `relationMode` index warnings only), targeted billing suites **7 suites / 76 tests**, full Jest **297 suites / 3118 tests**, `npm run build` (`44/44` static pages), `git diff --check` (LF→CRLF warnings only), and a Vercel build with **59** migrations, all applied and none pending. Live `/api/health`: `status=ok`, `release=fbbc1d5`, DB `185ms`, Redis `20ms`, `env.missing=[]`, `unpadded=false`, AI/email/WhatsApp/Shopify checks ok; `/`, `/pricing`, `/privacy`, `/dpa`, `/terms`, `/api/bargain/experience` all `200`; `/api/jobs/process-billing`, `/api/jobs/subscription-reminders` and `/api/subscription` correctly `401` unauthenticated; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero error matches. Still blocked: a real merchant approval of the yearly charge on a dev store (needs the Shopify admin), USD billing env vars, Shopify Billing subscribe/cancel on a real store, a real paid-order A/B, Partner Dashboard scanner/install, Level 2, and Woo staging credentials.

- `feat(bargain): verify replies and manage per-product merchant faq` (committed `b61f6f86`, **pushed and deployed release `fbbc1d5`**). Added a deterministic reply-verification layer for the storefront shopkeeper (`src/lib/bargain/reply-verification.ts`): every generated reply is checked for well-formedness, rubbish markers, floor leaks, meta floor talk and prompt leaks before it reaches the shopper; a failing reply gets one bounded in-persona regeneration attempt (`regenerateVerifiedReply`, 8s timeout, last 4 messages) and otherwise falls back to the hard-coded in-character reply, so a bad turn can never leak a floor or ship an AI disclaimer. Added merchant-managed brand knowledge: store-level brand FAQ + approved selling points (`MerchantVoice.brandFaq` / `brandSellingPoints`, surfaced by `GET/PUT /api/merchant/config`), per-product FAQ and selling points (`BargainProduct.merchantFaq`, validated by `bargainProductUpsertSchema`), a merchant products page with its own session-authenticated API route (`/merchant/products`, `GET /api/merchant/products`, both scoped by `userId` + `storeId`), and the dashboard product-catalog editor to manage them; `src/middleware.ts` and `src/lib/embedded-auth.ts` keep the new merchant surface authenticated and store-scoped. Bundle offers now answer in the published shopkeeper persona (`bundleReply`), and the shopkeeper primitives/stage/avatar/storefront widgets were refreshed with the truthful price rail and breakdown. Removed the stray `BargainWidget.tsx.bak`, `tmp.txt`, `test-output.txt` and `test-results.txt` artifacts (stale snapshots and test logs, never meant to ship). Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), full Jest **297 suites / 3118 tests**, `npm run build` (`44/44` static pages), `git diff --check` (LF→CRLF warnings only), and the same Vercel build with **59** migrations, all applied and none pending. Live `/api/health`: `status=ok`, `release=fbbc1d5`, DB `185ms`, Redis `20ms`, `env.missing=[]`, `unpadded=false`, AI/email/WhatsApp/Shopify checks ok; `/`, `/pricing`, `/privacy`, `/dpa`, `/terms`, `/api/bargain/experience` all `200`; `/api/jobs/process-billing`, `/api/jobs/subscription-reminders` and `/api/subscription` correctly `401` unauthenticated; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero error matches. Still blocked: a real paid-order A/B, Partner Dashboard scanner/install, Level 2, and Woo staging credentials.

- `fix(bargain): personalize post-deal confirmations` (committed `84ea7887`, **pushed and deployed release `84ea788`**). Made the live post-deal helpers persona-aware and wired the published shopkeeper persona into `/api/bargain/accept` and `/api/bargain/checkout-accept`, so accepted-deal and checkout confirmations use calm strict/playful/friendly copy instead of one generic message; no pricing, floor, accept-authority, API contract, DB, or migration changes. Restored two concurrently corrupted files (`offer/route.ts`, `over-list-offer.ts`) to the verified `924acf4d` baseline before committing so no mojibake/truncated code shipped. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), targeted accept/checkout/post-deal suites **4 suites / 34 tests**, full Jest **278 suites / 2851 tests**, Genesis benchmark **2 suites / 21 tests**, `npx prisma validate` (standing `relationMode` index warnings only), `npx next build` (`43/43`, only `PRODUCTION_DB_HOSTS` warning), `git diff --check`, and Vercel build with `54` migrations and none pending. Live `/api/health`: `status=ok`, `release=84ea788`, DB `183ms`, Redis `18ms`, `env.missing=[]`, `unpadded=false`, AI/email/WhatsApp/Shopify checks ok; flags `BARGAIN_QUOTE=false`, `BARGAIN_DUAL_AGENT=false`, `BARGAIN_TREND_INTELLIGENCE=true`, `CUSTOMER_RAZORPAY_PAYMENT_LINK=false`. `/`, full `/bargain/embed?...`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all `200`; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero `GraphQL`, `denied`, `access-denied`, `131049`, `rate-limit`, `Unhandled`, `TypeError`, `ReferenceError`, `BARGAIN_AI_DEGRADED`, or `HTTP 429` matches. Still blocked: independent `9+/10` scoring, live provider benchmark, real paid-order A/B, Partner Dashboard scanner/install, fresh four-scope Shopify install, webhooks/compliance, Billing, checkout redemption/refund, Level 2, Woo staging credentials, USD billing env, and Razorpay cancellation.

- `fix(bargain): finish genesis contract and terminal wiring` (committed `924acf4d`, **pushed and deployed release `924acf4`**). Integrated the newer context-aware fallback work in `fde4f0d6` with the GENESIS final gaps: added `src/lib/bargain/application-termination.ts` plus tests so opt-out and human-support turns return one shared, public-safe terminal response with `terminationKind`, `conversationState`, `escalation`, and a sanitized `engineResponse`; wired `adaptNegotiationResult`, `sanitizeEngineResponseForCustomer`, `detectedIntent`, `objectionCategory`, and `engineResponse` into both `/api/bargain/offer` and `/api/bargain/demo`; extended `api-types.ts`, added `human_support` translations, hardened both widgets to handle terminal responses before network errors, and restored real emoji in culturally fluent rapid replies. Benchmark tests now statically pin the production route wiring. Verified on merged `master`: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), `npm test -- --runInBand --silent` (**278 suites / 2851 tests**), `npx prisma validate` (standing `relationMode` index warnings only), `npx next build` (`43/43`, only `PRODUCTION_DB_HOSTS` warning), `git diff --check`, and Vercel build with `54` migrations and none pending. Live `/api/health`: `status=ok`, `release=924acf4`, DB `154ms`, Redis `15ms`, `env.missing=[]`, `unpadded=false`, AI/email/WhatsApp/Shopify checks ok; flags `BARGAIN_QUOTE=false`, `BARGAIN_DUAL_AGENT=false`, `BARGAIN_TREND_INTELLIGENCE=true`, `CUSTOMER_RAZORPAY_PAYMENT_LINK=false`. `/`, full `/bargain/embed?...`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all `200`; browser acceptance passed 5/5 with zero errors/overflow; fresh Vercel logs had zero `GraphQL`, `denied`, `access-denied`, `131049`, `rate-limit`, `Unhandled`, `TypeError`, `ReferenceError`, `BARGAIN_AI_DEGRADED`, or `HTTP 429` matches. Still blocked: independent `9+/10` scoring, live provider benchmark, real paid-order A/B, Partner Dashboard scanner/install, fresh four-scope Shopify install, webhooks/compliance, Billing, checkout redemption/refund, Level 2, Woo staging credentials, USD billing env, and Razorpay cancellation.

- `fix(bargain): extend negotiation memory and add human handoff` (**uncommitted**, local only). Continued the GENESIS audit and closed two code-side gaps without changing floor/accept authority. `BargainConfig.sessionTimeout` now defaults to `86400` (24h) instead of `300`, with migration `20261127100000_extend_bargain_session_timeout` updating existing rows still set to `300`; merchant validation now allows up to `604800` (7 days) and the dashboard default/hint match. `analyzeIntent()` now flags explicit `needHumanSupport` and `optOutRequested` phrases with bounded English/Hinglish regexes, and `/api/bargain/offer` handles both before any model call: opt-out ends the session as `abandoned`, human support ends it with `escalation: 'human_support_required'` and emits `cartgain_bargain_human_support`; no counter-offer or attempt is consumed. Added `human_support` UI copy, intent/route/validation tests, and reused the analysis later in the route. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), `npx prisma validate` (standing `relationMode` index warnings only), targeted suites **4 suites / 71 tests**, full Jest **273 suites / 2818 tests**, `npx next build` (`43/43`, only `PRODUCTION_DB_HOSTS` warning), and `git diff --check`. Not committed, pushed, applied, or deployed. External `9+/10` scoring, real paid-order A/B, live Shopify/WooCommerce journeys, Billing, Level 2, and human-reviewed personality/humor gates remain open.

- `fix(genesis): harden payment links and benchmark harness` (committed `3f545189` and `2cf85b03`, **pushed and deployed release `2cf85b0`**). Final prior production pass verified `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), full Jest **271 suites / 2812 tests**, `npx prisma validate`, PHP `8.4.28` with `php_lint_ok_files=24`, and Genesis objective benchmark **12/12** with release gate still `pending`. Rebuilt `cartgain-woocommerce.zip` (`49,396` bytes, `31` files, `version=1.1.0`, `secretHits=0`) and verified its GitHub raw download was `200`. `shopify app deploy` released `cartgain-57` and generated checkout-extension churn was restored. First two Vercel deploys failed with `read ECONNRESET`; third succeeded and aliased `https://cart-gain.com`. Live `/api/health`: `status=ok`, `release=2cf85b0`, DB `217ms`, Redis `21ms`, `env.missing=[]`. Browser acceptance passed `/`, `/bargain/embed...`, `/privacy`, `/dpa`, `/terms` with zero console/network errors and zero overflow. Fresh logs had zero `GraphQL`, `denied`, `access-denied`, `131049`, `rate-limit`, `Unhandled`, `TypeError`, `ReferenceError`, `BARGAIN_AI_DEGRADED`, or `HTTP 429` matches. `/api/jobs/refresh-bargain-trends` returned `200` with `{"status":"ok","enabled":true,"provider":"wikimedia_pageviews","stores":1,"signals":4,"skipped":0}` after rotating Vercel `JOB_SECRET`/`CRON_SECRET`, Supabase vault id `5c307670-d1a3-46f2-8f5f-514f00b53f19`, and GitHub Actions `JOB_SECRET` via REST. Still blocked: independent `9+/10` scoring, live provider benchmark, real paid-order A/B, Partner Dashboard scanner/install, fresh four-scope Shopify install, webhooks/compliance, Billing, checkout redemption/refund, Level 2, Woo staging credentials, USD billing env, and Razorpay cancellation.

- `fix(production): close review, WooCommerce, and bargain trust gaps` (**uncommitted**, **deployed release `b4863b7`**, deployment `https://cart-gain-qqi8fc2z4-yashwantkaushik43-7988s-projects.vercel.app`, Shopify version `cartgain-56`). User asked whether CartGain was fully ready for both Shopify and WooCommerce; answer was no until live/external verification, so code-side audit gaps were closed and shipped. WooCommerce now uses coherent raw-body HMAC for webhooks/health, full canonical health signature, `ok/status/webhook` response fields, `DELETE /credentials`, real cart/contact consent payloads, product-scoped coupon validation, plugin `1.1.0`, WordPress `7.1.5` / WooCommerce `11.3.1` metadata, and rebuilt `cartgain-woocommerce.zip` (`31` files, parity OK). Shopify review work expanded compliance export/deletion, delegated the duplicate privacy webhook route, corrected public/legal/pricing/ROI copy, and made manual `myshopify.com` hidden/read-only in embedded Shopify. Bargain/security hardening fixes anonymous rejoin takeover, rejects client-supplied whole-cart `orderLevel`, disables bulk-quantity floor reductions, sets `combinesWith.productDiscounts:false`, enforces quote flags, verifies Razorpay customer-order HMAC, states quote percentages accurately, and applies targeted rate-limit fail-closed rules. `StorefrontBargainWidget` no longer sends `orderLevel`, and the flaky recovery suite now has a bounded Jest timeout. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), `npx prisma validate`, full Jest **270 suites / 2771 tests**, `npx next build` (`43/43`, only the standing `PRODUCTION_DB_HOSTS` warning), `git diff --check` (LF→CRLF warnings only), Vercel build with `52` migrations and none pending. Live `/api/health`: `status=ok`, `release=b4863b7`, DB `183ms`, Redis `22ms`, `env.missing=[]`, AI/email/WhatsApp/Shopify checks ok. `/`, full `/bargain/embed?...`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all `200`; browser acceptance passed with zero errors/overflow. Fresh Vercel logs had no GraphQL/denied/access-denied/131049/rate-limit matches other than one known `[BARGAIN_AI_DEGRADED] reason=all_tiers_failed detail=tier=primary failure=rate_limit` and its `[AI] ... HTTP 429` warning, serving template replies as designed. Shopify `cartgain-56` released; generated `cartgain-bargain/dist` churn restored. Still blocked: Partner Dashboard scanner/install, fresh four-scope Shopify install, Billing subscribe/cancel, signed compliance webhooks, live Shopify checkout/redemption/refund, WooCommerce merchant credentials and `php -l`, USD Shopify Billing env, `CUSTOMER_RAZORPAY_PAYMENT_LINK=false` plus its pre-DB link-creation race, `JOB_SECRET` smoke access, Level 2 approval, and fresh Admin performance/error-rate measurements. No git commit/push.

- `fix(bargain): restore the previous chat drawer size` (**uncommitted**, **deployed release `b4863b7`**, Shopify version `cartgain-55`). The live bargain chat looked smaller after the main-branch deploy, so the direct panel is back to the earlier `clamp(440px, 44vw, 560px)` width and `min(860px, calc(100dvh - 32px))` height in `src/components/bargain/BargainWidget.tsx`, and the Shopify theme side drawer is back to `min(560px, 94vw)` in `extensions/storefront-bargain/assets/bargain.css`. No floor/pricing, accept-authority, API, DB, or migration changes. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), drawer/polish suites `2 suites / 12 tests`, Vercel build `43/43`, live embed HTML contains the restored CSS and no old smaller values, `/api/health` `status=ok` with DB/Redis ok and `env.missing=[]`, browser acceptance with zero errors/overflow, and Vercel logs `matches=0`. Generated `cartgain-bargain/dist` churn from the Shopify deploy was restored; no git commit/push.

- `fix(production): close billing, truth, consent, and privacy gaps` (**uncommitted**, **deployed release `b4863b7`**, deployment `https://cart-gain-8v5proswy-yashwantkaushik43-7988s-projects.vercel.app`). Closed the remaining full-stack audit gaps without changing the server-authoritative floor/accept rules. Razorpay/WooCommerce revenue share now uses `resolveStoreSubscription`, `recordRazorpayUsageEvent`, and real paid invoice totals instead of the Shopify-only `bargainRevenueShareEvent`; `src/lib/bargain/purchase.ts` skips Shopify revenue events for Razorpay, refund netting handles uninvoiced Razorpay usage events, `/api/subscription` reports real `revenueSharePaid`, and `cartsUsed` takes the busiest store's count instead of a cross-store sum. Public `/api/bargain/accept` and `/checkout-accept` 409 payloads now use `publicOfferRejection(...)` so `BELOW_FLOOR_REJECTED` becomes `OFFER_REJECTED_OFFER_NOT_AVAILABLE` with no floor/minimum/base/meta leakage; internal analytics keeps the raw reason. Deal follow-up emails fail closed when no explicit identity exists. Political/devotional references stay neutral (`main neutral rehta hoon`) with no named politicians/deities in customer-facing copy; marketing examples on `/` and `/bargain` are now illustrative and remove best-seller, Amazon, guarantee, urgency, and numeric-floor claims. Cashfree webhook contact lookup only uses the matching cart (`contact.ts`), with no arbitrary customer fallback; `/r/resume-payment/[token]` no longer calls `markPaymentRecovered()` on GET. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), targeted tests `7 suites / 59 tests`, full Jest `267 suites / 2745 tests`, `git diff --check`, and `npx next build` (`43/43` static pages, only the standing `[environment] PRODUCTION_DB_HOSTS is not set` warning). Vercel build reported `52` migrations with none pending; aliased to `https://cart-gain.com`. Live `/api/health`: `status=ok`, `release=b4863b7`, DB `93ms`, Redis `22ms`, `env.missing=[]`, AI/email/WhatsApp/Shopify checks ok. `/`, full `/bargain/embed?...`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all `200`; stale duplicate job route `404`, `/api/analytics/bargain` `401`; live HTML confirms `Illustrative Negotiation`, `Pricing rules: configured by your store`, `store-configured discount code`, and `not a CartGain measurement` with no legacy fake-claim strings; browser acceptance passed with zero errors and zero overflow; Vercel logs filtered `matches=0`. No git commit/push, no Shopify extension release, and no migration were needed. `CUSTOMER_RAZORPAY_PAYMENT_LINK` remains false, USD Shopify Billing still needs pricing env vars, authenticated trend-job smoke remains blocked by the redacted `JOB_SECRET`, both AI providers can still 429, and the Shopify Level 2 permission remains external.

- `perf(shopify): reduce Admin LCP/CLS and protected-data GraphQL errors` (**uncommitted**, **deployed release `b4863b7`**, final deployment `https://cart-gain-hjit36m2c-yashwantkaushik43-7988s-projects.vercel.app`). Acted on the Shopify app performance report: GraphQL error rate `8.0%` overall with a `10.3%` / `697` error spike on 2026-11-23, no REST requests, webhook failures `0%`, function errors none, Admin LCP `3150ms` and CLS `0.15` on a ~11-load sample. `src/lib/shopify.ts` now caches denied/failed protected checkout-URL retrieval for 6h (`URL_RETRIEVAL_FAILED_TTL_MS`, `recoveryUrlCapabilityIsFresh(...)`), skips Query B while fresh, and persists `checkedAt` from `deniedReason`; `/api/jobs/process-carts` projects `abandonedCheckoutUrlAccess` and `abandonedCheckoutUrlCheckedAt` so the cron never re-probes a known denial. `AppIntroWrapper` gained `skipIntro`, `src/app/layout.tsx` passes `skipIntro={embedRequest}`, and embedded Shopify Admin loads the dashboard and its data immediately instead of waiting on `BrandIntro` (`minDuration=3200` matched the reported LCP). Recharts is deferred behind a dynamic client boundary with fixed-height fallbacks, and client plan imports now come from `src/lib/plan-constants.ts` instead of the server-only payment module. `src/lib/observability/version.ts` now prefers explicit `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` over Vercel's stale generated `VERCEL_GIT_COMMIT_SHA`; the project env was set to full `b4863b78abedabadab0781019db831e2dffc9cc3` so health release matches HEAD. Stale duplicated nested source/test/migration directories in the deploy worktree were removed (`process-carts/__tests__/__tests__`, `refresh-bargain-trends/refresh-bargain-trends`, `bargain/trend/trend`, nested trend migration), eliminating six phantom tests and the duplicate `/api/jobs/refresh-bargain-trends/refresh-bargain-trends` route. Verified: `npm run typecheck --silent`, `npm run lint -- --no-cache` (`✔ No ESLint warnings or errors`), `npm test -- --runInBand --silent` **265 suites / 2736 tests**, `npx next build` (**43/43** static pages), Vercel build with **52** migrations and none pending, and live `/api/health` `status=ok`, `release=b4863b7`, DB `201ms`, Redis `23ms`, `env.missing=[]`, `BARGAIN_TREND_INTELLIGENCE=true`; `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200, stale duplicate route 404, browser acceptance with zero console/network errors and zero overflow, and fresh Vercel logs with zero GraphQL/denied/error matches. `[environment] PRODUCTION_DB_HOSTS is not set; the app cannot verify it is pointed at the production database` still warns in local builds. Live Shopify GraphQL error rate/LCP/CLS after the rollout still needs a fresh report window; no git commit/push and no Shopify extension release were made.

- `fix(bargain): surface storefront negotiation polish` (committed `d0e4555a` on local branch `feat/trend-intelligence`, **deployed release `d0e4555`**). Follow-up to `4c3255d` after the storefront still looked unchanged: made the premium UI visible in the default Chat view instead of hiding it behind the Deal tab. `ShopkeeperStage` now has a visible `bestPrice` badge (`Best: …`) driven by the current counter and a wider/taller side-rail avatar with a stronger indigo stage; the small-screen container breakpoint moved from 520px to 420px so the 460px drawer keeps the full stage. `BargainOfferSummary` now renders in Chat once a counter exists, and `StorefrontBargainWidget` gained a compact labelled listed/you-offered/counter summary. Both widgets now show a labelled `Sparkles` suggestion row above the quick-offer chips; chips still only prefill and the shopper sends explicitly. No pricing, floor, accept-authority, API, DB, Shopify, or migration changes. Diagnosed the earlier live HTML: the exact embed URL contained the new widget chunks, but `Deal at a glance` was absent because it was Deal-tab/counter-gated; the fake test product id left the embed in `Connecting...` and hid chips while loading. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, targeted suites **6 suites / 48 tests**, full Jest **260 suites / 2656 tests**, `npx next build`, `git diff --check`, Vercel build with 52 migrations and none pending, live `/api/health` `status=ok` release `d0e4555` with `env.missing=[]`, DB/Redis ok, live embed HTML contains `cg-stage-best`, `width: 232px`, `transform: scale(.88)`, labelled suggestions, and live browser acceptance with zero console/network errors and zero overflow. `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` was overwritten with `d0e4555a4c65ceeb84b3479812afe2518c961b8b`. No Shopify extension release was needed. The branch was not pushed, and concurrent uncommitted customer-payment work in the main worktree was not included.

- `fix(bargain): refine storefront chat density and reactions` (committed `5f410c22a` on local branch `feat/trend-intelligence`, **pushed and deployed release `5f410c2`**). Follow-up to `d0e4555` from the user's live UI review: reduced header/tab/chat/composer typography and spacing, increased chat space, widened the direct drawer to `clamp(440px, 44vw, 560px)` / `min(860px, calc(100dvh - 32px))`, widened the Shopify theme drawer to `min(560px, 94vw)`, and compacted chat bubbles and `BargainOfferSummary`. Removed numeric/price quick-offer chips from both `BargainWidget` and `StorefrontBargainWidget`; only conversational prompt chips remain and still prefill without sending. `reactionForAnimation` now chooses bounded sprite cells from the event that actually happened (`customer_message`, `ai_reply`, decision/counter/recommendations/checkout), `reactionForAiReply` distinguishes decline/flattery/warm/counter/extras/hesitation replies in the reply text, and friendly generic chat maps to `flattery`; `resolveShopkeeperAnimation` passes personality through. No pricing, floor, accept-authority, API, DB, migration, or Shopify integration behavior changed. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, targeted suites **5 suites / 56 tests**, full Jest **260 suites / 2659 tests** (serial rerun after two parallel-only job-suite timeouts), `npx next build`, `git diff --check` (LF→CRLF warnings only), Vercel build with 52 migrations and none pending, live `/api/health` `status=ok` release `5f410c2`, DB 230ms, Redis 18ms, `env.missing=[]`, all four feature flags false, `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200, live embed HTML contains `cg-stage-best`, `width: 232px`, `transform: scale(.88)`, `cg-suggestions`, and `clamp(440px, 44vw, 560px)`, and live browser acceptance passed with zero console/network errors and zero overflow. `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` was overwritten with `5f410c22a4d4faefb5faad4db2ddaaef4a818871`. Shopify theme extension released as `cartgain-53`; generated `dist`/`shopify.d.ts` churn was restored. No migration was needed. Concurrent uncommitted customer-payment work in the main worktree was not included.

- `feat(bargain): polish storefront negotiation UI` (committed `4c3255de` on local branch `feat/trend-intelligence`, **deployed release `4c3255d`**). Closed the remaining premium widget/chat presentation gaps from the full upgrade brief without touching server-side pricing, floors, accept authority, APIs, DB records, or integrations. `BargainOfferSummary` now presents a structured “Deal at a glance” with listed price, shopper offer, counter/final price, savings amount/percent, round, product title and final code; it shows a hint instead of a fake `₹0` when no counter exists and never reveals floors. Both `BargainWidget` and `StorefrontBargainWidget` now place floor-safe numeric quick offers and conversational prompt chips above the composer; chips prefill only and the shopper still sends explicitly. `QuickChip` gained compact/aria-aware sizing, and `/s/bargain` now consistently passes published personality/language/limit and character-style/motion config into both widget branches. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, targeted suites **5 suites / 41 tests**, full Jest **260 suites / 2656 tests**, `npx next build`, `git diff --check` (LF→CRLF warnings only), Vercel build with 52 migrations and none pending, live `/api/health` `status=ok` release `4c3255d`, DB 11ms/270ms, Redis 2ms/20ms, `env.missing=[]`, all four feature flags false, AI/email/WhatsApp/Shopify checks ok, `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200, unauthenticated analytics/refresh job 401, and live browser acceptance with zero console/network errors and zero overflow. Local browser acceptance was blocked by the isolated worktree's placeholder Prisma URL (`P6001`), so the live run was authoritative. `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` was set to the full commit SHA for CLI release reporting. No migration or Shopify extension release was needed. The branch was not pushed, and concurrent uncommitted customer-payment work in the main worktree was not included.

- `feat(bargain): make bundle proposals acceptable` (committed `4f809dbb` on local branch `feat/trend-intelligence`, **deployed release `4f809db`**). Closed the remaining bundle and audit gaps without changing server-side pricing authority. `/api/bargain/offer` now persists a signed, session-bound `BargainBundleQuote` (`bbundle:` token, `LINK_SECRET` HMAC, 24h TTL capped by session expiry) for a valid multi-item proposal and returns a public `bundleOffer` token; `duplicateTurnPayload` replays the same token safely. `BargainWidget` keeps that token only until the shopper sends again and sends it with the existing `/api/bargain/accept` request. `acceptBundleQuoteForSession` re-fetches live Shopify prices and floors, rebuilds/validates the bundle, rejects any price drift or unavailable/non-bargainable item, reuses the normal campaign/coupon/attempt/gate checks, atomically claims the session, mints one real bundle discount code scoped to the quoted products, commits the quote/session/message in one transaction, records `cartgain_bundle_accepted` with item count/offer total/discount percent only, and returns the same final-code shape plus a `/discount/<code>` checkout URL. Floors are never returned to the client; no new checkout path or pricing engine was added. Added bounded trend-use evidence (`trendUsed`, `trendRegion`) to the intelligence turn event and Storefront Performance dashboard with explicit prompt-use-not-demand guardrails. Removed the dead `complementRecommendationsEnabled` claim from the AI Salesperson page so its copy matches the implemented verified-alternatives gate, and removed the contradictory `height: 100% !important` rule that fought the fixed drawer root. Migration `20261125090000_add_bargain_bundle_quotes` is additive and was applied by Vercel (52 migrations total). Verified: `npx prisma validate`, `npm run typecheck`, `npm run lint -- --no-cache`, targeted suites **5 suites / 18 tests**, full Jest **259 suites / 2652 tests**, `npx next build`, `git diff --check`, Vercel build/migration deploy, live `/api/health` `status=ok` release `4f809db`, DB 232ms, Redis 19ms, `env.missing=[]`, all four feature flags false, `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200, unauthenticated refresh job and analytics route 401, and live browser acceptance with zero console/network errors and zero overflow. No Shopify extension release was needed. The branch was not pushed, and concurrent uncommitted customer-payment work in the main worktree was not included. `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` was overwritten in the Vercel project with `4f809dbb3373e9b645814b08e5d27b6dfb79b9ea` so CLI deploys report the matching release.

- `feat(bargain): add cached trend-aware sales intelligence` (committed `2ec46cb9` on local branch `feat/trend-intelligence`, **deployed release `2ec46cb`**). Added a separate `src/lib/bargain/trend/**` service that refreshes a bounded, store-scoped Redis snapshot once daily from Wikimedia's official public page-view API and only reads that cache in the request path — no per-message social browsing, no extra LLM calls, and no fabricated trends. Merchants get Bargain Settings controls for enable/disable, region preference, up to 8 curated topics, excluded topics, and a tasteful-reference toggle; sensitive topics are always blocked. `/api/bargain/offer` and `/api/bargain/demo` inject the bounded, source-tagged `ctx.trendPrompt` beside the existing salesperson intelligence prompt, with explicit "not local demand / no viral or scarcity claims / no price evidence" guardrails. Pricing, floors, accept authority, learning, Shopify isolation, and discount rules are unchanged. Added seed-based `parentOrigin` to every Shopify bargain entry point, an iframe `cg_drawer_opened` ack from the theme controller, and dwell-nudge retirement on that ack; `bargain.js` remains under Shopify's 10 KB limit (9,270 bytes). Migration `20261124120000_add_bargain_trend_intelligence` is additive and was applied by Vercel (51 migrations total). Verified: `prisma validate`, `npm run typecheck`, `npm run lint -- --no-cache`, targeted trend/theme suites **5 suites / 26 tests**, full Jest **256 suites / 2645 tests**, `npx next build`, `git diff --check`, Vercel build and migration deploy, live `/api/health` `status=ok` release `2ec46cb`, DB 219ms, Redis 19ms, `env.missing=[]`, all trend flags false by default, live embed/experience 200, unauthenticated refresh job 401, and browser acceptance with zero console/network errors and zero overflow. Shopify theme extension released as `cartgain-51`; generated `dist`/`shopify.d.ts` churn was restored. The branch was not pushed, and concurrent uncommitted customer-payment work in the main worktree was not included. Because CLI deploys do not expose the Git SHA at runtime, `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` was set in the Vercel project to `2ec46cb9`; `currentRelease()` returns the first 7 characters, so health reports `2ec46cb` (`git rev-parse --short=7 HEAD`).

- `feat(bargain): add coordinated sales intelligence` (committed `f1553001`, contracts in `68cf33d6`, truthful bulk totals in `f5da607c`, false-acceptance fix in `6cc00fd5`, **deployed from a clean detached worktree; live health reports `release-unknown` because CLI deploys from a detached tree do not expose the SHA**). Added a deterministic salesperson-intelligence layer under `src/lib/bargain/intelligence/` that derives customer understanding, SPIN gaps, objection/state, personality-aware strategy, four bounded agent summaries, commercial validation, and a no-PII/no-floor public view from the existing request context. `/api/bargain/offer` builds it before and after AI/recommendations, injects only a prompt block into the existing engine, persists bounded metadata on turns, emits `cartgain_bargain_intelligence_turn`, and returns `negotiationIntelligence`; `/api/analytics/bargain` and the Storefront Performance dashboard expose readiness, objections, state, validation, agents, zero extra LLM calls, and latency. No new pricing path, floor exposure, or Shopify isolation change. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, targeted bargain suites **5 suites / 209 tests**, full Jest **247 suites / 2595 tests**, `npx next build`, Vercel build with 50 migrations and none pending, live `/api/health` `status=ok` with DB 71ms, Redis 19ms, `env.missing=[]`, AI/email/WhatsApp/Shopify checks ok, and live browser acceptance with zero console/network errors and zero overflow on `/`, `/bargain/embed`, `/privacy`, `/dpa`, `/terms`. The accidental temporary Vercel project `salesperson-deploy` was removed after a failed first deploy; concurrent uncommitted customer-payment work was not included. No migration and no Shopify extension release were needed.

- `fix(bargain): harden casual number handling` (committed `58cb03e3`, **deployed release `58cb03e`**). Generalized non-offer number parsing so game/model/version/year/saving-goal references (`gta 6`, `iphone 16`, `windows 11`, `2024 model`, `flat 12, street 5`, `2026 is going to be wild`) no longer become fabricated bids, while real bids nested in the same message are still parsed. Added a claim-free `trend_talk` live-turn/rapid-reply mode with localized responses and casual prompt guidance, softened only the strict negotiator's absurd-offer wording (removed "I'll be blunt"/"not a serious offer", kept the realistic-number boundary), and enlarged the responsive side shopkeeper to 140px with a reduced scale. No floor, price, accept, or Shopify isolation logic changed. Verified: `npm run lint -- --no-cache`, `npm run typecheck`, targeted suites **6 suites / 210 tests**, full Jest **244 suites / 2378 tests**, `npx next build`, `git diff --check` (LF→CRLF warnings only), Vercel build with 50 migrations and none pending, live `/api/health` `status=ok` release `58cb03e`, DB 223ms, Redis 17ms, `env.missing=[]`, AI/email/WhatsApp/Shopify checks ok, `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200, and live browser acceptance with zero console/network errors and zero overflow. Local `npm run build` was blocked by a Prisma engine file lock from other agents' Node processes, so no processes were killed and `npx next build` plus Vercel's build were used instead. The harness default shop was stale (`test5cg` no longer exists in production, so the embed correctly returned `cg_empty`); it was updated to active `test6cg.myshopify.com`. This was a web-only deploy; no Shopify extension release, no migration, and no analytics/demo store changes were needed.

- `feat(seo): add unique public page metadata` (committed `e4de73c8`, **deployed release `e4de73c`**). Added a centralized `src/lib/seo.ts` with the canonical origin, the existing 1200×630 social image, verified public page definitions, and metadata factories for indexable and no-index routes. Every existing indexable public page now has a unique 50–60 character title, a unique 140–160 character description, an absolute canonical URL, matching Open Graph and Twitter titles/descriptions, `summary_large_image` Twitter cards, and explicit `index, follow`. Covered `/`, `/pricing`, `/bargain`, `/contact`, `/privacy`, `/terms`, `/dpa`, `/security-policy`, `/cookies`, and `/docs/api`; no fake pages were created because `/features`, `/about`, `/blog`, integration, and article routes do not exist. Sitemap and robots now share the canonical-origin source, and auth/onboarding/demo/embed/claim/cart routes gained explicit no-index metadata plus X-Robots-Tag headers (including the previously missing `/reset-password`, `/bargain/embed`, claim, and cart routes). Verified: `npm run lint -- --no-cache`, `npm run typecheck`, targeted SEO tests `6/6`, full Jest **242 suites / 2366 tests**, `npm run build`, `git diff --check`, local production HTML for all 10 public pages (10/10 unique titles and descriptions, matching OG/Twitter, correct canonicals, `index, follow`), 16 private routes with `noindex, nofollow`, sitemap 10/10 unique live public URLs, live `/api/health` `status=ok` release `e4de73c`, and live browser acceptance with zero console/network errors and zero overflow. Recommended follow-up remains adding a branded local 1200×630 OG image and building real blog/integration pages only when their content exists. The untracked `public/assets/shopkeeper/` remains intentionally uncommitted.

- `feat(production): harden bargain handoff and browser acceptance` (committed `9cc6ab12`, **deployed release `9cc6ab1`**). Added a zero-dependency Chrome CDP browser acceptance harness (`scripts/browser-acceptance.mjs`, `npm run test:browser`) that verifies `/`, the real drawer embed, and all legal pages for console errors, exceptions, network failures, and horizontal overflow; local production build and live `https://cart-gain.com` both passed with zero errors and zero overflow. Hardened the living shopkeeper with an inline avatar fallback when WebGL/GLTF initialization fails, both in the storefront stage and `/demo`, with a regression test that mocks the lazy 3D renderer. Bargain rejoin now restores a bounded 200-message transcript and the full authoritative terminal state (status, attempts, final quote/code/URL, floor state); checkout open now awaits its server write before locking the UI; checkout-open and checkout-accept use distinct rate-limit keys, and checkout-open can backfill a missing fingerprint. Verified Shopify purchase memory now includes fingerprint and applied-code identity and remembers confirmed orders before the cart-null early return. Added a public server-authoritative `/api/bargain/home-demo` route so the hero demo uses the same intent, live-turn, negotiation, and conversation-state logic without client-controlled floors. Finished SEO canonical/layout coverage and refreshed robots/sitemap; rebuilt `cartgain-woocommerce.zip` for plugin `1.0.9` and verified its normalized contents against source. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, Jest **242 suites / 2363 tests**, targeted hardening suites **6 suites / 73 tests**, full `npm run build`, `git diff --check`, browser acceptance locally and in production, and live `/api/health` `status=ok`, release `9cc6ab1`, DB 14ms, Redis 1ms, env missing `[]`, AI/email/WhatsApp/Shopify ok; `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200. `php -l` is still unavailable locally, and live Shopify/WooCommerce storefront journeys still need merchant credentials and a real checkout/refund pass. The untracked `public/assets/shopkeeper/` remains intentionally uncommitted.

- `feat(woocommerce): complete platform parity and adaptive replies` (committed `eeab0d45`, **deployed release `eeab0d4`**). Closed the remaining WooCommerce and personalization gaps without changing server-side pricing authority. WooCommerce retention discounts now mint/reuse a real coupon through `createOrReuseWooCommerceCoupon`, persist the final quote/purchase URL, and return the same final-code shape as Shopify; plugin `1.0.7` sends subtotal/discount totals, coupon lines, customer-name fallbacks and item images, and `cartgain-woocommerce.zip` was rebuilt and byte-verified against source (normalized line endings). Added prefixed Woo order attribution (`woo:<orderId>`) for bargain goals/sessions/quotes and recovery revenue share plus refund/cancel netting, platform-aware recovery checkout links, and `PlatformConnection`-backed Woo status in the Integrations page. Both bargain routes and `/demo` now load merchant brand voice, cap live-turn emoji/humor through `voiceAdjustedLiveTurn`, and use bounded contemporary-play rules; added deterministic random/joke/flattery/hesitation rapid replies, mapped random keyboard mash to the chaotic learning bucket, and reduced primary/fallback AI timeouts to 8s/15s. Refreshed homepage/legal/pricing/security copy for WooCommerce, Shopify Billing and Razorpay, and updated Woo deployment/limitations/testing docs. Verified: `npm run typecheck`, `npm run lint -- --no-cache`, Jest **239 suites / 2349 tests**, full `npm run build` (Vercel build also green), and `git diff --check`; live `/api/health` `status=ok`, release `eeab0d4`, DB/Redis/env/AI/email/WhatsApp/Shopify ok, `missing=[]`, `optionalMissing=true`; `/`, `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` all 200. `php -l` was unavailable locally and no live WooCommerce store/test purchase was available, so WordPress activation and live paid/refund attribution still need staging acceptance. The untracked `public/assets/shopkeeper/` was intentionally not committed.

- `feat(bargain): finish the storefront audit and harden ownership, abuse, claims, localization, and Shopify framing` (committed `0db361a1`, not deployed). Closed the remaining code-side audit gaps on top of the conversation-prompt work without changing server-side pricing authority. Non-English UI keys are now partial with English fallback, and the remaining invitation, recommendation, widget, and demo chrome is localized; the demo no longer posts a raw `finalPrice` to `checkout-accept`. `/api/bargain/start` treats email/phone only as weak lock-detection signals: rejoin, session disclosure, and `lastBought` require a fingerprint, Shopify cart token, or signed session token. Added a per-IP rate limit to `/api/bargain/recommend/event` with `429` + `Retry-After` before any DB or analytics write. Abuse state is now Redis-backed with a 5-minute TTL and in-memory fallback, and generated replies are checked against verified claims after the model returns. Money display is centralized through `formatMoney()` in the server bargain routes. Shopify theme listeners (`bargain.js`, `dwell.js`, `behavioral-tracker.js`) now require a mounted iframe with a derived, expected origin; `product_update` validates price/id/image; CSS uses `env(safe-area-inset-*)` with `dvw`/`dvh` fallbacks; `bargain.js` is 9,111 bytes, still under Shopify's 10 KB limit. Added ownership, rate-limit, claim, abuse, localization, and theme tests plus a jsdom handshake harness. Verified: `tsc --noEmit`, `npm run lint`, Jest **202 suites / 2058 tests**, full `npm run build`, and `git diff --check`; no real browser or store journey was available. The pure `src/lib/bargain/character3d/*` pipeline modules remain unintegrated, so a real 3D renderer/animation loop is still open.

- `feat(bargain): conversation prompts, truthful states, and Shopify handoff hardening` (committed `0db361a1` with the audit follow-up, not deployed). Audited the full storefront bargain path against the master UI/UX brief and closed the highest-value gaps without changing server-side pricing authority. The chat now shows localized conversational prompt chips (product question, what is included, best offer, alternatives) alongside the existing floor-safe numeric chips; all chip clicks prefill the composer and the shopper still sends explicitly. `analyzeIntent` now derives `offersPriceSignal` from the complaint-aware `extractPrice`, so “714 is too much” is a price objection rather than a fabricated bid, while a real bid inside a complaint still counts. Added an explicit `PURCHASE_READY` conversation state so “I’ll take it” before an agreed quote no longer falsely produces `DEAL_ACCEPTED`/celebration. Terminal retention now sets `floorReached` from the issued final code, not only from a tactic string. Checkout unlock now requires the verified Shopify order to match the bargained product/variant or applied discount code (webhook passes `discount_codes`), so an unrelated later order cannot reopen chat. The dialog traps Tab focus. The Shopify theme dwell CTA now opens the real drawer even on inline-only app blocks (no legacy opener), and the controller restores both document scroll-overflow styles exactly on close; `bargain.js` remains under Shopify’s 10 KB limit (8,643 bytes). Verified: `tsc --noEmit`, `npm run lint`, Jest **197 suites / 2015 tests**, and full `npm run build` green. Not committed/deployed; no browser or real-store shopping journey was available, so visual/manual acceptance and a live Shopify checkout remain required.

- `feat(bargain): wire the living shopkeeper into conversations` (committed
  `afe3516a`, tests in `58bc529a`, greeting/checkout fix in `17a68756`, not
  deployed). Both storefront widgets and the Experience Studio
  now drive one resolved `ShopkeeperAnimation` from real conversation events:
  body state, facial expression, gesture, position, character style and
  essential-motion-only mode. `ShopkeeperStage` renders the resolved state and
  exposes `data-avatar-*` hooks; `resolveShopkeeperAnimation` is the single
  source of truth with `priorityReaction` overrides for unambiguous states.
  Merchants get a reaction gallery, a minimal/signature style selector, an
  essential-motion toggle, and per-personality strategy labels. The AI prompt
  gains a strategy block that changes negotiation style only, never pricing
  rules. Added living-shopkeeper resolver and widget tests. Verified: tsc, lint,
  Jest **197 suites / 2006 tests**, and full build green.

  Follow-up (committed `4fb714e0`, **deployed release `4fb714e`**): the `/demo`
  page and the dashboard Live Demo now drive the same body/gesture/position
  vocabulary, the storefront invitation avatar gets the matching gesture, and
  the greeting timer is now interruptible (a real conversation event always
  wins, so the shopkeeper never greets over a reply it already sent). Duplicate
  entrance effect removed. Verified: tsc, lint, Jest **197 suites / 2006
  tests**, full build green. Live `/api/health` `status=ok`, release `4fb714e`,
  DB/Redis/env/AI/email/WhatsApp/Shopify ok, `missing=[]`; migration
  `20261119110000_add_living_shopkeeper_character` applied to production
  (`BargainConfig.characterStyle` default `signature`,
  `essentialMotionOnly` default `false`); `/`, `/bargain/embed`,
  `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` 200 and the
  unauthenticated merchant route 401.

- `feat(bargain): checkout close/lock, remembered purchases, and final real code`
  (committed `b1510a8f`, not deployed). Opening checkout now closes the Bargain
  panel (`closePanel()` / `cg_close` in embed mode) and records the moment
  server-side via new
  `POST /api/bargain/checkout-open` (rate-limited, session-bound, one-time
  `checkoutOpenedAt`). `/api/bargain/start` then returns 409 `locked:true` until a
  verified Shopify `orders/create` webhook for the same buyer arrives; the widget
  shows a locked state, the last purchase, and Continue checkout instead of any
  restart/chat/terminal card. New `BargainPurchaseMemory` (migration
  `20261118190000_add_checkout_lock_and_purchase_memory`, **not applied to
  production**) stores real line-item history from `orders/create`;
  `rememberConfirmedOrder()` writes it and unlocks matching sessions by
  `checkoutPurchaseAt`/`checkoutPurchaseOrderId`. Purchase lookups require an
  email/cart/phone/fingerprint identity, so anonymous shoppers never see
  store-wide purchase data. The final attempt (attempts exhausted, walkout, and
  normal reject) now issues one real retention discount **before** persistence
  with a deterministic floor-safe final quote, appends calm localized
  `final_code_offer` copy, and returns `discountCode`/`purchaseUrl`/`claimUrl`
  once; prompt/rule copy no longer threatens that a price will reset. Added new
  i18n keys in every supported language, a pure `checkout-lock.ts`, and tests
  for lock helpers, checkout-open ownership, start lock/no-leak, purchase memory,
  final-code offer, and widget checkout/locked UI. Verified: Prisma format/
  validate/generate, `tsc --noEmit`, Jest **194 suites / 1963 tests**, lint, and
  full build green. Committed `b1510a8f` but not deployed, so live
  `/api/health.release` remains `b586f7e`; the migration and a real Shopify
  checkout/purchase still need production verification. Open question: the unlock
  currently accepts any verified order after `checkoutOpenedAt`, including the
  bargain order itself; confirm whether only a *different* order should reopen.

- `feat(bargain): polish storefront UI and add read-only Shopify verification`
  (committed `4298e395`, deployed release `4298e39`). Localized remaining
  storefront chrome in both widgets and `/demo` (`todaysGoal`, `thisStoreRuns`,
  `jumpToLatest`, `dealAgreed*`, `viewPlans`, close/copy/dismiss), kept the plan
  limit upgrade link, expanded touch targets to 40–44px, moved the jump control
  into normal flow, made stage/avatar animations finite and reduced base halo
  motion, compacted `ShopkeeperStage` on small screens, and centralized timing
  in `conversation-utils.ts` (`TICK_MS`, `THINKING_DELAY_MS`,
  `REQUEST_TIMEOUT_MS`, `minThinkingMs`, `wait`). `BargainRecommendationPanel`
  gained a labelled `role="group"`, 40px actions and viewport-capped scroll. New
  `src/lib/shopify/verification.ts` + authenticated `GET/POST
  /api/shopify/verify` report granted/missing scopes and active/all
  subscriptions, with optional read-only discount-code lookup; no Shopify
  mutation is performed. Verified: Jest **192 suites / 1952 tests**, tsc, lint,
  full build green; live `/api/health` `status=ok`, release `4298e39`, DB/Redis/
  env/AI/email/WhatsApp/Shopify ok, `missing=[]`; `/`, `/bargain/embed`,
  `/api/bargain/experience`, `/privacy`, `/dpa`, `/terms` 200, `/demo` 307 to
  login, `/api/shopify/verify` 401 unauthenticated. Still blocked: no real
  browser/visual acceptance pass, and a suitable test store plus merchant
  approval are needed for a fresh four-scope install, discount redemption, and
  billing subscribe/cancel.

- `feat(bargain): rebuild 3.0 storefront experience and reliability`
  (committed `eb8ea217`, deployed release `eb8ea21`). Completed the 3.0
  conversation-first rebuild with verified/deduped/capped recommendation cards,
  persistent suppression and `viewed` events, negotiation-status SSOT with
  transition rollback/legacy recovery, Redis alert dedupe, request metrics in
  `/api/health`, `retryAfterSeconds`, and 60s `maxDuration`. Hardened
  `/api/bargain/offer` with `turnId` idempotency (duplicate turns return
  `duplicateTurn: true` without persistence/billing/consumption), persisted
  `turnId` in message metadata, and added demo latency instrumentation. The
  widget keeps the deal tab from replacing chat and reuses the same `turnId`
  for retries. Verified: Jest **189 suites / 1930 tests**, tsc, lint, build
  green; live health ok with all checks healthy.

- `feat(recovery): survive Shopify Level 2 denial of abandoned checkout URLs`.
  Shopify turns `AbandonedCheckout.abandonedCheckoutUrl` into a
  Level 2 protected-customer-data field on **2026-11-23**. The abandoned-checkout
  sweep no longer selects it in the core GraphQL query: `fetchAbandonedCheckoutsDetailed`
  runs Query A (items, totals, contact, timestamps) and an optional Query B (id + URL
  only). A denial marks `Store.abandonedCheckoutUrlAccess` (`UNKNOWN`/`AVAILABLE`/
  `ACCESS_DENIED`/`RETRIEVAL_FAILED`, 6h denial TTL) and never erases core checkout
  data; transitions alert and emit `cartgain_checkout_url_access` plus a
  `cart_recovery_url` access-log entry with status counts only. `Cart` gained
  `recoveryUrlStatus` (`AVAILABLE`/`MISSING`/`ACCESS_DENIED`/`RETRIEVAL_FAILED`/
  `EXPIRED_OR_INVALID`/`NOT_REQUIRED`), `recoveryUrlEncrypted` (AES-256-GCM via the
  existing `encrypt()`; URL skipped if the key is unavailable), and
  `recoveryUrlCheckedAt`; webhook cart/checkout capture marks carts `AVAILABLE` and
  encrypts a URL only when Shopify sends one. New pure
  `src/lib/recovery/checkout-url.ts` validates HTTPS checkout URLs, extracts only
  the non-secret token, and decides resume eligibility. `buildStoreCheckoutLink`
  and `/r/[id]` now treat denied/missing/invalid URLs as non-resumable: tracked
  checkout links stay in the recovery flow (`/cart/<id>`) and the cart page shows
  “Continue Shopping” to the merchant storefront instead of fabricating
  `/cart/<checkoutId>`. Migration `20261116120000_add_checkout_recovery_access` is
  additive (nullable columns + store capability default; **not applied to
  production**). Docs: `SHOPIFY_PROTECTED_DATA_READINESS.md` §2.1 and
  `docs/security/shopify-review.md` state the Level 2 request, encrypted-at-rest,
  logging, retention and fallback behavior. Verified: `prisma validate`,
  `prisma generate`, `tsc --noEmit`, `npm run lint`, full Jest **172 suites /
  1834 tests**, targeted recovery/webhook/shopify suites **28 / 237**, and
  `npm run build` green. Deployment and a fresh four-scope install/billing check
  remain; the app is still in App Store review, so Partner Support must confirm
  Level 2 before Nov 23.

- `feat(bargain): merchant FAQ, conversation-state reactions, and a real holdout
  experiment` (**uncommitted**). Closed three gaps found by auditing the specs
  line by line. (1) Merchant FAQ: `BargainConfig.merchantFaq` (migration
  `20261113190000_add_merchant_faq`, **not yet applied to production**),
  `sanitizeMerchantFaq` in `product-context.ts` (≤20 entries, 160/500 chars,
  dedupe, disallowed-claim scrub), a `[MERCHANT_PROVIDED]` prompt block fed by
  `product-fetcher.ts`, validation in `validation/bargain.ts`, and an “Answer
  bank (FAQ)” editor on Settings → Bargain. (2) Master Phase 9 conversation
  state: `priorityReaction()` overrides the avatar for COMPLETED/REJECTED/
  CANCELLED/EXPIRED/hesitation/human-support turns in both widgets, and the demo
  route now returns the same `conversationState` as `/offer`. (3) Master Phase
  14: `experimentArm` cohorts are now measured in `/api/analytics/bargain`
  (sessions, accepted, verified purchases only, net/gross/refunded revenue, avg
  discount, per-arm evidence) and rendered as a Holdout experiment table; the
  `BARGAIN_DUAL_AGENT` flag is finally real — when on, `control` skips the
  learning layer while `treatment` keeps it (flag off = no behavior change).
  Also fixed the Module 8 emergency controls: `emergencyPaused` now blocks
  `/api/bargain/start` (503), not just later turns, and the previously dead
  `aiPaused` toggle now forces the deterministic rule engine (`aiSource:
  'reflex'`) with no provider call. Verified: `prisma generate`, tsc, lint and
  the full Jest suite green (**171 suites / 1821 tests**).

- `feat(bargain): Phase 5 accepted-deal follow-up reminders` (committed
  `644eb88f`, deployed release `644eb88`). Shoppers who accept a bargain but
  never pay now get honest reminders while their locked price is still valid.
  `BargainConfig` gained `dealFollowupEnabled` (default **off**),
  `dealFollowupDelaysMinutes` (Json, default `[15,180,1200]`) and
  `dealFollowupMax` (default 3); new `BargainDealFollowup` ledger with
  `@@unique(sessionId, stage, channel)` makes every stage/channel send
  idempotent (migration `20261113180000_add_deal_followup`, applied on deploy).
  Pure `src/lib/bargain/deal-followup.ts` owns `normalizeDelays`, `dueStage`
  and the email/WhatsApp copy (no invented scarcity; expiry mentioned only when
  known; HTML escapes and rejects unsafe URLs). `processBargainDealFollowups`
  re-reads the session before every send and skips anything purchased, expired,
  or no longer `accepted`, prefers email, and uses WhatsApp free-form only
  inside Meta's 24h window with explicit consent (`canSendToIdentity`); a
  completed purchase or opt-out stops all reminders. Authed route
  `/api/jobs/bargain-deal-followups`, and the existing cart sweep calls the job
  best-effort (a failure never breaks the sweep). Dashboard "Accepted-deal
  follow-up" card + validation fields. Verified: Jest **170 suites / 1787
  tests**, tsc, lint and production build green; live `/api/health` release
  `644eb88`, status ok, env missing `[]`; unauthenticated job route 401; the
  migration and both new tables/columns confirmed in production. Note: this
  completes Phase 5 of the 16-phase master upgrade (Modules 3–8 shipped in
  `5931005e`).

- `feat(bargain): seed the default learning config for every store`. Stores no
  longer need a manual Settings save to get a `BargainLearningConfig` row (the
  gap left `/demo` learning off for new stores and for two production stores
  without a row). New `ensureLearningConfig()` in
  `src/lib/bargain/learning/service.ts` reads the row and, when missing,
  creates it with bare `{ storeId }` so the schema defaults apply — production
  learning stays OFF, demo learning ON, identical to the originally seeded
  stores — absorbs a P2002 seed race by re-reading, and is a graceful no-op
  when the model is unavailable. Wired into two places only: the Shopify OAuth
  callback seeds the row right after a store connects (best-effort, can never
  block an install), and `previewDemoLearning` ensures it on the first
  meaningful demo turn so existing stores self-heal. The production read paths
  (`resolveSessionLearning`, `/api/bargain/offer`) stay read-only and never
  seed; the merchant GET keeps `configured` meaning "a persisted row exists".
  Also verified the whole Open/watch list line by line against live
  production (release `4ca03b3` = HEAD at the time): GraphQL-only Admin is
  deployed and working (fresh carts synced 2026-11-10 on `test4cg`), fresh
  shopper carts now capture name+email+phone, `test4cg.myshopify.com` is an
  active connected store, live consents exist (3 WhatsApp / 2 email), 2
  WhatsApp reminders reached `read`, and `fetchShopifyCarts` is fully gone.
  Verified: Jest **163 suites / 1700 tests**, tsc, lint and production build
  green.

- `feat(recovery): capture checkout contact automatically and sync it to the
  abandoned cart`. The checkout UI extension now mirrors Shopify's
  `buyerIdentity` name/email/phone onto the cart we already captured as soon as
  the shopper signs in or types it, so the abandoned-cart job has a contact
  without re-entry or a button click. New public `POST
  /api/recovery/checkout-contact` accepts only the unguessable checkout token
  for a cart that already exists, fills only missing cart fields, upserts the
  recipient registry, and never sets email/WhatsApp consent. The existing
  explicit opt-in banner remains the only consent boundary and now also sends
  `cartToken` so consent links the same cart. Also fixed the extension reading
  the customer signal without `.current` (name was always blank) and extended
  `handleCustomerSync` to backfill name/email/phone individually. Verified: Jest
  **146 suites / 1566 tests**, tsc, lint and production build green; deployed to
  Vercel (`/api/health` ok, DB/Redis/WhatsApp configured) and Shopify version
  `cartgain-45`. Note: Meta's `131049` per-user marketing limit still means an
  unsolicited WhatsApp marketing template may not deliver; email remains the
  guaranteed channel and a customer-initiated WhatsApp chat opens the 24h
  window.

- `refactor(shopify): move the Admin API to GraphQL only and use Shopify Billing`
  (committed `899831c7`, not deployed). Replaced every Admin REST resource call with GraphQL
  (`2026-04`): `shopifyGraphQL()` in `src/lib/shopify.ts` now backs abandoned
  checkouts, products, product price/detail, customer-name lookup, product
  images, the OAuth callback shop read, and `/api/shopify/health`. The only
  non-GraphQL Admin URL left is the OAuth token exchange. Webhook runtime
  registration was deleted (`setupShopifyWebhooks` and friends); functional and
  compliance topics live in `shopify.app.toml` / `shopify.app.custom.toml` and
  are registered by `shopify app deploy`. OAuth scopes are now
  `read_orders,read_customers,read_products,write_discounts` (checkout,
  all-orders, product-listing, and deprecated webhook scopes removed). Billing
  creation moved fully to Shopify Billing subscriptions plus capped app usage
  records; Razorpay remains only as a legacy cancellation path. Updated the App
  Store plan/listing docs, custom-distribution runbook, protected-data
  readiness/review copy, README, env examples, and `FINAL_VERIFICATION.md` for
  the GraphQL-only API, new scopes, Shopify Billing, and removed SMS/Razorpay
  claims. Verified: Jest **145 suites / 1554 tests**, `tsc`, lint, and production
  build green; `grep -R "admin/api" src | grep -v graphql.json` is empty. Not
  deployed, so live 2026-04 schema responses, a fresh four-scope install, webhook
  delivery, and a development-store billing subscribe/cancel are still pending.

- `feat(bargain): make the products tab a working bargain toggle board`
  (committed `2793947a`, deployed release `2793947`). The Products tab now says
  every Shopify product bargains by default and turns each row into a real
  `role="switch"` toggle with Bargaining/Paused badges and live counts. Merchants
  can enable/pause one product, bulk enable/pause the current page, edit or
  clear per-product floors, reset a rule, toggle saved rules that live outside
  the current page, and add a draft/wholesale product by numeric ID or GID.
  Root fixes: the catalog now returns each override's internal id and the
  DELETE route accepts `storeId` + `shopifyProductId` (the old reset button sent
  the Shopify id where the API expected the row id, so it always 404'd);
  refresh/retry keep the current page cursor instead of jumping to another
  page; search clears the cursor and translates bare numeric ids to Shopify
  `id:` queries; and the upsert schema accepts `null` floors so blanking a
  minimum price / max discount actually clears it. Added route tests (catalog
  override ids, id search, clearing floors, both DELETE shapes) and component
  tests (toggle, reset, refresh, search cursor). Verified: Jest **147 suites /
  1567 tests**, tsc, lint and production build green; live `/api/health` is
  `status=ok`, release `2793947`, DB 13ms, Redis 1ms, env missing `[]`, AI/
  email/WhatsApp/Shopify ok, and unauthenticated catalog/DELETE return 401.

- `fix(storefront): hand inline cards off to the full side chat and tidy the
  composer`. The product/cart cards (and now the app embed) render the published
  experience first, but clicking it posts `cg_open_drawer` instead of growing a
  tiny chat inside the card. The theme controller opens the normal side drawer
  with `open=1`, so `/bargain/embed` skips the invitation and starts the real
  chat immediately. The app embed no longer shows the legacy floating “Make an
  offer” pill; it renders the same experience card, starting the published
  accent/avatar/greeting from config. The drawer is wider/taller (460 × 720,
  24px radius) and the composer is one roomy control with the send button
  inside it, a focused 16px input, offer/Enter helper text, and a 500-char
  counter. `bargain.js` remains under Shopify's 10 KB app-block limit (8.4 KB,
  minified). Verified: Jest **145 suites / 1557 tests**, tsc, lint, production
  build, jsdom handshake (`cg_open_drawer` → `view=drawer&open=1`), and local
  `open=1` SSR (composer, no invitation). Committed `f4a2c658`, deployed and
  aliased `https://cart-gain.com`; live `/api/health` reports `release=f4a2c65`,
  `status=ok`, DB 264ms, Redis 24ms, env missing `[]`, AI/email/WhatsApp/Shopify
  ok, and live `view=drawer&open=1` returns 200 with the composer and no
  invitation. Released as Shopify version `cartgain-44`.

- `fix(recovery): recover names by email, normalize WhatsApp numbers, and render
  the experience inline` (commits `fdad1886`, `b9915f25`, `2300cc24`). The
  production audit showed the newest cart had an email but no name, phone, or
  messages, an older WhatsApp attempt had been accepted then failed with Meta
  `131049`, and a storefront opt-in stored a bare 10-digit number as
  `+7496806284`. Recovery now resolves a missing name from the matching Shopify
  customer (`findShopifyCustomerNameByEmail`, cached 10 min) in the abandoned
  cart job, checkout sync, and cart webhook; all three backfill identity
  name/phone onto the cart. `cleanShopifyName` rejects generic placeholders
  (`Valued Customer`, `guest`, …). `normalizeWhatsAppPhone` maps bare 10-digit
  and leading-zero Indian numbers to `+91`, and the storefront capture
  normalizes before POST and requires a name. Product/cart theme blocks now
  replace the “Bargain now” CTA with the published experience inline; the
  controller mounts the iframe, handles `cg_resize`, pushes variant changes,
  and keeps the theme-editor preview. Shopify's 10 KB app-block JS limit forced
  minifying `bargain.js` (9.7 KB) after the readable version was rejected by
  theme check. Verified: Jest **145 suites / 1556 tests**, tsc, lint, production
  build and `shopify app deploy` all green (release `cartgain-43`); live
  `/api/health` `status=ok`, release `b9915f2`, DB/Redis/env/AI/email/WhatsApp/
  Shopify ok. Remaining: `131049` still blocks cold marketing templates, the
  live storefront is password-protected so the inline visual needs a merchant
  preview, and a fresh opted-in cart is still needed to prove the name/phone
  capture end to end.

- `fix(recovery): capture and personalise with customer names`
  (committed `302b04d5`, deployed release `302b04d`, Shopify version
  `cartgain-41`). The live `CartGaintest` store had **7/7 carts and 3/3
  identities with no name**, so recovery always fell back to "Valued
  Customer". Three separate gaps caused it: Shopify checkout payloads often
  omit the name; the public `/cart/[id]` form called the merchant-authenticated
  `/api/carts` (always 401) and passed the internal cart id where the Shopify
  cart token was expected; and the recovery job ignored the consented
  `CustomerIdentity.name`. The public `/api/recovery/opt-in` now accepts and
  stores `name`, fills a blank cart `customerName`, and is the only write the
  public cart form makes (with the real Shopify cart token). The storefront
  capture block and checkout UI extension now collect/send a name, and the
  Shopify REST sync + checkout/customer/order webhooks read address
  `first_name`/`last_name`/`name` and `customer.default_address`, backfilling
  carts from the authoritative identity. `processAbandonedCarts` uses
  `cart.customerName || recipient.name` and backfills the cart before
  composing. Verified: Jest **144 suites / 1543 tests**, tsc, lint, production
  build and `shopify app build` green; live `/api/health` `status=ok`, release
  `302b04d`, DB 151ms, Redis 19ms, env missing `[]`, AI/email/WhatsApp/Shopify
  ok. Live name capture still needs a fresh shopper submission; the existing
  seven carts remain nameless until then.

- `fix(ops): stop the legacy Bull queue from timing out on Vercel`
  (committed `771e78bf`, deployed release `771e78b`). `/api/jobs/process-carts`
  and `/api/health` logged `Queue error: connect ETIMEDOUT` because `getQueue()`
  created a Bull connection on every request even though no worker is deployed.
  The queue is now gated by `ENABLE_REDIS_QUEUE` (default false),
  `initializeQueues()` returns without starting the in-process interval, and
  health checks use a direct `redisPing()` instead of `queue.isReady()`.
  `/api/health/queue` now reports `queue: "disabled"`, `queueEnabled: false`
  and the real Redis latency. Verified: Jest **144 suites / 1540 tests**, tsc,
  lint and production build green; live `/api/health` `status=ok`, release
  `771e78b`, Redis ok (16ms), and `/api/health/queue` healthy with
  `queue=disabled`. Set `ENABLE_REDIS_QUEUE=true` only when a real Bull worker
  is running.

- `fix(recovery): open Meta's 24h window for free-form WhatsApp reminders`
  (committed `ab658a50`, deployed release `ab658a5`; Shopify version
  `cartgain-39`). Meta's per-user marketing-template limit (`131049`) cannot be
  overridden by code, so recovery now uses the customer-service window instead.
  `CustomerIdentity.lastInboundAt` (migration
  `20261101060000_add_customer_identity_last_inbound`, 34 migrations applied)
  records every inbound WhatsApp message. The webhook resolves stores from
  carts **and** consented identities, creates a `+digits` identity with consent
  false when the contact is new, and stamps `lastInboundAt`/`lastSeenAt` for
  every inbound message (not only START/STOP). Inside 24h the job sends
  free-form text — the validated `composed.body` plus the personalised offer
  line and both links — instead of a template, persists that body on the
  `Message`, and keeps the 24h/2-attempt engagement-limited retry plus email
  fallback outside the window. Storefront capture now opens
  `https://wa.me/917355849689?text=START` from the submit gesture and shows a
  Confirm on WhatsApp link (`data-cg-whatsapp-number`, shared sender default)
  so the shopper can open the window; `cartgain-39` released the theme
  extension. A follow-up `d9c8b00` holds the WhatsApp tab from the submit
  gesture and navigates it only after the opt-in write succeeds, so an inbound
  START cannot race the cart/identity phone save; released as `cartgain-40`.
  Verified: Jest **143 suites / 1539 tests**, tsc, lint and
  production build green; live `/api/health` `status=ok`, release `ab658a5`,
  DB/Redis/env/AI/email/WhatsApp/Shopify checks ok. Next live test: the shopper
  must actually send START (or any message) to the business number; without an
  open window Meta can still reject the marketing template with `131049`, in
  which case the email fallback still runs.

- `fix(recovery): surface and respect Meta's per-user marketing WhatsApp limit`
  (committed `bb63ee27` + `b99db7a5`, deployed). The identity-phone fix made the
  job attempt WhatsApp, but the API accepted the template and Meta then sent a
  **failed delivery receipt** with `131049` ("This message was not delivered to
  maintain healthy ecosystem engagement"). The webhook used to drop
  `statuses[].errors`, so the message row only said `retry_exhausted`; it now
  parses and persists `provider_failed:<code>:<title>` on both `Message` and
  `RecoveryReminder`, and logs the code/title/details. `131049` and `130472`
  are classified separately from permanent/transient/config failures: the job
  waits **24h** instead of 5 minutes, allows one retry, then marks the row
  `skipped` with `whatsapp_engagement_limited`; email fallback is queued in the
  same round (also when a delivery receipt arrives after the API accepted the
  message). Meta's limit is marketing-template-specific: a customer who
  messages the business first opens a 24h window, and utility/auth templates
  are not subject to it. Verified: Jest **143 suites / 1536 tests**, tsc, lint
  and production build green; deployed release `b99db7a`, `/api/health` `ok`
  with WhatsApp configured/appSecret/verifyToken true. The live test cart's
  WhatsApp row remains undelivered by Meta policy; email still delivers.

- `fix(recovery): send WhatsApp from consented identity phones and stop legacy
  channels from disabling it` (deployed). Two independent reasons a test cart
  only got email. First, the store's campaign still had `channels:
  ['email','push']`; the job dropped `sms` but kept the unsupported `push`, so
  WhatsApp was never attempted. The job now filters to `email`/`whatsapp` (and
  logs any dropped channel), and the campaign edit page sanitizes legacy
  channels on load so saving can no longer fail validation. The live
  `CartGaintest` campaign was updated to `['whatsapp','email']`. Second,
  Shopify checkouts often omit the phone even when the shopper opted in on the
  storefront: the cart had an email and no phone, while its consented
  `CustomerIdentity` held a phone. `processAbandonedCarts` now falls back to
  the matched recipient's phone for eligibility and sending, and backfills
  `Cart.customerPhone` best-effort. Consent is still explicit and phone-matched;
  a cart phone that differs from the consented identity still blocks WhatsApp.
  Verified: Jest **143 suites / 1528 tests**, tsc, lint and production build
  green.

- `fix(shopify): refreshable offline tokens, reconnect UX, and expiry-aware
  entitlement` (committed `41e201b6`→`53f47607` and `2abe0c03`, deployed). Shopify now issues expiring offline tokens
  (`expiring=1`); `getAccessToken` refreshes 5 minutes before expiry, persists
  rotated access/refresh tokens, accepts `forceRefresh`, and refuses legacy
  non-expiring tokens (no refresh token) instead of reusing them.
  `fetchShopifyWithAuth` centralises REST auth: on 401/403 it force-refreshes
  once and retries, then throws `ShopifyReconnectRequiredError`; every REST
  helper (webhooks, checkouts, products, product price/detail, catalog list)
  uses it. The GraphQL billing client mirrors the same contract, and billing
  routes answer `409 SHOPIFY_RECONNECT_REQUIRED` instead of a generic failure.
  The OAuth callback no longer blocks reconnect on a deprecated token (Shopify
  was returning them despite `expiring=1`); it now clears any stale refresh
  token/expiry when the issued token is legacy. `shopifyTokenState` treats a
  token with no recorded expiry as usable so the error surfaces at API-call
  time, not at connect time. New `src/lib/subscription-entitlement.ts` is the
  single source of truth for paid access: an active paid plan past
  `currentPeriodEnd` is expired and falls back to free in the dashboard,
  campaigns, bargain gate, and abandoned-cart job, with a 7-day renewal
  warning. Legacy Razorpay `subscription.charged` renewals once reset the usage
  meters and extended the period (deduped by `x-razorpay-event-id` / charge
  period); that webhook path was later removed, and Shopify Billing webhooks /
  reconciliation are now authoritative.
  Follow-up cleanup: catalog listing and `/api/shopify/health` now go through
  `fetchShopifyWithAuth`; the health route reports `reauthRequired` on a
  rejected token; `syncAbandonedCheckouts` only deactivates a store for a
  legacy token (a transient refresh failure skips the sweep instead); the
  subscription status keeps `isActive` meaning "status active". Root cause of
  the "Deprecated offline token" reconnect loop: `expiring=1` was only on the
  authorize URL, not on the authorization-code **exchange POST**, so Shopify
  kept issuing non-expiring tokens. The callback now sends `expiring: '1'` in
  the exchange body and, if Shopify still returns a legacy token, calls
  `migrateNonExpiringOfflineToken` (token-exchange migration grant) to convert
  it in place; otherwise stale refresh/expiry are cleared. Verified: Jest
  **143 suites / 1526 tests**, tsc, lint and production build green.

- `fix(recipients): simplify WhatsApp setup and surface email consent`
  (committed `77bd99e7`, deployed). The Recipients tab no longer opens with a
  wall of setup diagnostics: shared routing is a single "no setup needed" card
  with an optional "Use your own number" reveal, a connected BYO number gets a
  compact card with Rediscover/Remove, and a multi-number discovery still shows
  the picker. The search box and the six filter chips are hidden when there are
  zero recipients, the empty state now distinguishes "no recipients yet" from
  "no matches" (with Clear filters), the table gained an Email consent column
  (status, source and date) while WhatsApp source moved under its badge, and the
  disabled "Record opt-in" button only renders when a phone exists. Also
  updated the API consent-rule copy to cover email. Verified: Jest **137 suites
  / 1490 tests**, tsc, lint and production build green; Vercel deploy aliased
  `https://cart-gain.com`, `/api/health` release `77bd99e`, status ok, region
  `bom1`, DB/Redis/env/AI/email/WhatsApp/Shopify checks ok.

- `feat(recovery): explicit email/WhatsApp opt-in and consent-gated reminders`
  (committed `83a9ff9b`, deployed). Recovery is now consent-first. `recordRecipientConsent`
  records per-channel email/WhatsApp consent with provenance, clears stale
  opt-outs on a genuine re-opt-in, and keeps `recordWhatsAppConsent` as the
  WhatsApp-only wrapper. New public `POST /api/recovery/opt-in` (CORS +
  per-IP/contact rate limits) resolves the connected shop, stores explicit
  consent, links an existing cart by `cart.token` filling only missing contact
  fields, and otherwise schedules one `product_browse` journey after 60 minutes.
  Product title/link/image are resolved server-side via
  `buildProductContext`; client-supplied copy is ignored, so a crafted request
  cannot use the merchant's brand for phishing. `processAbandonedCarts` now
  requires `consentEmail` for email (WhatsApp already required explicit
  consent), so both channels are silent until a shopper opts in.
  `processRecoveryJourneys` now uses product-aware destinations and links,
  enforces store quiet hours, and fixes the `buildOptOutUrl(appUrl, {storeId,
  email})` call. Shopify cart/order webhooks retire still-pending product
  journeys when a cart is captured or purchased, preventing duplicate reminders.
  Storefront capture ships as `snippets/cg-recovery-capture.liquid` plus
  `assets/recovery-capture.{js,css}` (explicit email and WhatsApp checkboxes,
  no inferred consent), wired into the product, cart, and app-embed blocks; the
  checkout UI extension adds a one-click WhatsApp/email reminder. Verified:
  Jest **137 suites / 1490 tests**, tsc, lint, production build, and
  `shopify app build` theme check. Committed `83a9ff9b`, deployed to Vercel and
  released as Shopify version `cartgain-38`; live `/api/health` reports
  `release=83a9ff9`, `status=ok`, region `bom1`, DB/Redis/env/AI/email/WhatsApp/
  Shopify ok, and `/bargain/embed`, `/api/bargain/experience` are 200 while
  `OPTIONS /api/recovery/opt-in` is 204. Production had **0 email / 0 WhatsApp
  consents**, so existing carts will not be messaged until shoppers opt in
  (intended). Live consent smoke is blocked because there is currently **no
  active connected Shopify store** (the rows with tokens are inactive, and the
  active rows have no token), so the public endpoint correctly returns 404
  "Store not found" until a merchant reconnects. Theme app embed still has to be
  enabled in the theme editor, and the checkout extension must be activated.

- `fix(ai): rate limits now cool a provider for 30s, fall back to the
  primary, and cache the large prompt prefix` (committed `971544e4`, deployed).
  Production logged
  `[BARGAIN_AI_DEGRADED] reason=all_tiers_failed detail=tier=fallback failure=rate_limit`.
  `/api/health` showed the primary healthy while the error appeared, and the
  production env deliberately leaves `AI_FALLBACK_BASE_URL`/`AI_FALLBACK_MODEL`
  empty, so the fallback is Groq `openai/gpt-oss-120b`. Its free tier is 8K
  TPM / 30 RPM / 1K RPD; one bargain prompt was large enough that a single
  request could consume most of a minute, and any 429 previously disabled the
  tier for **15 minutes**. Fixes: a 429 now trips a configurable **30s**
  cooldown (`AI_RATE_LIMIT_COOLDOWN_MS`, clamped 1s–5m) while hard failures keep
  15m; a fallback 429 retries the primary once even when the primary had already
  timed out (tracked as `AiAttemptTrace.primaryRetried`, timeouts still do not
  trip the primary); and `buildSystemPrompt` now places persona, language,
  mastery and freshness **before** the per-turn scenario/progress so Groq's
  exact-prefix prompt cache can reuse the large stable block (cached tokens do
  not count toward TPM). Fallback context was trimmed to 4 history messages,
  280 chars each and a 3,000-char context budget. No backup provider key is
  configured, so this absorbs 429 bursts but cannot remove Groq's free-tier
  capacity ceiling. Verified: Jest **135 suites / 1471 tests**, tsc, lint and
  production build green. Deployed `2WmpoFESxnXxR1i2sg3sgYeS5THA`; live health
  is `status=ok`, `ai.activeTier=primary`, region `bom1`, DB 180ms, Redis 5ms,
  `/bargain/embed` and `/api/bargain/experience` return 200. This deploy also
  shipped the shared-WhatsApp routing changes below.

- `fix(whatsapp): shared-routing is automatic, and BYO numbers are discovered`
  (committed `9f050393`, deployed). The shared WhatsApp sender is a deployment-wide outbound
  number, not a per-store property, so `resolveStoreIdByWhatsAppPhoneNumberId`
  now takes `sharedPhoneNumberId` and deliberately ignores any legacy row that
  still maps it; the webhook then resolves STOP/START by customer phone and cart
  history (delivery receipts fall back to the globally unique `providerId`).
  `POST /api/integrations/whatsapp` treats saving the shared id as a 200
  ignored no-op instead of `SHARED_NUMBER` 400, and `/api/recipients` reports
  `sharedMappingIgnored` with effective routing no longer labelled as a bad
  mapping. The Recipients page shows shared routing as “no setup needed” and
  hides BYO discovery behind an explicit “Use my own WhatsApp number” action;
  manual phone-id paste is gone. Discovery now scans configured WABA ids **and**
  `/me/businesses` (deduped), filters the shared number, and auto-saves when
  Meta returns exactly one merchant number; multiple numbers still require an
  explicit choice, and a P2002 ownership conflict is reported instead of
  stealing another store's mapping. Verified: Jest **135 suites / 1467 tests**,
  tsc, lint and production build green.

- `fix(bargain): cut chat latency by running functions beside the database`
  (**uncommitted**). The bargain chat was slow for two separate reasons, both
  measured in production. First, Vercel Functions ran in `iad1` while Supabase
  is `aws-1-ap-south-1` (Mumbai): `X-Vercel-Id` was `bom1::iad1`, DB health was
  **1117ms**, and a warm 410 response still took **2.7–4s**. Added
  `"regions": ["bom1"]` to `vercel.json`; `X-Vercel-Id` is now `bom1::bom1`,
  DB health is **10–11ms**, Redis **0ms**, and a synthetic start fell from
  **26.54s → 0.82–0.89s** while offers fell from **16.35/28.59s → 1.68–5.22s**.
  Second, the opening message waited on an AI call (and provider 429s) before
  the widget could paint; `/api/bargain/start` now always uses deterministic
  `buildOpeningMessage` and records `source: 'deterministic'`. Provider SDK
  retries no longer stack on top of the app's own failover
  (`AI_PROVIDER_MAX_RETRIES`, default 0), the product-context cache is checked
  before override queries, and artificial reveal holds were reduced
  (storefront/demo `THINKING_DELAY_MS` 170→60ms, max hold 600→220ms; dashboard
  demo 600–840→180–228ms). Also fixed a trust bug found during measurement:
  `rewriteStatedPrice` only matched ungrouped numbers, so the reply could say
  “₹2,200” while `counterOffer` was ₹2,453.5; it now rewrites grouped/decimal
  variants, with regression tests. Verified **135 suites / 1462 tests**, tsc,
  lint and production build green. Deployed to Vercel, but not committed, so
  `/api/health.release` still reports `74354f9`; region, health and route
  latency were verified directly. Six synthetic sessions were removed from
  production. Remaining offer latency is provider variance (first-turn 429 /
  fallback), not DB or UI.

- `feat(bargain): visible persona-driven shopkeepers across preview, demo, and
  storefront`. The Experience Studio Live Preview now renders
  the large `ShopkeeperStage` beside the invitation, with Say hello / Lowball /
  Walkout / Accept deal controls that exercise the selected personality. The
  dashboard Live Demo gained the same stage, uses the saved
  `shopkeeperPersonality` as its default (instead of the stale legacy
  `aiPersona`), and now maps its UI personas to engine personas in one place.
  `/demo` uses the storefront stage too, so avatar, persona, and the signed-in
  `/api/bargain/demo` agent path are identical. `expressions.ts` gained
  `expressionForShopperMessage` and `expressionForTurn`: reactions now read the
  customer's lowball, walkout, complaint, question, or buying signal and the
  real counter/accept/reject outcome, with distinct friendly/strict/playful
  faces. Both storefront widgets and both demos use them. Removed the duplicate
  config-tab persona selector and the bottom duplicate Save button; personality
  and avatar are configured once in Bargain Experience. Verified: Jest **134
  suites / 1458 tests**, tsc, lint, and production build green. Committed
  `f4c14ccd` and deployed; live `/api/health.release` is `f4c14cc` with
  DB/Redis/env/AI/email/WhatsApp/Shopify checks ok. Live `/`,
  `/bargain/embed`, `/api/bargain/experience`, `/privacy`, `/dpa` and `/terms`
  answer 200; unauthenticated `/demo` redirects to `/login?callbackUrl=/demo`
  as expected.

- `feat(release): experience-aware config, embed kill switch, WhatsApp number
  discovery, and refreshed legal/homepage` (**uncommitted**). The main config
  tab's persona is now a real `shopkeeperPersonality` write: the validation
  schema accepts it, `applyShopkeeperPersonality()` syncs `aiPersona`, the draft
  snapshot, the published snapshot and the legacy mirror columns, versions only
  bump when the value actually changes, and the dashboard normalizes legacy
  `aiPersona` before saving. `/bargain/embed` now honours `enabled: false` and
  returns a transparent `cg_empty` frame (with tests) instead of a dead widget.
  WhatsApp setup gained `src/lib/whatsapp/discovery.ts` (WABA env ids or
  `/me/businesses → owned_whatsapp_business_accounts → phone_numbers`),
  `POST /api/integrations/whatsapp` `discover|save|clear`, shared-number
  filtering, and a hard `SHARED_NUMBER` 400 so the deployment sender can never
  be mapped to one store. `/api/recipients` now reports shared/mapping state
  plus `inboundRouting`/`inboundRoutingReady`, and the Recipients page shows a
  calm shared-number card, an amber conflict card (“Use shared routing”),
  Meta discovery (auto-save on one number, picker on several), manual fallback,
  and Rediscover/Remove. Homepage added four recent-update cards and a
  shared-sender/BYO-WABA FAQ; Privacy, DPA and Terms were refreshed for
  storefront experience events, pseudonymous bounded learning, refund-adjusted
  net revenue and the shared WhatsApp sender (October 27, 2026). Verified at
  acceptance: Jest **133 suites / 1452 tests**, tsc, lint and production build
  green; local production `next start` serves `/`, `/bargain/embed`, `/privacy`,
  `/dpa` and `/terms` 200. Local `/api/health` remains 503 on this machine
  (Redis unavailable + missing bootstrap env), so live health must be checked
  after deploy. Committed across `0b382402`→`74dfd82f` and deployed; live
  `/api/health.release` is `74dfd82` with DB/Redis/env/AI/email/WhatsApp/Shopify
  checks ok, and live `/`, `/bargain/embed`, `/privacy`, `/dpa`, `/terms` and
  `/api/bargain/experience` answer 200 while merchant routes stay 401.

- `feat(bargain): promote the shopkeeper to a large stage in the chat`
  (**uncommitted**). Replaced the small header avatar with `ShopkeeperStage` in
  both `BargainWidget` (embed) and `StorefrontBargainWidget` (`/s/bargain`): a
  96px avatar with spotlight/halo, shopkeeper name/status, and a two-line speech
  bubble fed by the latest reply (or checking/error/fallback copy). The stage
  sits above the scroll area so it stays visible while chatting, respects
  reduced-motion/`motionEnabled`, and hides with the avatar setting. Verified at
  360px viewport in production mode: panel/stage have zero horizontal overflow,
  bubble is not clipped, and Chrome CDP reports zero console errors/exceptions.
  Jest **130 suites / 1440 tests**, tsc, lint and production build green.
  Uncommitted; production remains `cc29bc4`.

- `fix(bargain): stop the embed hydration crash caused by escaped inline CSS`
  (**uncommitted**). `/bargain/embed` production errors
  (`trace=b1ebdf5f-23c8-4c45-b4c7-0dc1a447eb7a`) were React #425/#423, not a
  widget logic failure. The widget's scoped CSS was a `<style>` text child;
  React SSR escaped `'`, `"` and `>` (`&#x27;`, `&quot;`, `&gt;`), while HTML
  raw-text parsing leaves entities literal and the client renders raw
  `textContent`, so hydration compared different strings. All static inline
  styles (`BargainWidget` both blocks, `StorefrontBargainWidget`, `/demo`,
  `ShopkeeperAvatar`) now use `dangerouslySetInnerHTML`, with a regression test
  pinning raw CSS in the SSR output. `EmbedDocumentReset` no longer mutates
  `body`/`html` inline styles at parse time (CSS already does it), removing the
  extra-attribute warning. Verified with production `next start` + Chrome CDP:
  zero console errors/exceptions on the failing embed URL. Jest
  **130 suites / 1439 tests**, tsc, lint and production build green.
  Uncommitted; production remains `cc29bc4`.

- `feat(bargain): expressive shopkeeper avatars with live bargaining reactions`
  (**uncommitted**). `ShopkeeperAvatar` is now a full illustrated character per
  personality (friendly/strict/playful) with distinct eyes, brows, mouths,
  accessories and CSS motion for all 13 expression states (listening, thinking,
  skeptical, surprised, negotiating, disappointed, celebrating, error, …).
  Motion respects reduced-motion and `motionEnabled`. Reactions are wired to
  real turns: send → listening, wait → thinking, counter → negotiating,
  accept → celebrating, reject/walkout → disappointed/declining, API error →
  error. The avatar now appears in `/demo` and the `/s/bargain`
  `StorefrontBargainWidget` (previously only `BargainWidget`/embed), including a
  header identity on every step. Added
  `src/components/bargain/__tests__/shopkeeper-avatar.test.tsx`. Verified after
  both avatar + AI changes: Jest **129 suites / 1438 tests**, tsc, lint and
  production build green. Still uncommitted and not deployed
  (`/api/health.release` remains `cc29bc4`).

- `feat(bargain): AI agent attribution, classified failover, and bounded
  timeout fallback` (**uncommitted**). Kept the existing primary/fallback API
  agents and added safe production plumbing rather than a second pricing path.
  `src/lib/ai-client.ts` now classifies failures (`timeout`, `rate_limit`,
  `quota_exhausted`, `invalid_credentials`, `request_too_large`,
  `provider_unavailable`, `unknown`), exposes `getFallbackAiClient()`,
  configurable bounds (`AI_PRIMARY_TIMEOUT_MS` default 10s,
  `AI_FALLBACK_TIMEOUT_MS` default 20s, clamped 1–60s), and reports provider/
  timeout health. A primary timeout now gets exactly one fallback attempt
  without tripping the primary breaker; malformed/empty primary output does the
  same, while provider errors still trip and fail over as before. Every reply
  carries `aiSource` (`primary`/`fallback`/`emergency`/`reflex`), served
  `aiModel`, per-attempt and total latency, and a safe failure category. `/offer`
  persists `BargainSession.lastAiSource/lastAiModel/lastAiFailure`, writes the
  attribution onto learning events, records a `cartgain_ai_fallback` analytics
  event, and outcomes inherit source from the session. Demo events are
  attributed too. Merchant learning evidence now shows an agent table
  (events/outcomes/reward/purchase value). Migration
  `20261027170000_add_ai_agent_attribution` adds nullable columns + indexes and
  is applied to production (33 migrations); old code remains compatible.
  Verified: Jest **128 suites / 1420 tests**, tsc, lint, production build.
  **Not committed or deployed yet**, so `/api/health.release` is still `cc29bc4`.

- `feat(bargain): storefront performance analytics, publish history, and
  verified refund netting`. Completed the Atlas V2 measurement/safety gaps
  without changing the negotiation engine or pricing path. New
  `BargainExperienceEvent` stores only allow-listed presentation events
  (`invitation_impression`, `invitation_click`, `chat_open`); design and
  personality are resolved from the published snapshot server-side, the client
  cannot attribute a variant, preview/dev/preview-deploy traffic is ignored,
  duplicate beacon ids are idempotent, and events are retained 180 days by the
  retention job. Qualified impressions require 50% visibility for 800ms and are
  locally de-duplicated for 12h per visitor/product/design/version; clicks and
  one chat-open per widget mount complete the funnel. `BargainSession` now
  snapshots `experienceDesign`, `experiencePersonality`, `experienceVersion`,
  and `experienceVisitorKey` at start, but only when a published experience
  exists, so legacy direct-chat stores stay `unknown` instead of being assigned
  to a design. Publish/rollback: `BargainExperiencePublish` keeps the latest 20
  snapshots, draft writes accept `expectedDraftVersion` and answer 409 instead
  of overwriting another tab, publish/rollback/defaults append history inside a
  transaction, and the Studio has a rollback table. `/api/analytics/bargain`
  now returns storefront impressions/clicks/chat-opens, CTR, click→chat,
  chat→session, design and personality comparisons (session snapshot, with
  insufficient/directional/sufficient evidence thresholds), gross vs net
  revenue, refunds, fully refunded purchases, and attribution notes. The new
  Bargain → Storefront Performance tab renders the funnel, metrics, comparison
  tables, and explicit empty/error states. Refunds/cancellations now net
  `BargainSession.purchaseValue` against frozen `purchaseGrossValue` through an
  idempotent refund-event ledger, update `purchaseRefundStatus`, reverse
  pending rev-share/accruals, and decrement the purchase-day analytics row
  exactly once; invoiced events are never silently mutated. Migrations
  `20261027150000_add_experience_analytics_and_history` and
  `20261027160000_add_bargain_purchase_netting` are applied to production.
  Verified: Jest **128 suites / 1413 tests**, tsc, lint, and production build
  green. Committed `975405d4` and deployed; `/api/health.release` is `975405d`
  with DB/Redis/env/AI/email/WhatsApp/Shopify checks ok. Production smoke: the
  public experience endpoint returns the published defaults (200), `/bargain/
  embed` returns 200, and both merchant experience and analytics endpoints
  return 401 unauthenticated. New tables are live (0 events / 0 publishes) and
  the sample store has no published snapshot, so it correctly keeps the legacy
  direct-chat path. Shopify extension activation remains a separate check.

- `feat(bargain): storefront experience studio with three shopkeepers, four
  invitations, and reactive avatars`. Added an additive `BargainConfig`
  experience layer while keeping the existing prompt/pricing path authoritative.
  Personalities `friendly_shopkeeper`, `strict_shopkeeper`, and
  `playful_shopkeeper` map onto the existing engine personas
  (`friendly_shopkeeper`, `strict_negotiator`, `playful_friend`) and add
  bounded prompt guidance only; legacy `aiPersona` stores keep their prior
  behavior until they publish an experience. `src/lib/bargain/experience/`
  now owns validated types/defaults, legacy-compatible config mapping,
  draft/published snapshots, avatar event-to-expression mapping, and personality
  prompt guidance. Merchants get `GET/PUT/POST /api/merchant/bargain-experience`
  plus a Settings → Bargain Experience tab with live invitation/avatar preview,
  personality and design galleries, copy/CTA/accent/size/position controls,
  draft save, publish, and restore defaults. Draft edits are stored in
  `experienceDraft`; only Publish copies them to `experiencePublished` and
  mirrors the flat columns read by storefront/engine paths. `BargainWidget`
  renders `ShopkeeperAvatar` in the chat header, maps chat/counter/accept/reject/
  error/session events to expressions, and shows `StorefrontInvitation` before
  the first chat turn for merchants with a published experience (existing
  merchants keep the direct-chat drawer). Four designs: `smart-assistant`,
  `playful-bargain-club`, `unlock-your-deal`, `human-shopkeeper`; reduced-motion
  and avatar/motion toggles respected. Migration
  `20261027120000_add_bargain_experience_studio` is applied to production
  (JSONB snapshots + 15 flat columns verified); an earlier `migrate dev` shadow
  replay failed on old `BargainRevenueShareEvent`, so the additive SQL migration
  was created/applied directly. Verified: Jest **126 suites / 1399 tests**, tsc,
  lint, production build; local public `/api/bargain/experience` returned the
  published defaults 200 and the merchant endpoint returned 401 unauthenticated.
  Committed `a5dcdb99` and deployed; `/api/health.release` is `a5dcdb9` with
  DB/Redis/env/AI/email/WhatsApp checks ok. Production public experience returns
  the published defaults (200), the merchant endpoint is 401 unauthenticated,
  and the embed returns 200. The route integration test covers auth, draft-only
  writes, publish mirroring, defaults, and ownership fallback.

- `feat(bargain): claim checks, merchant negotiation styles, and learning
  quarantine`. Added a deterministic truth layer (`src/lib/bargain/claims.ts`)
  that classifies customer claims across competitor prices, prior purchases/
  promises, order proof, product features, listed prices, promotions, inventory,
  policy and merchant authorization. The taxonomy is now
  verified/supported/unverified/contradicted/outdated/ambiguous/unverifiable/
  malicious, and every claim carries provenance (`source`, `scope`, `verified`,
  `evidenceVersion`). The prompt gets a compact untrusted-claim block; raw
  hostile text is never echoed and product contradictions use verified product
  data / `disallowedClaims` (arbitrary merchant phrases included). Added
  `src/lib/bargain/merchant-modes.ts` with six merchant styles
  (`friendly_playful`, `professional_premium`, `firm_negotiator`, `value_first`,
  `budget_advisor`, `strict_policy`) and three abuse tolerances
  (`lenient`/`standard`/`strict`), exposed in the Bargain dashboard. Style
  guidance is additive only when `BargainConfig.negotiationStyle` is set, so
  existing merchants keep their exact prior behavior; strictness only changes
  repeated-abuse escalation, never the security checks. `abuse.ts` gained a
  pure `classifyManipulationRisk` plus strike escalation for profanity/
  jailbreak/injection/exfiltration, including manager/owner authority claims.
  Learning integrity: manipulation on an `/offer` or demo turn sets
  `BargainSession.learningQuarantined`, skips arm selection, writes outcomes
  with `reward=0` for audit, reverses stats if a session was previously trained,
  and never blocks a verified purchase attribution. A new
  `learning/integrity.ts` gate rejects missing scope/keys, cross-tenant
  sessions, production/demo environment mismatches, demo commercial outcomes
  and invalid strategies; manipulation is quarantined, not globally rejected.
  `/offer` and demo also write no-raw-text `quarantined` audit events (claim
  category/status/provenance only). Schema/migration
  `20261026140000_add_bargain_modal_safety_integrity` adds
  `BargainConfig.negotiationStyle/abuseStrictness`,
  `BargainSession.learningQuarantined`, `BargainLearningOutcome.quarantined`,
  and is applied to production (columns verified, 8 configs intact). Verified:
  Jest **124 suites / 1381 tests**, tsc, lint and production build green.
  Committed as `115011ce` and deployed to Vercel; `/api/health.release` is
  `115011c`, DB/Redis/env/AI/email are ok, and `whatsapp.appSecret` is now true
  (inbound webhooks no longer 401). The three new API routes return 401
  unauthenticated. A docs-only AGENTS update follows the runtime deploy.

- `feat(bargain): adaptive negotiation learning layer end to end`. Added the
  additive `BargainLearning*` schema (config, events, outcomes, arm stats,
  audit) plus `BargainSession.environment/learning*` fields; migration
  `20261026130000_add_bargain_learning_agent` is applied to production. The
  engine stays authoritative: learning adds a bounded internal prompt block and
  a ±5% counter nudge clamped above the hidden floor, never a new pricing path.
  New pure modules `src/lib/bargain/learning/{types,strategies,features,reward,
  selector}.ts` cover eligibility, context bucketing, refund-aware rewards and a
  deterministic Thompson selector with a global fallback, trust threshold and
  exploration cap. Server modules `service.ts` and `outcomes.ts` fail open when
  the models/Redis are unavailable, keep shadow selections untrained, and make
  event/outcome writes idempotent. `/api/bargain/offer` selects once on the
  first meaningful turn (not on generic chat), persists the arm, and records
  turn evidence; demo uses an isolated `environment='demo'` partition and a
  stable client `learningSessionId`. Accept, purchase attribution, Shopify
  refunds/cancellations and a daily finalization job settle outcomes; the job
  runs from `vercel.json` plus a GitHub fallback workflow. Merchant controls:
  `GET/POST/DELETE /api/merchant/bargain-learning` (validated, audit-logged,
  store-scoped) and Settings → “Bargain learning” with shadow/active mode,
  strategy allow/block lists, reward weights and evidence table. Retention:
  learning events honour per-store `eventRetentionDays` (default 180),
  outcomes/session-linked data are pruned at 90 days, and deletion/export now
  include the new models. Verified: `prisma validate`, migration deploy, Jest
  **122 suites / 1350 tests**, tsc, lint and production build green; deployed to
  Vercel (health `ok`, DB/Redis/AI/email ok; `whatsapp.appSecret` still false).
  Seeded default config rows for the existing 8 stores: live learning stays off
  (`enabled=false`, `shadowMode=true`) while `/demo` learning is on. Live smoke
  test with a temporary verified merchant: the authenticated config GET answered
  `configured:false, mode:baseline`, POST saved config, `/api/bargain/demo`
  returned a demo-mode selection and persisted two learning events plus
  `__global__`/context arm pulls; the temporary user/store was deleted
  (`provider=db`, cascade cleanup verified). Demo turns record pull evidence
  only, so demo arms gain no purchase reward and can explore but will not become
  “trusted” until real storefront purchases settle outcomes. The working tree is
  still uncommitted, so `/api/health.release` remains `5ebce39`.

- `feat(recovery): consent-gated WhatsApp recipients, retries, and template
  formatting`. Added a `CustomerIdentity` recipient registry (explicit
  `consentWhatsApp`/`consentEmail`, provenance timestamps, sticky suppression),
  a fail-closed eligibility gate (`src/lib/recovery/eligibility.ts`), and the
  job now loads consent for the batch once, skips suppressed/opted-out carts on
  BOTH channels, and never sends WhatsApp without an identity. Failed sends get
  exponential backoff (`attempts`, `lastAttemptAt`, 5 tries / 5m base / 6h cap,
  env `RECOVERY_MAX_SEND_ATTEMPTS`/`RECOVERY_RETRY_BASE_MS`) and an atomic
  claim (`message.updateMany` on the previous status) prevents duplicate sends.
  STOP persists OptOut rows for email AND phone, cancels pending work, and
  suppresses the identity; START records explicit consent. Inbound opt-in
  keywords are narrowed to START/UNSTOP/SUBSCRIBE/OPTIN/OPT-IN/OPT IN (ambiguous
  "yes/agree" removed). Shopify `customers/create|update` sync identities and
  order-create cancels pending recovery. New dashboard `/dashboard/recipients`
  + `/api/recipients` + `/api/integrations/whatsapp` let a merchant see consent
  and map the store's WhatsApp phone-number id (needed for inbound STOP/START).
  WhatsApp formatting: `src/lib/recovery/offer-line.ts` builds the `{{3}}`
  offer line (name, product, discount, code, checkout URL, bargain URL) with
  bounded product text so neither URL is ever truncated; `{{1}}` name and
  `{{2}}` AI body are whitespace-normalised and `{{`-escaped. Template send
  now resolves `WHATSAPP_BUSINESS_TOKEN` / `WHATSAPP_ACCESS_TOKEN` /
  `META_WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` / `META_PHONE_NUMBER_ID`
  through `src/lib/whatsapp/config.ts`. Tests pin: component order
  header→body→button, positional vs named (`name,body,discount`) params, both
  links and their order, non-empty params, whitespace/URL preservation, image
  fallback, alias credentials, email font stack/viewport/CTA order. Jest 116
  suites / 1300 tests, tsc, lint, build green. Migration
  `20261026000000_recipient_consent_and_send_attempts` is now applied to the
  production Supabase DB, and the code is live on Vercel (`/api/health` release
  `5ebce39`, database ok, `whatsapp.configured: true`). Local `.env` still has
  placeholder WhatsApp values (token length 7, phone `1234…`) so live Meta
  calls must use the Vercel env.

- `fix(recovery): the WhatsApp header is the product photo, and a reminder
  round hits WhatsApp AND email`. Two real bugs, found by auditing the path
  instead of the UI: (a) Shopify sends the line-item photo as `image_url`
  (`checkouts/*` and the REST sync) but both capture mappers read only
  `image?.src || image`, so every cart stored `image: undefined` and the
  mandatory template header fell back to `https://cart-gain.com/logo.png`;
  (b) the job sent at most one message per cart per sweep and counted every
  accepted message as a "step", so a two-channel campaign reminded on
  WhatsApp and pushed the email hours later — and single-channel campaigns
  were capped at exactly one message because the budget was
  `min(channels, maxFollowUps + 1)`. Now `src/lib/shopify-line-items.ts`
  normalises `image_url` / `image.src` / gid ids / product_id / variant_id /
  sku for both capture paths; `src/lib/recovery/product-image.ts` resolves a
  missing photo from `GET products/{id}.json` (Redis + in-memory cache, 7d,
  401 never cached), the job persists the resolved photo onto the cart items
  so later rounds and the email reuse it, and the sender retries once with
  the fallback image only when Meta rejects the photo (131053/132012).
  Image headers are on by default (the approved templates declare one).
  Steps are now ROUNDS: a round is complete only when every reachable
  channel has an accepted message for it, idempotency is per
  (channel, round), and `maxRounds = maxFollowUps` (1..5). Verified live with
  a synthetic cart (product id + no image): the log line said
  `[recovery] cart=… whatsapp header=product-photo`, the WhatsApp wamid
  arrived with the snowboard photo, the cart items were persisted with the
  Shopify CDN URL, and the email for the same round was `delivered` via the
  Resend webhook (providerId `01a163e4-…`) — the first real proof that the
  email receipt path works end to end. `Message(step)` remains 0/0 for the
  two channels. Tests 109 suites / 1235. **Still missing:**
  `WHATSAPP_APP_SECRET` is unset, so Meta's inbound/status webhooks are
  answered 401 (delivery receipts and STOP replies never land) — set it from
  Meta → App settings → Basic. `/api/health.checks.whatsapp` now reports
  `appSecret` / `verifyToken` booleans.

- `feat(jobs): dual trigger — Supabase pg_cron drives the sweep, GitHub is the
  fallback`. Vercel **Hobby rejects any sub-daily cron** (`*/5` fails the
  deploy: "Hobby accounts are limited to daily cron jobs"), and GitHub's
  scheduler ran the 5-minute workflow **once in 4 hours**. The production
  database (Supabase, PG 17) now runs the sweep for real: extensions
  `pg_cron` + `pg_net` created, the job secret stored with `vault.create_secret`
  (never in `cron.job`), and `public.cartgain_sweep()` (SECURITY DEFINER)
  issues `net.http_get('https://cart-gain.com/api/jobs/process-carts')` with
  the Bearer header and a 120s timeout. `cron.schedule('cartgain-sweep',
  '*/5 * * * *', 'select public.cartgain_sweep()')` fired on time and the
  endpoint answered 200. `cron.schedule('cartgain-net-cleanup', '25 3 * * *')`
  prunes `net._http_response` after 2 days. Both triggers hit the same route,
  so `claimSweepSlot()` (`src/lib/jobs/sweep-slot.ts`, Redis `SET NX`,
  4-minute TTL) makes the second one a 200 `{"status":"skipped"}` instead of a
  duplicate sweep — and it still runs when Redis is absent/down. The GitHub
  workflow stays as-is for the case where the DB/job is paused. Do not put the
  5-minute cron back in `vercel.json` until the Vercel project is on Pro.

- `feat(whatsapp): live delivery + a sweep that actually covers every store`.
  Root cause of the `(#100)` was **the recipient**: sending to our own business
  number (`+91 73558 49689`) is rejected; the same token and payload deliver to
  a normal number (`+918708718426`). The approved templates also declare an
  **IMAGE header**, so `(#132012) header: expected IMAGE, received UNKNOWN`
  hit every cart without a product photo — the sender now always sends a
  header, falling back to `WHATSAPP_TEMPLATE_HEADER_IMAGE_URL` (default
  `https://cart-gain.com/logo.png`). Working shape, verified with `wamid`:
  image header + 3 positional body params + url button, language `en`.
  `mode:"probe"` now tests exactly that and accepts a caller-supplied
  `accessToken`/`phoneNumberId`/`headerImageUrl`; `whoami` accepts `wabaId`
  (the phone-number node has no WABA field and `me/businesses` is empty for a
  system user that is not tied to a portfolio). Sweep reliability: one store
  per invocation starved everyone else whenever the trigger slipped (GitHub
  ran the 5-min schedule **once in 2.5h**), so `processAbandonedCarts` now
  processes as many campaigns as fit `CART_SWEEP_BUDGET_MS` (default 35s) and
  keeps a cursor only when the rotation was cut short. `POST /api/jobs/
  process-carts` no longer enqueues into a Bull queue that has no worker on
  Vercel (it returned "queued" and nothing drained it) — it processes inline
  like GET. The DB now stores the text actually sent (WhatsApp: stripped
  single-line body). Verified end to end: sweep answer
  `{"storesProcessed":3,"messagesSent":1}` and a WhatsApp row
  `status:"sent"` with a real `wamid`. Tests 104 suites / 1206.

- `fix(whatsapp): prove the send path is blocked by the token, not the
  payload`. `POST /api/jobs/test-whatsapp` gained `mode:"probe"` (text, body-only
  `en`, body-only `en_US`, named params, body+url button) and `whoami` now
  returns the phone-number id's own metadata plus `debug_token` scopes
  (`token.canSend`), `subscribed_apps`, and the WABA discovered by walking
  `me/businesses → owned_whatsapp_business_accounts → phone_numbers` (the
  phone-number node has no `whatsapp_business_account` field). Result: the
  number is healthy (`+91 73558 49689`, LIVE, name APPROVED, quality GREEN) and
  even a **plain text** message answers `(#100) Invalid parameter / OAuthException`
  → `WHATSAPP_BUSINESS_TOKEN` lacks `whatsapp_business_messaging` (it can still
  read the number). Fix belongs in Meta: regenerate a System-user token with
  `whatsapp_business_messaging` + `whatsapp_business_management` and reassign
  `WHATSAPP_BUSINESS_TOKEN` in Vercel. Code side: body parameters now support
  the NAMED template format (`WHATSAPP_TEMPLATE_PARAM_FORMAT=named`,
  `WHATSAPP_TEMPLATE_PARAM_NAMES=name,body,discount`) because WhatsApp Manager
  defaults new templates to `{{name}}/{{body}}/{{discount}}`. Prod DB check:
  email step 0 is `sent` with a Resend id, WhatsApp step 0/1 rows are `failed`
  (same 100) — so only the WhatsApp credential is missing.

- `feat(recovery): personal offers, no greeting stutter, template introspection`.
  The WhatsApp `{{3}}` offer line is now personalised: "<Name>, your <product>
  gets 10% off — code GAINxxxxxx: <checkout link> — or name your price:
  <bargain link>", and `{{2}}` no longer greets the customer a second time
  (the template already says `{{1}}`) via
  `stripLeadingGreeting` — "HURRY!! Priya, last chance ⏳ Hi Priya, ..." became
  "... Priya, your Sneaker gets 10% off". Email's coupon band is titled
  "<Name>'s personal offer". Prompt `recovery-v3` now asks for item-specific,
  concrete, lightly humorous copy (names the actual product, one reason to
  return, one clear next step) while the validator still blocks invented
  claims. `GET /api/jobs/test-whatsapp?mode=whoami` now also returns the WABA
  id and the approved template list (name/status/language/parameter_format),
  which is the fastest way to align template names and language codes.

- `fix(whatsapp): match the merchant's approved template names and button`.
  The approved WABA templates are `cart_reminders`, `cart_followup`,
  `cart_urgent` (English) with `{{1}}` name, `{{2}}` body, `{{3}}` offer and a
  DYNAMIC url button, plus the merchant's own static copy/footer. Code now
  defaults to those names (env-overridable) and sends the button suffix when
  `WHATSAPP_TEMPLATE_BUTTON_BASE` is set — it is set in production to
  `https://cart-gain.com/r/`. One compatibility retry translates opaque Meta
  errors: `132001` retries with `en_US`, `132000`/`131008` retries body-only.
  Graph API bumped to `v22.0` (v18 is sunset; it answers a bare `#100`), env
  values are stripped of quotes/whitespace/`Bearer `, and test-whatsapp gained
  `mode:"whoami"` (reads the phone number's own metadata) plus `mode:"text"`.
  Note: the approved static copy carries urgency ("HURRY", "last chance") —
  that is merchant-approved template text; our validator still forbids the
  model from inventing claims in `{{2}}`.

- `feat(analytics): wire the bargain funnel into the dashboard`. The
  `/api/analytics/bargain` endpoint (started → negotiated → offered → accepted →
  issued → purchased, average discount, end-to-end rate, revenue) was live but
  unused by the UI; the Analytics page now loads it alongside `overview` and
  renders the six stages with per-stage conversion, avg discount, purchase rate
  and bargain revenue. Endpoint failures never break the main analytics view.

- `fix(whatsapp): send only the components the approved template declares`.
  Recovery sends were passing a footer component (static footers must never be
  sent as parameters) and an image header whenever the cart had a product
  image; Meta rejects the whole message with `(#132000)` on any component the
  template does not declare. Header image is now opt-in
  (`WHATSAPP_TEMPLATE_IMAGE_HEADER=true`), the footer component is gone, and the
  URL button is still suffix-only behind `WHATSAPP_TEMPLATE_BUTTON_BASE`. New
  job-authenticated `POST /api/jobs/test-whatsapp` sends any of the three
  templates to a number and returns Meta's raw answer plus the component shape
  actually sent — use it to verify approval. CI workflow now calls GET so each
  run also syncs the store's abandoned checkouts.
- `feat(recovery): real offers, working links, WhatsApp templates and a live
  cart sweep`. Offers are resolved from merchant config *before* copy is
  written (`src/lib/recovery/offer.ts`): the campaign code when set, otherwise a
  real single-use Shopify discount minted for that cart (`GAIN<hash>`,
  deterministic/retry-safe, usageLimit 1, 7-day TTL); if Shopify can't create it
  the message ships with no offer instead of a fake code. The AI-invented
  "personalised discount" path is gone from the job. Every link is now a tracked
  `/r/<cartId>?c=<ch>&to=cart|bargain|checkout[&code=]` redirect
  (`src/lib/recovery/links.ts`, `src/app/r/[id]/route.ts`) that records the click
  then routes to the cart page, the bargain widget (`/cart/<id>?focus=bargain#bargain`,
  `BargainWidget defaultOpen`), or the store checkout with the code applied
  (`/discount/<code>?redirect=/cart/<token>`). Email got a coupon band + primary
  checkout CTA + "name your price" secondary CTA; WhatsApp templates now carry
  three never-empty variables (name, AI body, offer line with both links), no
  fabricated "last chance" text, suffix-only opt-in button, env-overridable
  names/language (`WHATSAPP_TEMPLATE_REMINDER|FOLLOWUP|FINAL|LANG|BUTTON_BASE`).
  Scheduling: Vercel **Hobby** rejects `*/5` crons (deploy fails), so
  `.github/workflows/process-carts.yml` pings `/api/jobs/process-carts` every 5
  minutes with `Authorization: Bearer $JOB_SECRET` — the repo secret must match
  the Vercel env var or the sweep never runs. Deployed `bc355ec`; live redirects
  verified (cart → 302 /cart, bargain → 302 ?focus=bargain#bargain, checkout →
  302 `https://<store>/discount/<code>?redirect=%2Fcart%2F<token>`). Tests:
  104 suites / 1200 tests, lint/tsc/build green.
- `feat(conversation): shared human-like copy layer, honest recovery, brand
  voice, truthful delivery/analytics`. New `src/lib/conversation/` — one voice
  model (`voice.ts` personas/emoji/humour/length/assertiveness/language/
  banned+approved phrases), trusted-fact contract (`facts.ts`), deterministic
  validator (`validate.ts`), stable variants + quiet hours (`variety.ts`),
  versioned facts-only prompts (`prompts.ts`), and a generator that validates
  model output, retries once, then falls back to a fact-only template
  (`generate.ts`). Recovery now composes through it (`recovery.ts`), so the old
  hardcoded prompts/fallbacks that invented "bestsellers", "everyone's obsessed",
  "selling out nationwide" and "last chance" are gone (`generateEmailContent`/
  `generateWhatsAppContent` deleted; `EmailTemplates.abandoned` de-fabricated).
  Brand voice API `GET/PUT/DELETE /api/merchant/config` + Settings → "Brand
  voice" tab (persona, emoji, humour, length, tone, language, vocabulary,
  sign-off, quiet hours). Data integrity: store-scoped unique indexes
  (`RecoveredCart(storeId, shopifyOrderId)`, `BargainSession(storeId,
  purchasedOrderId)`), store-scoped Redis dedupe key, store-scoped refund
  lookup, `Message(step, variant, providerId, promptVersion)` with
  `@@unique(cartId, channel, step)` + claim-before-send idempotency (stale
  pending rows retried, failed sends retryable at the same step). Delivery is
  now truthful: send = `sent`, `delivered` only from provider receipts (WhatsApp
  status webhook + new signed Resend webhook `/api/webhooks/email`); analytics
  delivery rate/chart revenue/avg conversion time/store attribution fixed
  (`status='delivered'`, net revenue by `recoveredAt`, DISTINCT ON per cart,
  explicit `storeId`). New `/api/analytics/bargain` funnel (started →
  negotiated → offered → accepted → code → purchased). Migration
  `20261021170000_store_scoped_orders_and_merchant_voice` applied. Tests: new
  `src/lib/conversation/__tests__/*`, email-webhook signature tests,
  delivery-rate + events store-scope tests → 98 suites / 1156 tests, lint, tsc,
  build green.
- `fix(shopify): initialize App Bridge script and attach Bearer session tokens`.
  Root cause of the embedded-auth failures: the ID-token validator compared the
  token's `dest` claim (the SHOP origin, e.g. `https://shop.myshopify.com`)
  with our own app origin, so every valid token was rejected. Shopify's spec
  (docs "ID tokens") is `iss=https://{shop}.myshopify.com/admin`,
  `dest=https://{shop}.myshopify.com`, and the two hostnames must match — the
  validator now enforces that, plus `aud` against the client id, and takes an
  optional `expectedShop`. Client side: `shopify.idToken()` blocks for 60s when
  the admin never answers, so the lookup is bounded (4s bridge wait + 6s token
  timeout, 10s cache, in-flight dedupe) and every same-origin `/api` request
  carries `Authorization: Bearer <id token>` — dashboard pages use
  `shopifySessionFetch`, a global `fetch` patch covers plain `fetch()` calls.
  A 401 answered with `X-Shopify-Retry-Invalid-Session-Request` triggers one
  retry with a fresh token (Shopify's documented contract) and the API routes
  now set that header on their 401s. The App Bridge bundle additionally gets
  the shop and admin host as `shopify-shop` / `shopify-host` meta tags, so the
  runtime survives navigations that drop the query string. The install route
  keeps embedded failures inside the app frame (`/login?error=…`) instead of
  dropping the merchant on the static marketing site.
- `ad9b26df` fix(shopify): App Bridge now loads for SIGNED-IN merchants and the
  session token is always exchanged. Root cause: next-auth's `withAuth` returns
  `undefined` for an authorized request (it only returns a response when it
  redirects), so the middleware's `if (response)` branch — the one that
  forwards the embed request header — never ran for a logged-in merchant and
  the App Bridge runtime was missing from the app UI. The middleware now builds
  the response itself when `withAuth` returns nothing. Second fix: the
  session-token exchange only ran while logged out, so no token was ever sent
  once signed in; the bootstrap now exchanges it in every embedded context and
  the embed-auth route refuses to swap the session of a different account.
  Verified locally with a signed session cookie: embedded `/dashboard` has the
  CDN script + `shopify-api-key` meta, non-embedded `/dashboard` and the
  public site have neither. Deployed, live release `ad9b26d`.
- `4849605a` feat(shopify): App Bridge from the Shopify CDN + session-token auth
  (Partner Dashboard requirements). The CDN bundle aborts unless the tag is a
  plain blocking `<script>` on Shopify's CDN and unless `shopify-api-key` +
  `shop` config exist, so the script is now server-rendered into `<head>` for
  embedded requests only (`src/app/layout.tsx` + `src/middleware.ts`:
  `?shop=*.myshopify.com` → `x-shopify-embed` request header). Public routes
  moved into `src/app/(site)/` with `force-static` so the marketing site stays
  static; `/login` and `/setup` stay outside it (dynamic) so an embedded
  merchant can be signed in with `shopify.idToken()`. Auth redirects now keep
  `?shop`/`?host`. Session-token verification checks `iss`/`dest`/`aud`.
  Verified live: release `4849605`, `/api/health` `shopify.apiKeyFingerprint`
  `aa96ee963d36` (= public app `67beb1794fab10553102c134b63e1277`),
  `appBridgeReady: true`, embedded login HTML has the meta + CDN script,
  public pages have neither.
- `5e357075` fix(shopify): abandoned-checkouts endpoint. `fetchAbandonedCheckouts`
  was calling a nonexistent `.../abandoned_checkouts.json` (key
  `abandoned_checkouts`) → 404 every cart sweep. Now uses `checkouts.json` /
  `data.checkouts`; non-401 failures log a warning (401 = reconnect). Deployed,
  live release `5e35707`, health ok.
- `bf26374d` feat(bargain): (a) complaint parsing — a bare complaint number
  ("714 is too much") is no longer read as the shopper's bid (`extractPrice`,
  `analyzeIntent.priceComplaint`, demo route re-derives offer, prompt no-bid +
  professional-tone bullets); (b) `/demo` storefront parity — quick-offer chips,
  delivered ticks, verified product details + server-side real floor, real
  recommendation cards, and a real one-use discount code via `checkout-accept`
  when a Shopify store is connected (sample fallback otherwise). tsc/lint clean,
  bargain jest group 590 passed, production `next build` ok.
- `9bc8209e` fix(theme-extension): migrate bargain block schema
  `"templates": […]` → `"enabled_on": { "templates": […] }`; released public app
  version `cartgain-36`.
- `84bebbba` Overhaul unified pricing: universal message caps (email 3 / WhatsApp
  2), campaign limits (Free 1 / Growth 5 / Pro 15 / Enterprise ∞), automatic paid
  overage incl. cart overage; removed `/api/subscription/overage`; `shouldInvoice()`
  extracted. Live/verified.

## Open / watch items
- GraphQL-only Admin API is deployed and working (live release matches HEAD;
  fresh carts sync on `test4cg` via `shopifyGraphQL`). Still unverified
  merchant-side: a fresh four-scope install, `shopify app deploy` webhook
  delivery, and Shopify Billing subscribe/cancel on a development store.
- Recovery is consent-first and live consents now exist (3 WhatsApp / 2 email,
  2 reminders read). The checkout extension is released as `cartgain-38`+;
  the theme app embed must still be enabled in the theme editor before the
  storefront capture renders.
- The public opt-in endpoint verifies product title/link/image server-side to
  avoid branded spam/phishing, but it is still a public form with no email
  double-opt-in; per-IP/contact rate limits reduce abuse. Add confirmation mail
  if consent proof needs to be stronger for a compliance review.
- Campaign create/update validation only accepts `email`/`whatsapp`
  (`campaignChannelSchema`), and the recovery sender filters to implemented
  channels; a few legacy production rows still store `sms` selections, which
  are ignored everywhere they are read.
- Storefront invitations only replace the direct-chat drawer after a merchant
  publishes an experience (`experiencePublished` exists). Draft-only stores keep
  the prior behavior on purpose; the dashboard preview uses the draft and emits
  no telemetry.
- Experience analytics only count published storefronts. A design table can be
  empty while the session funnel has data (pre-experience sessions are grouped
  under `unknown` by design/personality); that is expected, not no data.
- WhatsApp inbound is unblocked: production `/api/health` now reports
  `checks.whatsapp.appSecret: true` with `verifyToken` and `configured` true
  (secret set in Vercel). Local `.env` WhatsApp credentials are still
  placeholders, not the live Meta token.
- BYO WABA discovery has no persisted per-store WABA id: it scans every WABA
  visible to the Meta token and auto-saves only when exactly one merchant number
  exists. Multiple numbers require a choice; a number already owned by another
  store returns a P2002 conflict. Embedded signup/per-store WABA binding is the
  next step if merchants' WABAs are not visible to the system-user token.
- Partner Dashboard "App Bridge from CDN" / "session tokens" checks are only
  confirmed by Shopify's scanner (it loads the app in the admin iframe); the
  code side is verified (script + meta served in `<head>`, token exchanged via
  `/api/shopify/embed-auth`), the dashboard verdict still has to be observed.
- `/demo` real code/details only engage when the signed-in merchant has a connected
  Shopify store; new-signup accounts get sample products + sample codes.
- The new `src/lib/bargain/character3d/*` modules are a pure frame/IK/state
  pipeline only; they are not wired to a renderer, animation loop, DOM
  measurement, or storefront widget. A real 3D shopkeeper still needs an
  integration pass and browser/manual acceptance.
