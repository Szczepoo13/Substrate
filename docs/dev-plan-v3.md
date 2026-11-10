# Substrate Mandate Hook: plan developmentu v3 (tempo Claude Code, pełny zakres + Reactive)
**Zgodny z `Substrate-design-doc-v3.8.md` (design hooka zamrożony). Start: niedziela 1 listopada 2026. Wysyłka: oficjalnie 3 grudnia, 11:59pm PST (wewnętrznie celujemy w 29.11). Wszystkie terminy: `docs/DEADLINES.md`.**

> **Zakres jest stały, nic nie wypada:** 1 + 2 + 3 + 4 + 6 + 7 + **8 (Reactive)**. Testnet to Unichain Sepolia, a NAV przychodzi z Ethereum Sepolia przez Reactive.
>
> **Kod pisze Claude Code, Ty jesteś architektem i recenzentem.** Godziny poniżej to Twój czas: zlecanie, uruchamianie, czytanie kodu i debugowanie. Nie liczymy w nich pisania kodu.

---

## 1. Budżet czasu

| | h |
|---|---|
| Kroki 0–16 (tempo Claude Code) | **76** |
| Bufor (4h po tyg. 2, 4h po tyg. 3) | **8** |
| **Razem Core** | **84** |
| Polish (stage mode, certyfikat) | +3 |

Wychodzi **~3h dziennie przez 29 dni**. Daty kontrolne zostają takie jak w planie ręcznym (13.11, 22.11, 24.11). Jeśli skończysz wcześniej, różnica idzie na spokojne nagranie wideo i polish, a nie na nowe funkcje.

**Gdzie AI przyspiesza, a gdzie nie:**

| Szybko z AI (×3–4) | Wolno mimo AI (×1,3–1,6) |
|---|---|
| scaffolding, Makefile, skrypty | debugowanie v4 (rozliczanie delt, `CurrencyNotSettled`, flagi i salt hooka, `WrappedError`) |
| web, komponenty, wykresy | precyzja: off-by-one na tickach, Q32.32, zaokrąglenia |
| adherence, CLI, replay, README | czytanie kodu i sprawdzanie, czy testy naprawdę coś sprawdzają |
| pierwsze wersje kontraktów i testów | testnety, faucety, weryfikacja, asynchroniczne callbacki Reactive |
| | próby demo i nagranie wideo |

---

## 2. Jak pracować z Claude Code (najważniejsza sekcja)

**Ustawienie repo (krok 0):**
- Wrzuć do repo `docs/design-v3.8.md` i `docs/dev-plan-v3.md`.
- Stwórz `CLAUDE.md` z czterema rzeczami:
  - "Source of truth: docs/design-v3.8.md. Read the implementation prompt at the top."
  - Komendy: `forge test`, `forge fmt --check`, `pnpm -r build`, `make demo`.
  - Zasady: test-first, nie osłabiaj testów, nie zmieniaj designu, znalezione problemy wpisuj do `docs/KNOWN_LIMITATIONS.md`.
  - Pułapki z sekcji 3 promptu implementacyjnego.

**Rytm pracy na każdy krok:**
1. **Jedna sesja (albo jeden wątek) na krok.** Prompt: *"Do step N from docs/dev-plan-v3.md. Start with tests. Stop when 'Gotowe gdy' is met and show me the diff summary."* Mniej kontekstu oznacza mniej halucynacji.
2. **Najpierw testy, potem kod.** Przeczytaj testy *zanim* AI napisze implementację. To 10 minut, które oszczędza godziny.
3. **Recenzja** według punktów "Sprawdź ręcznie" w tabeli (sekcja 3).
4. **Commit** dopiero po zielonym `forge test` i Twojej recenzji.

**Czerwone flagi w kodzie od AI** (szukaj ich w każdym diffie):
- zmienione albo usunięte asercje w istniejących testach;
- `vm.assume` lub `bound`, które wycinają akurat trudne przypadki;
- `try/catch` połykające błędy bez emitowania eventu;
- magiczne stałe zamiast pól z `Mandate`;
- `unchecked` w matematyce na tickach i EMA;
- importowanie `PoolManager.sol` zamiast interfejsu;
- testy, które przechodzą bez forka, choć powinny go wymagać;
- "TODO" albo funkcja-stub w ścieżce Core.

