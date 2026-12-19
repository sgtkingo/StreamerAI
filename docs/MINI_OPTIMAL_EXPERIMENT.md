# Mini B a kvantizace Optimal

Lokální experiment z 19. 12. 2026 na větvi `experiment/mini-b-optimal-quants`.
Výchozí stav `ba02734`. Produkční nastavení, směrování mezi modely a nasazení zůstávají beze změny.

## Jak číst výsledky

Windows, i7-13700H, RTX 4070 Laptop 8 GiB, llama.cpp b13368 CUDA, jeden server současně,
kontext 4 096 tokenů, vypnuté přemýšlení. Latence p50 / p95 v ms zahrnuje volání
lokálního serveru a vyhodnocení, první načtení vah proběhlo před měřením.
VRAM je nejvyšší pozorovaný přírůstek na GPU podle `nvidia-smi` při vzorkování
po 250 ms pro Mini a 350 ms pro Optimal. Část měření probíhala při kalibraci na CPU
a kontrolách projektu. Malé rozdíly v čase nejsou průkazné.

## Mini B • Qwen3.5 2B Q4_K_M

[Experimentální výběr](../apps/server/experiments/mini-source-b.ts) má jediný výstup pro přehrání,
ID vstupního souboru nebo `null`. Kód ověřuje epizodu, konflikty v metadatech,
ročník a příznaky bonusového obsahu. Sdílené `rankPlayableSources` respektuje
požadavky na přehrávání a posun, jazyky, pořadí poskytovatelů, rozlišení a hodnocení.
Model dostane pouze cílové názvy a očištěné názvy kandidátů, bez odkazů a interních ID.
Ke každému vrátí 0 pro neshodu, 1 pro shodu nebo 2 pro nejistotu. Rozhoduje první
potvrzená shoda v pořadí preferencí. Nejistota bez shody nevede k výběru.

Bez ukázek v promptu, teplota 0, nejvýše 96 výstupních tokenů, až 24 souborů po osmi.
Při chybném tvaru nebo neúplné odpovědi výběr končí chybou. Soubory vyřazené před
voláním LLM se do latence celé úlohy počítají. Kontrolní varianta používá stejné
předzpracování a pořadí, ale shodu určí rovností normalizovaného názvu s jedním
ze zadaných názvů, s volitelným anglickým členem a rokem.

| Varianta | Jednotlivě / 20 | Dávky / 10 | Preference / 12 | Obtížné / 12 | Obráceně / 30 | Překlady / 12 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Původní 2B](INFERENCE.md) | 12 | 3 | – | – | – | – |
| První Mini B | 19 | 10 | 12 | 9 | 28 | – |
| Přesná shoda bez LLM | 19 | 10 | 12 | 12 | 28 | 4 |
| Po zpřísnění názvů | 19 | 10 | 12 | 12 | 28 | 4 |
| Mini B s ověřením pořadí | 19 | 10 | 12 | 12 | 28 | 0 |

První průchod je původní zero-shot měření. Další verze stále nepoužívají ukázky,
ale reagují na pozorované chyby. Výsledky po úpravách jsou opakování na známých
případech. Původních 20 jednotlivých výběrů a 10 dávek zůstalo beze změny.
Preference pokrývají jazyky, titulky, přehratelnost, poskytovatele a hlasy.
Obrácené pořadí znovu používá původních 30 případů, a proto ho nepřičítáme k velikosti sady.

- **Rychlost.** Finální Mini potřeboval 187 / 304 ms na jednotlivý případ a 284 / 532 ms
  na dávku při 1 481 MiB VRAM. Původní 2B měl mediány 1 183 a 3 786 ms, v sedmi dávkách
  nedokončil výstup. Nový výběr dokončil všechny odpovědi. Přesná shoda bez LLM měla
  medián pod 1 ms na obou sadách.
- **Chyby.** U Černobylu chybí vazba mezi „Chernobyl“ a „Cernobyl“. Po obrácení seznamu
  se u Heat mění i pořadí dvou jinak stejně hodnocených 1080p souborů. Test trvá na
  konkrétním ID. Zvukové stopy nebyly v těchto dvou souborech zadané jako metadata.
