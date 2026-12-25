# TASK-142: Translate offers Portuguese, Brazilian included

**Status:** 🟢 DONE (2026-12-25)

## Context & Goal
Under the maintainer's post asking which language to add next to Translate, a reader asked for Brazilian Portuguese (pt-BR).
`ui/src/translate.ts` already lists `pt` in `LANGS` and `STOP`, and Mozilla's bucket has `pten` and `enpt`, but the
`radica-lang-pt` container was never published, so no release offers it. Tried on 2026-12-25 on the dev server with the real models:
- pt→en reads Brazilian text well enough ("Como faço pra mudar a foto do perfil?" → "How do I change the profile picture?").
- en→pt mixes Brazilian and European forms ("Você está usando o aplicativo no seu celular", but also "Estou a trabalhar
  nisso", "autocarro"). There is one Portuguese model, no pt-BR one, so the label stays **Português**.
- `detectLang` misses 8 of 15 everyday Brazilian sentences, so they would show no **Translate** button.

## Requirements
- `detectLang` recognises common Brazilian Portuguese ("vocês", "já", "tá", "tô", "né", "pra", "quem", "obrigada",
  "valeu", "parabéns"…) without misreading Italian, Spanish, French, German or English. Leave out words shared with them
  ("gente", "vai", "da", "do", "um", "mais", "como", "vamos", "legal").
- `ui/freenet-assets.json` pins the `pt` fingerprint (done by the script) and its container key once published.
- A browser set to `pt-BR` reads as `pt` (already so in `readerLang`; keep it covered by a test).
- Docs: `updates.ts`, guide, `CHANGELOG.md`, `README.md` where languages are named. Say plainly that translations into
  Portuguese may mix Brazilian and European forms.

## Out of scope
- Translating Radica's own interface: it is English only and has no string catalogue.
- Publishing: the maintainer's signing key and approval are needed. The PR stays a draft until `langs.pt` holds the key.

## Reality check (2026-12-25)
Still true, nothing shipped yet; no product decision open.
- `pt` is in `LANGS` and `STOP`; `ui/freenet-assets.json` has its fingerprint (working tree) but no `langs.pt`, so no
  release offers Portuguese. The language menus are built from `LANGS`/`availableLangs`: no UI wiring needed.
- `detectLang` missed 18 of 32 everyday Brazilian sentences in a throwaway check with the current list.
- `readerLang` does cut `pt-BR` to `pt`, but no test covers it.
- "né" is left out, against the requirement's example: it is French for "born" ("Mon fils est né" would no longer read as French).
- `docs/STACK.md` says no `langFingerprints` are pinned, so no language is offered at a custom domain: already false.

## Plan
- `ui/src/translate.ts`: append to `STOP.pt`, and nothing else:
  `vocês já tá tô pra quem obrigada valeu parabéns meu minha só até então estão tudo faço demais gostei pessoal boa quero`
  None is in another language's list. Same check with these: 26 of 32 recognised (was 14). Of 124 sentences in the other
  five languages, none reads as `pt` and one changes ("Un boa dans le jardin": `fr` → unclear), accepted for "Boa noite" / "Boa tarde".
- Tried and rejected: `né` (French), `são` ("São Paulo" in any language), `pelo`/`pela` (Spanish and Italian "pelo", "pela"),
  `oi` (English), `nao` (a name), `quando`, `nada`, `das` (already listed for other languages).
- Known limit: sentences made only of shared words ("A gente se vê amanhã", "Vamos ver se funciona") still show no **Translate**.
- No contract, wire-format or stored-data change. Moderation: no new content is created, published or shown; the 3 layers
  are untouched. No new `CONTEXT.md` term.
- Docs describe Portuguese as offered, which is true only once `langs.pt` is in: the PR stays a draft until then.

## Tasks
- [x] [core] core-1: `ui/src/translate.ts`: append the 22 words of the Plan to `STOP.pt`.
- [x] [ui] ui-1: `ui/src/updates.ts` entry (2026-12-25) and one sentence in the guide's **Translation** section (`ui/index.html`): Portuguese is available, Brazilian posts are recognised, translations into Portuguese may mix Brazilian and European forms.
- [x] [test] test-1: `ui/tests/translate.test.ts`: Brazilian sentences → `pt` ("Como faço pra mudar a foto do perfil?", "Quem quer testar comigo?", "Parabéns pelo trabalho!", "Obrigada pela ajuda", "Valeu demais, irmão"); not `pt`: "Mon fils est né" → `fr`, "Me gusta el pelo corto" → `es`, "Salvo per un pelo" → `it`, "We visited São Paulo" → `en`; `readerLang()` is `pt` with `navigator.language` `pt-BR` on the dev server page (`langPage`). after: core-1
- [x] [test] test-2: `CHANGELOG.md`; `README.md` (Post translation: languages `it es fr de pt`, mixed forms); `docs/STACK.md` (published languages, and the outdated `langFingerprints` line); `npm test`, `npm run build`. Leave the spec 🟡 while the maintainer step is open. after: core-1, ui-1

## Maintainer step (not an agent task)
Done 2026-12-25. Run `node ui/scripts/fetch-translation-models.mjs pt --publish` (in PowerShell `npm run freenet:lang -- pt --publish` loses the flag) with the signing key, put the printed contract key in `ui/freenet-assets.json`
under `langs.pt`, and check the script leaves the `pt` fingerprint unchanged. Then the PR can leave draft and the spec can close.