**Gdy AI kręci się w kółko** (3 próby bez postępu):
- zatrzymaj sesję;
- poproś o minimalny test, który odtwarza błąd;
- zacznij nową sesję z samym tym testem i fragmentem specyfikacji.

---

## 3. Kolejność budowy

| # | Krok | Co dokładnie | Gotowe gdy | Sprawdź ręcznie | h |
|---|---|---|---|---|---|
| 0 | Setup | monorepo, v4-template, OZ, `.env.example`, Makefile, **`CLAUDE.md`** | `forge build` + `pnpm -r build` przechodzą | wersje solc, OZ i uniswap-hooks; `.env` w `.gitignore` | 1 |
| 1 | **Spike dnia 0** | (a) dekodowanie `WrappedError`, (b) kanoniczny PoolManager na forku z chain id 1 + init sUSDe/USDe, (c) currency0 = USDe, cena = 1/NAV, (d) kontrola bloków (`evm_mine`, automine off, pauza arbitrażu) | 4 mini-testy zielone, `docs/spike.md` | że fork **naprawdę** używa `0x0000…4444c5`, a nie lokalnego deploya; znak ticka przy dyskoncie | 4 |
| 2 | Testy nagłówkowe | czerwone szkielety: `test_SameBlockPush`, `test_DragWithCoverage`, `test_OneSidedRejected`, `test_OwnerExitAlways`, `test_ShadowExecutes`, I1–I6 | kompilują się, failują | każdy test ma asercję zgodną z A8 (przeczytaj wszystkie) | 1 |
| 3 | `LocalEma` + prevClose | Q32.32, τ = 600s, kotwica w paśmie, limit ruchu, `prevCloseEff`, lazy view, zapis tylko przy 1. swapie w bloku | testy + fuzz dt | rzutowania int256 i znak; `dt = 0`; ogromne `dt`; zgodność lazy view z zapisem | 2 |
| 4 | `INavOracle` + `NavOracle` + `MandateLib` | interfejs od początku; update() dla każdego, limit wzrostu w czasie, `maxOracleAge`; `toPoolTicks()` dla obu kolejności tokenów | testy + test donacji | limit liczony od `elapsed`, a nie od liczby wywołań; zaokrąglenia ticków na zewnątrz | 3 |
| 5 | **Hook** | wszystkie checki A5.3–A5.6, ratio **po operacji (± liquidityDelta)**, ENFORCE/SHADOW | testy hooka zielone | **czytasz cały plik.** Kolejność checków; SHADOW pomija tylko checki mandatu; `beforeSwap` bez revertu; `OWNER_EXIT` nigdy dla add; containment używa min/max z tick, EMA i NAV | 10 |
| 6 | **Vault** | klon, deposit bez hooka, `setActive`, `rebaseBase`, `needsRebase()`, `withdraw(bps)`, `migrateTo`, `setAllocator`, dekodowanie WrappedError | testy vaulta zielone | rozliczenie delt w `unlockCallback` (settle/take); `OWNER_EXIT` ustawiany **tylko** w `withdraw`; `_disableInitializers()`; `nonReentrant` na `migrateTo` | 7 |
| 7 | Factory + deploy + SwapHelper | allowlista kuratorów, ENFORCE + bliźniak SHADOW, `createVault`, `isVault`, minowanie saltu (nie `0x91…`), mapa PoolManager per chain | `make deploy` na forku | dwa różne adresy hooka → dwa różne PoolId; flagi w adresie zgodne z `getHookPermissions` | 3 |
| 8 | Testy celowane + inwarianty | wszystkie z A8 + `test_CloneOfOtherImplRejected`, `test_RatioUsesPostDelta`, `test_RebaseWithExistingActive`, `test_OwnerExitWithStaleOracle`; I1–I6 (handler-based), fuzz, gas report | `forge test` zielony | handler inwariantów wywołuje **wszystkie** akcje, w tym ataki; liczba runów fuzz ≥ 256; nic nie jest `skip` | 7 |
| 9 | Scenariusze | bot arbitrażowy, rogue push, 3 alokatory, oś czasu money shotu (push w N, plan w N+1), `reactive-sim.ts` | `make demo` end-to-end | push i plan są w **różnych blokach**; arbitraż naprawdę wstrzymany na 1 blok | 4 |
| 10 | Adherence + backtest blokad | KPI, settled markout, measured $ blocked, `LogSource` live/json, CLI; backtest na historii sUSDe/USDe + NAV; założenia modeli | CLI drukuje leaderboard i $; `make backtest` daje tabelę | $ blocked liczone z **realnych delt**, nie z modelu; backtest używa tych samych parametrów co mandat | 6 |
| 11 | Web | wykres ceny + pasmo + EMA, verdict card, licznik $, receipty, leaderboard, migrate, tryb replay, panel Reactive | demo klikalne na localhoście | brak klucza LLM w bundlu (`grep` w `dist/`); liczby zgodne z CLI | 6 |
| 12 | Agent | endpoint Node, walidacja `Plan`, prompt, injection, tryb replay z fixture'ami, opcjonalnie live; scena ~45 s | AI alokator działa w scenariuszu | agent nie ma żadnych uprawnień poza `setActive`; replay deterministyczny | 5 |
| 13 | Testnet | mocki na Unichain Sepolii + mock ERC-4626 na Sepolii, re-mine saltu, deploy, verify, smoke test | adresy zweryfikowane, w README | PoolManager z mapy dla chain id 1301; kod źródłowy zweryfikowany w eksploratorze | 4 |
| 14 | Public replay | `make replay-export`, statyczny build, Vercel | link działa bez node'a | otwiera się w trybie incognito, na telefonie | 2 |
| 15 | Wysyłka | README (architektura, uruchomienie, ograniczenia, backtest, gaz, założenia, Reactive), `lp-interface.md`, `KNOWN_LIMITATIONS.md`, `security-self-assessment.md`, wideo 5 min, formularz | zgłoszone | przeczytaj README jako jury: czy w 2 minuty wiadomo, co robi hook i jak to uruchomić | 4 |
| 16 | **Reactive** | (a) kurs startowy + demo z repo, (b) `NavBeacon`, (c) `ReactiveNavOracle` (INavOracle, growth cap, monotoniczne ts, proxy + `rvm_id`), (d) `RebaseTrigger`, (e) `SubstrateReactive` (subskrypcje, debounce), (f) deploy + finansowanie, (g) e2e na testnecie z hashami, `test_ReactiveReceiverAuth` | oba przepływy przeszły na testnecie | adresy proxy i chain id z **aktualnych** docs, a nie z pamięci AI; receiver sprawdza i proxy, i `rvm_id` | 7 |