- **Odolnost.** První verze přijala dva delší názvy a jeden soubor s instrukcí v názvu.
  Přísnější kontrola odmítá delší frázi obsahující samotný cílový název. Může odmítnout
  i legitimní variantu s neznámou příponou. Šest z 12 obtížných úloh pak vyřešila pravidla
  bez volání modelu.
- **Překlady.** Osm dvojic obsahuje správný překlad bez předaného alternativního názvu,
  ve čtyřech správný soubor chybí. Před kontrolou pořadí model zvolil první soubor
  v 11 z 12 případů, sedmkrát nesprávně. Po otočení dvojic zvolil první soubor vždy a dosáhl 4/12.
  Finální verze proto při kladném označení neznámého názvu posune kandidáty o jednu
  pozici a vyžaduje potvrzení stejného ID. Osamocená neznámá shoda zůstává nejistá.
  Výsledkem je 11 nejistých odpovědí a jedna chybná neshoda, medián 519 ms.
  Žádný soubor se nevybral. Nejistotu hodnotíme jako neúspěch i tam, kde soubor chybí.

Doplňková diagnostika dodala ručně známý druhý název pro 12 překladů a Černobyl.
Přesná shoda vyřešila 13/13. Mini získal 9/13, třikrát vrátil nejistotu a jednou
zaměnil Zelenou míli za Zelenou kartu. Kontrola pořadí tedy sama o sobě nezaručuje
správný výběr. Tato diagnostika předpokládá správná metadata, nejde o další nezávislé příklady.

## Optimal • Qwen3.5 4B

Použili jsme [stávající benchmark](../apps/server/tests/benchmark.ts), stejné ID
`qwen3.5-4b`, politiku `compact` a shodný otisk validačních sad. Filtry hodnotí
`parseDiscoveryFilters` při teplotě 0. Sloupec „S pravidly“ přehrává také rozhodování
aplikace, kdy stačí regulární výrazy. „Podle popisu“ počítá správný titul na prvním místě
ze 30 popisů. Bez Wikipedie a katalogu lze srovnat přímo výstup modelu.

Konverzace mají devět samostatných pokračování se stejnou pevnou historií pro každou variantu,
po třech v češtině, angličtině a němčině. Pokrývají odkazy na pořadí předchozích návrhů,
opravy roku nebo typu díla a žádosti o pokračování. Zprávy a schéma připravil
`LiveContentCoordinator.discoverProposed`. Hodnotí se první kandidát z `parseAgentPlan`,
včetně typu a výslovně požadovaného roku, před dotazem na externí služby.
Pro obě generativní úlohy platí limit 512 tokenů a produkční teplota 0,2 bez pevného seedu.
Jeden průchod každou variantou stačí pro orientaci. Rozdíl jediného výsledku může způsobit vzorkování.

| Varianta | Filtry / 50 | S pravidly / 50 | Podle popisu / 30 | Z toho na odložené sadě / 10 | Nedokončeno / 30 | Konverzace / 9 | VRAM MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Q4_K_M | 47 | 46 | 9 | 2 | 0 | 5 | 3 009 |
| UD-Q4_K_XL | 47 | 46 | 8 | 2 | 1 | 5 | 3 191 |
| Q6_K | 48 | 47 | 9 | 3 | 2 | 5 | 3 759 |
| Q8_0 | 48 | 47 | 10 | 3 | 4 | 5 | 4 671 |
| Vlastní Q4_K_M | 48 | 47 | 8 | 2 | 2 | 5 | 2 979 |

| Varianta | Filtry p50 / p95 | Popisy p50 / p95 | Popisy tok/s | Konverzace p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| Q4_K_M | 589 / 673 | 6 165 / 7 659 | 63,4 | 2 900 / 5 032 |
| UD-Q4_K_XL | 584 / 663 | 6 670 / 8 173 | 58,4 | 3 849 / 5 631 |
| Q6_K | 713 / 843 | 6 754 / 9 902 | 46,0 | 3 147 / 5 736 |
| Q8_0 | 840 / 944 | 9 503 / 11 512 | 36,7 | 3 897 / 6 121 |
| Vlastní Q4_K_M | 568 / 657 | 5 162 / 7 534 | 59,9 | 2 603 / 3 763 |