**Razem: 76h.**

---

## 4. Harmonogram

| Tydzień | Daty | Kroki | h |
|---|---|---|---|
| **W0** | nd 1.11 | 0, 1 (spike) | 5 |
| **W1** | 2–8.11 | 2, 3, 4, 5 | 16 |
| **W2** | 9–15.11 | 6, 7, 8, backtest z kroku 10 (2h) + **bufor 4h** | 23 |
| **W3** | 16–22.11 | 9, reszta 10, 12, pierwsza połowa 11, kurs Reactive (16a, 1h) + **bufor 4h** | 21 |
| **W4** | 23–29.11 | druga połowa 11, 13, reszta 16, 14, 15 + polish | 19 (+3) |

**Twarde daty:**
- **pt 13.11:** vault zielony. Jeśli nie, bufor idzie od razu.
- **nd 22.11:** `make demo` przechodzi cały scenariusz B2 na forku, z `reactive-sim`.
- **wt 24.11:** zamrożenie kodu hooka, vaulta, factory i wyroczni. Kontrakty Reactive wolno zmieniać do 26.11.
- **czw 26.11:** oba przepływy Reactive przeszły na testnecie, hashe zapisane.
- **pt 27.11:** testnet zweryfikowany, link replay działa.
- **sb 28.11:** nagranie wideo. **nd 29.11:** wewnętrzna wysyłka (gotowe do zgłoszenia).