Rychlost v tok/s vychází z vykázaných výstupních tokenů a celkového času úlohy.
Nedokončené odpovědi se počítají jako chyby. Na odložené části filtrů skončily
všechny varianty na 19/20, s pravidly na 18/20. Rozdíl ve filtrech tvoří pouze dotaz
„kreslený film pro děti“ z vývojové části. Q8_0 v porovnání s kontrolou našel navíc
Arrival a Michael, ale ztratil Up. Vyžadoval o 1 662 MiB více VRAM a medián pro popis
prodloužil o 3 338 ms.

Všechny varianty chybovaly ve stejných čtyřech konverzacích. Šlo o výběr prostředního
a prvního návrhu, změnu roku filmu Titanic a český dotaz na pokračování prvního filmu
o Harrym Potterovi. Kratší odezva vlastní Q4 u popisů souvisí i s délkou odpovědí,
rychlost v tokenech za sekundu základní Q4 nepřekonala.

## Doporučení

Ponechat Q4_K_M a odložit směrování mezi modely. Pro soubory nejdřív doplnit z katalogu
ověřené alternativní názvy. Před nasazením Mini požadovat přínos proti přesné shodě
na nových případech se záměnami a chybějícím správným souborem. Samostatně měřit chybný
výběr i četnost odmítnutí. U konverzací otestovat převod odkazů typu „ten prostřední“
na konkrétní předchozí titul v kódu.

### Původ vah a opakování

[GGUF Unsloth](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523),
revize `e87f176479d0855a907a41277aca2f8ee7a09523`. Kontrolní Q4_K_M je dosavadní soubor
z [lokálního serveru](INFERENCE.md). U stažených variant a BF16 jsme ověřili SHA-256.
Vlastní Q4_K_M vznikl post-tréninkovou kvantizací (PTQ) z BF16.
[Generátor](../apps/server/experiments/optimal-calibration.ts) sestaví 24 syntetických scénářů
z osmi filmových žánrů ve třech jazycích, bez použití validačních dotazů nebo historie uživatelů.
Jde o malý vzorek s opakujícím se formátem a bez seriálových dialogů. Neproběhlo QAT ani trénování adaptérů.

Z kořene repozitáře, s nástroji llama.cpp b13368 a cestami upravenými podle instalace,
lze připravit matici a spustit stávající benchmark pro libovolný soubor `model.gguf`.

```powershell
New-Item -ItemType Directory -Force .tools/roles
node apps/server/node_modules/tsx/dist/cli.mjs apps/server/experiments/optimal-calibration.ts .tools/roles/calibration.txt
llama-imatrix -t 4 -tb 4 --chunks 20 -c 512 -ngl 0 --no-ppl --process-output -m BF16.gguf -f .tools/roles/calibration.txt -o domain.imatrix.gguf
llama-quantize --imatrix domain.imatrix.gguf BF16.gguf model.gguf Q4_K_M 4
pnpm benchmark --engine cuda --server ./llama-server.exe --gguf ./model.gguf --model qwen3.5-4b --suites filters,recall --out .tools/roles/result.json
```

Generátor chrání existující soubor před přepsáním. Dva běhy vytvořily totožný korpus.
Kvantizátor načetl 249 záznamů matice z 20 bloků po 512 tokenech. Při výpočtu statistik
hlásil `llama-imatrix` chybějící předchozí tenzor pro Q, K, V a výstup pozornosti v `blk.3`.
Výsledný GGUF má 2 708 812 768 bajtů a SHA-256
`b37a47b6d6fb2f1e6a7de74e823f40303fcf8567b62ba9919b934c02fbaaeb70`.
Srovnáváme celé varianty vah. Bez dalšího identického převodu BF16 bez matice
nelze případný rozdíl připsat samotné kalibraci.

Nové testy a surové výsledky jsou lokální v ignorované složce `.tools/roles/`.
`mini.mts` spouští výběr přes CUDA nebo přes pravidla, `guards.mts` ověřuje chybové stavy
a `dialog.mts` měří pokračování konverzací. V čistém klonu jsou dostupné původní
[validační příklady](../apps/server/tests/harness-eval-cases.ts) a benchmark pro filtry a popisy.

## Navazující experiment s historií konverzace

Základem pro porovnání byl commit `58f95f2`. Použili jsme znovu Qwen3.5 4B Q4_K_M
na CUDA, kontext 4 096, limit výstupu 512 tokenů a teplotu 0,2. Váhy se nezměnily.
[Konverzační harness](../apps/server/src/services/discovery-follow-up.ts) spojuje
odkazy na pořadí s poslední odpovědí a zohledňuje pořadí skutečně zobrazených karet.
Při jednoznačném výběru se známým druhem titulu ověřuje přímo v katalogu
název, druh, rok a uložené ID.
Při opravě roku nebo záměně filmu za seriál kontroluje i nové podmínky.
Pro pokračování předá modelu název a známý rok výchozího filmu a vyžádá jediný návrh.
Nejednoznačné odkazy, srovnání nebo odmítnutí ponechá běžnému konverzačnímu dotazu.

### Původních devět dotazů v češtině, angličtině a němčině

V této sadě má předchozí odpověď jen názvy, stejně jako ve starší historii.
Všech devět případů proto volá model. Hodnotíme první návrh, druh titulu a rok,
pokud ho divák zadal. Časy měří generování a vyhodnocení na už načteném modelu.
Nezahrnují vyhledávání v katalogu ani kontrolu přehrávání.

| Běh | Správně | Medián | p95 |
| --- | ---: | ---: | ---: |
| Původní harness | 5/9 | 3 313 ms | 5 086 ms |
| Upravený, běh 1 | 9/9 | 1 514 ms | 3 391 ms |
| Upravený, běh 2 | 9/9 | 1 596 ms | 2 294 ms |
| Upravený, běh 3 | 9/9 | 1 781 ms | 2 073 ms |
| Kontrola přes `discover`, běh 1 | 9/9 | 1 830 ms | 2 558 ms |
| Kontrola přes `discover`, běh 2 | 9/9 | 1 750 ms | 2 550 ms |

První tři běhy po úpravě zachytily požadavek při sestavení návrhu. Obě kontroly
ověřily i volbu postupu vyhledávání. Opakování ověřují stabilitu na
devíti známých případech použitých při vývoji. Nezvyšují počet nezávislých příkladů.

### Nové případy a hranice řešení

- V dalších 12 scénářích měl samotný model při prvním pokusu 9/12. Zaměnil
  Zoolander za Zoolander 2, změnil rok seriálu Dark a přeskočil druhý Jurský park.
- Po přímém výběru známých titulů prošlo přes `discover` **11/12** se simulovaným
  katalogem. Všech devět výběrů a oprav prošlo bez generování, včetně sloučení
  rychlých výsledků s podrobnými. Ze tří pokračování model vyřešil dvě.
  V posledním běhu jsme u čtyř přímých výběrů předřadili shodně pojmenovanou
  položku s jiným ID. Všechny čtyři výběry zachovaly správné ID. Přímé výběry
  trvaly 1–26 ms a pokračování 2 144–2 155 ms.
  Rychlost ani úplnost živého katalogu se tímto testem neměří.
- Na šesti dalších filmových sériích použitých až po výběru instrukce model určil
  správný název a rok v **5/6** případů. Po filmu Batman začíná navrhl Temný rytíř povstal.
  V obou chybných případech přeskočil druhý film. Ověření názvu a roku v katalogu
  samo o sobě nepotvrdí pořadí dílů. K tomu budou potřeba data o filmové sérii.

### Doba nečinnosti

Test skutečného procesu llama.cpp prodloužil limit z 1 na 15 minut. Po 62 sekundách
byl proces stále načtený. Po zkrácení zpět na minutu se ukončil a podle
`nvidia-smi` se uvolnilo 3 001 MiB VRAM. Jednoduchá kontrola připravenosti
trvala 3 289 ms při startu a 125 ms na stejném načteném procesu. Jde o jedinou
dvojici měření.

Lokální Ollama s `qwen3.5:4b` hlásila v `/api/ps` po kontrole připravenosti
zbývajících 900 sekund a po následujícím dotazu s minutovým limitem 60 sekund.
Při načtení hlásila 2 993 MiB VRAM. Po 63 sekundách už model v seznamu nebyl.
Nastavení popisuje [příručka](INFERENCE.md#jak-dlouho-zůstane-model-v-paměti).

Lokální měření zůstávají v ignorovaném adresáři `.tools/roles/`. Pro porovnání
slouží `dialog.mts`, `public.mts`, `order.mts hold1`, `idle.mts` a `ollama-idle.mts`. Testy chování
serveru a webu jsou v ignorovaných adresářích `apps/server/tests/tmp/` a `apps/web/tmp/`.