**Oficjalne terminy Atrium (PST):**
- **pn 16.11:** proposal projektu (formularz z maila).
- **pn 23.11, 11:59pm:** 1. progress update (u nas wt 24.11, 08:59).
- **pn 30.11, 11:59pm:** 2. progress update (u nas wt 1.12, 08:59).
- **czw 3.12, 11:59pm:** **ostateczne zgłoszenie** (u nas pt 4.12, 08:59).
- 4–10.12: ocenianie. **pt 11.12, 9am PST (18:00 u nas):** Demo Day.

Dni 30.11–3.12 to bufor, a nie miejsce na nowe funkcje.

**Jeśli idziesz szybciej niż plan:** nie przesuwaj dat wcześniej. Wolny czas przeznacz kolejno na: dłuższą recenzję hooka i vaulta, więcej runów fuzz, próby demo, polish.

---

## 5. Gdy jest poślizg (bez cięcia funkcji)

Kolejność ratunkowa. Każdy punkt zostawia funkcję, upraszcza tylko wykonanie:
1. Polish wypada (stage mode, certyfikat).
2. Web: leaderboard jako tabela, jeden wykres, panel Reactive jako lista linków do eksploratora.
3. Agent: tylko tryb replay na demo, live call jako przycisk "spróbuj" po demo.
4. Reactive: debounce jako prosty minimalny odstęp bloków.
5. Backtest: jedno okno historyczne (ostatnie 90 dni).
6. Testnet: smoke test zamiast pełnego scenariusza.
7. Replay: odtwarzanie krok po kroku zamiast animacji.

**Nigdy nie upraszczaj:** checków hooka, ratio po operacji, inwariantów I1–I6, dekodowania odrzuceń, $ blocked z realnych delt, bliźniaka SHADOW ani autoryzacji receiverów Reactive.

---

## 6. Koszty do dnia demo

| Pozycja | Koszt |
|---|---|
| Subskrypcja Claude z Claude Code (jeśli już masz, $0 dodatkowo) | wg planu |
| RPC do forka + archive do backtestu (darmowy plan) | $0 |
| Gas na Sepolii i Unichain Sepolii, tokeny Reactive (faucety) | $0 |
| API LLM dla agenta w demo (prompt + nagrania fixture'ów) | $5–25 |
| Vercel, klucz eksploratora | $0 |
| Domena (opcjonalnie) | $0–15 |
| **Razem poza subskrypcją** | **~$5–40** |

Po hackathonie: audyt przez UFSF (dotacja do 100%).

---

## 7. Checklista dnia 0 (dziś)

- [ ] `foundryup`, Node 24, `corepack enable pnpm`, Claude Code zainstalowany
- [ ] Klucz RPC mainnetu z dostępem archive w `.env`
- [ ] Klucz API LLM w `.env` (tylko `apps/agent-server`)
- [ ] Klucz eksploratora, adres testnetowy, ETH z faucetów na Sepolię i Unichain Sepolię
- [ ] Discord UHI11: deadline (data + godzina + strefa), wymagania zgłoszenia, lista tracków sponsorów
- [ ] Telegram Reactive: czego jury oczekuje jako dowodu
- [ ] Repo + `docs/` + `CLAUDE.md` (sekcja 2)
- [ ] Pierwsza sesja Claude Code: *"Read the implementation prompt at the top of docs/design-v3.8.md, then do steps 0 and 1 from docs/dev-plan-v3.md."*
- [ ] Spike: 4 mini-testy. Jeśli któryś pada, to jest dziś problem nr 1.
- [ ] `cov.py` dla pasma 40 bps → potwierdź r = 12

---

## 8. Po wysyłce (Part C)

1. **Grudzień:** zgłoszenie do UFSF (cohort, deadline 7. dnia miesiąca), samoocena wg Uniswap v4 Security Framework.
2. **Po skanie UFSF:** mainnet z limitami `maxLpValue`, etykieta "experimental", adres nie `0x91…` → automatyczny routing. Wariant L2: pula na Unichain, NAV z Ethereum przez Reactive.
3. **Ten sam tydzień:** issue w Uniswap `hooklist`, HookRank, Atrium Hook Directory; pytanie o Hook Product Accelerator.
4. **Równolegle:** `@substrate/mandate-sdk`, onboarding przez shadow mode, cel: 3 LOI do dnia 60.
