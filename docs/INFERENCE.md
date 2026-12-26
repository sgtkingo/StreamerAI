# StreamerAI Inference a srovnání lokálních modelů

Pro nový server s 8 GiB VRAM doporučujeme začít s **Qwen3.5 4B Q4_K_M na CUDA**.
Pro fungující instalaci Ollamy má smysl ponechat současný model, pokud má
přednost úspěšnost vybavení názvu filmu. Výsledky níže jsou z jednoho stroje.
Volba patří správci domácnosti. Aplikace sama nemigruje existující modely.

## Automatické nastavení

V **Configuration → Agent** zobrazí **Discover** hardware serveru a dostupné
modely. **Auto** je také v průvodci. Před instalací služby nebo stažením modelu
se zobrazí seznam chybějících souborů a celková velikost stahování. U Ollamy
jde o odhad. U vlastních modelů nemusí být velikost známá. **Allow download**
povolí jen zobrazené kroky. Další stahování, například při přechodu na Ollamu,
vyžaduje nový souhlas. **Decline** nebo Esc úlohu zastaví. Bez odpovědi se
automatické nastavení po pěti minutách čekání zruší.

Pokud už jsou soubory na serveru, **Auto** rovnou ověří odpověď a nastaví
kontext 4 096 tokenů s vypnutým přemýšlením. Zavření stránky schválené
stahování nepřeruší. Úlohu lze zrušit pomocí **Cancel setup**.

| Rodina | llama.cpp Q4_K_M | Ollama | Kdy ji Auto zvolí |
| --- | --- | --- | --- |
| Large | Qwen3 8B | `qwen3:8b` | Od 7 168 MiB volné VRAM a 8 192 MiB RAM |
| Optimal | Qwen3.5 4B | `qwen3.5:4b` | Od 4 096 MiB volné VRAM, případně na CPU od 8 000 MiB RAM |
| Mini | Qwen3.5 2B | `qwen3.5:2b` | 2 560 až 4 095 MiB volné VRAM nebo menší server bez použitelné GPU |

Auto nejdřív zkusí vestavěný llama.cpp. Pokud ověření selže, zkontroluje
Ollamu na `127.0.0.1:11434`. Na Windows a Linuxu x64 může stáhnout vlastní
přenosnou kopii do datové složky serveru. Archiv se ověřuje pomocí SHA-256.
Spustí místní službu, doplní model a vyzkouší odpověď. Poslední možností
je už nastavený a funkční **Custom**. Výběrem konkrétního poskytovatele
a rodiny přes **Download & activate** přechod na jiného poskytovatele vypnete.

Po dokončení **Auto** je v závorkách vidět vybraný poskytovatel i rodina
modelu. Přes **Settings** je můžete změnit ručně. Tím se také skryjí
výsledky posledního **Discover**.

**Harness → Using our harness** ve společném nastavení ovládá pravidla pro všechny poskytovatele.
Po vypnutí model dostane zprávu, stručnou historii a povinný formát odpovědi.
Kontrola katalogu zůstává aktivní. Vyhledávání na Wikipedii, automatické
doplňování výsledků i volba zdroje pomocí AI se vypnou. Po opětovném zapnutí
se zachovají předchozí volby. **Harness → Restore defaults**
zapne i původní volby pro vyhledávání a přehrávání.

### Měření z 20. prosince 2026

Offline validační sada používala llama.cpp b13368 a kvantizaci Q4_K_M.
Časy jsou v milisekundách a nezahrnují ověřování katalogu ani Wikipedii.

| Model a GPU | Úloha | Úspěch | Medián | p95 |
| --- | --- | ---: | ---: | ---: |
| Large, RTX 4090 | Filtry | 43/50 | 243 | 280 |
| Large, RTX 4090 | Jednotlivé zdroje | 20/20 | 659 | 1 276 |
| Large, RTX 4090 | Dávky zdrojů | 10/10 | 2 754 | 2 980 |
| Large, RTX 4090 | Titul podle popisu před úpravou | 5/30 | 3 110 | 3 570 |
| Large, RTX 4090 | Titul podle popisu po úpravě | 10/30 | 1 088 | 1 810 |
| Mini, RTX 4070 Laptop | Jednotlivé zdroje | 19/20 | 179 | 289 |
| Mini, RTX 4070 Laptop | Dávky zdrojů | 10/10 | 251 | 462 |

Nárůst obsazené VRAM dosáhl 5 595 MiB u Large a 1 481 MiB u Mini.
První odpověď po načtení trvala 3 159 a 3 251 ms. U Large se na oddělené
části sady podařilo určit 4 z 10 titulů oproti původním 2 z 10.
Rozpoznávání děje proto stále potřebuje další zdroje informací.
Rychlosti obou modelů byly měřené na různém hardwaru.

## Ruční nastavení a návrat k Ollamě

1. V **Configuration → Agent → Local provider** vyberte
   **StreamerAI Inference (llama.cpp)** a otevřete **Settings**.
2. Vyberte model a výpočetní zařízení. **Auto** použije CUDA, pokud
   `nvidia-smi` hlásí na prvním zařízení více VRAM než velikost souboru plus
   1 300 MiB. Přednost má údaj o volné paměti. Na Windows bez dostupného
   `nvidia-smi` zkusí Auto detekovat celkovou paměť z ovladače a ověřit Vulkan.
   Bez použitelné GPU nabídne CPU. Při
   souběhu s přehráváním a pro větší kontext je potřeba další rezerva.
3. **Download and verify** stáhne chybějící soubory na server. Pro 4B na
   Windows CUDA jde při první instalaci o 3,52 GB. Přidejte místo pro
   rozbalení archivu. Přípravu lze zrušit. Stávající model může pracovat
   během stahování. Před zkušebním dotazem se dokončí přijaté požadavky
   a krátce se pozastaví místní generování. Ověření jiného zařízení u
   právě používaného modelu změní zařízení pro jeho příští spuštění.
4. **Activate** nebo **Save agent preference** uloží ověřený model.
   K původní volbě se vrátíte výběrem **Ollama** a aktivací původního tagu.
   Stejné nastavení **Harness** se použije pro oba poskytovatele.

Na Windows x64 je dostupné CPU, CUDA a Vulkan. Na Linuxu x64 je k dispozici
CPU a CUDA. Linuxová sestava CUDA 12.8 potřebuje novější knihovny včetně
glibc 2.38 a GLIBCXX_3.4.32. Běhový obraz používá Debian Trixie.
Příkaz `node scripts/docker-up.mjs` ověří přístup k NVIDIA GPU v dočasném
kontejneru a podle výsledku přidá konfiguraci CUDA. Parametr `--cpu` vynutí
provoz bez GPU, `--gpu` zastaví nasazení při neúspěšné detekci. Samotný
test bez změny služeb spustíte po sestavení obrazů pomocí `--check`.
Při nastavení domácnosti nebo v **Administration → Agent** vyberte
**Compute backend**. Volba CPU nebo GPU při automatickém výběru modelu
zachová zvolené zařízení. U dříve ověřeného modelu změnu potvrďte novým
ověřením. Údaj **Last verified on** popisuje poslední úspěšné ověření.
Při dalším spuštění **Auto** se zařízení vybírá znovu podle aktuálních
podmínek. Pokud už model prokazatelně běží na GPU, Auto zachová jeho
rodinu a zařízení i při nízké zbývající kapacitě VRAM. Při ruční volbě
GPU s méně než 2 560 MiB volné paměti a bez běžícího modelu nabídne
automatický výběr nejmenší model Mini.

Obsazení VRAM se vztahuje na celou kartu. Při spuštění přes CUDA nebo
Vulkan vyžaduje StreamerAI od llama.cpp potvrzení alespoň jedné vrstvy
na GPU a přidělení paměti pro model na zvoleném zařízení. Pokud některý
údaj chybí, ověření selže. Po výpadku spojení se administrace pokusí
údaje o zařízení znovu načíst, jakmile je karta prohlížeče viditelná.

Pro ruční spuštění s NVIDIA v Dockeru použijte na hostiteli s funkčním předáním GPU
`docker compose -f compose.yaml -f compose.cuda.yaml up -d`. Běžný Compose
GPU nevyžaduje. Obě varianty používají stejný datový svazek.

### Navazující dotazy v chatu

[Konverzační harness](../apps/server/src/services/discovery-follow-up.ts)
pracuje s pořadím karet, které divák při odeslání zprávy viděl. Server
ověří jejich ID proti poslední odpovědi v dané konverzaci včetně výsledků
rychlého hledání. Jednoznačný výběr typu „ten druhý“ s uloženými údaji
ověří přímo v původním aktivním katalogu bez dalšího volání modelu.
Pokud správce mezitím katalog vypnul, přesný výběr se do jiných katalogů
nepřeposílá. Oprava roku, změna filmu na seriál nebo hledání pokračování
může vyžadovat nový titul a využívá dostupné zdroje metadat.

Na devíti známých dotazech v češtině, angličtině a němčině se Qwen3.5 4B
Q4_K_M na CUDA zlepšil z 5/9 na 9/9. Ve 12 dalších případech se simulovaným
katalogem prošlo 11/12. Model může u filmových sérií přeskočit druhý díl.
Podrobnosti uvádí [měření konverzací](MINI_OPTIMAL_EXPERIMENT.md#navazující-experiment-s-historií-konverzace).

### Jak dlouho zůstane model v paměti

V **Configuration → Agent** nastavte pod úrovní přemýšlení posuvník
**Sleep timer** a zvolte **Save agent preference**. Správce nastavuje jednu
hodnotu pro celou domácnost. Na výběr je 1, 5, 10, 15, 30, 60, 120 nebo
240 minut. **Restore default** nastaví posuvník na výchozích **15 minut**.
Změnu uložíte stejným tlačítkem **Save agent preference**.
Delší interval šetří čas při dalším dotazu, po tuto dobu ale model zabírá
RAM nebo VRAM. Historie konverzace se ukládá samostatně a uvolněním paměti
se nesmaže.

- StreamerAI Inference spustí časovač po dokončení poslední úlohy ve
  frontě. Změna platí i pro už načtený model. Při zkrácení pod dobu,
  kterou model už čeká, se nečinný proces ukončí. Probíhající dotaz doběhne.
- Ollama dostane hodnotu `keep_alive` s příštím generováním nebo ověřením
  modelu. O skutečném uvolnění paměti rozhoduje server Ollamy.
- U vlastního serveru s kompatibilním API a u vzdálených služeb dobu
  uchování modelu řídí jejich provozovatel.

### Vlastní GGUF

Uložte důvěryhodný jednosouborový GGUF jako
`<STREAMERAI_DATA_DIR>/inference/models/distil-2b.gguf` a použijte
**Refresh local models → Verify model**. V Dockeru je kořen dat `/app/data`.
Název bez přípony musí začínat písmenem ASCII nebo číslicí a může dál
obsahovat písmena ASCII, číslice, tečku, podtržítko a pomlčku. Limit je
141 znaků. ID `qwen3.5-4b` a `qwen3.5-2b` jsou rezervovaná pro pevné verze.
Pro LoRA nejdřív slučte adaptér se správnou základní verzí modelu a
exportujte výsledek do GGUF s funkční šablonou chatu. Samotné váhy
adaptéru nelze v nabídce zvolit jako samostatný model.

Správce serveru musí chránit adresář `inference` proti zápisu jinými
uživateli. Obsahuje i spustitelné knihovny. API přijímá ID z nabídky
a volbu zařízení. Instalační adresy, verze, velikosti a SHA-256 jsou v
[manifestu](../apps/server/src/services/inference-assets.ts). Archiv se
ověřuje před rozbalením, stahovaný model před přesunem do knihovny.
Vlastní soubor musí dodat provozovatel. Po výměně souboru nebo změně
sestavení proveďte znovu ověření. Záloha celého datového adresáře může
kvůli váhám a běhovým knihovnám narůst o několik GB.

## Co zajišťuje která vrstva

- [AgentRouter](../apps/server/src/integrations/agent-router.ts) vybírá
  poskytovatele. [Harness](HARNESS_PLAN.md) řídí rozbor dotazu, výběr
  instrukcí, Wikipedii, validaci kandidátů a náhradní přehrávání. Model
  dostává standardní požadavek `AgentProvider`. Přepnutí poskytovatele
  nemění zásady vyhledávání ani souhlasy s odesíláním klíčových slov.
- [Správce modelů](../apps/server/src/services/builtin-inference.ts)
  ověřuje načtení a jednoduchou strukturovanou odpověď. Úspěšný test
  potvrzuje základní kompatibilitu. Kvalitu úloh měří benchmark.
- [Adaptér](../apps/server/src/integrations/llama-server.ts) spouští jeden
  proces [llama-server](https://github.com/ggml-org/llama.cpp/blob/b13368/tools/server/README.md)
  na náhodném portu na 127.0.0.1 s vlastním klíčem. Používá JSON Schema,
  vypnuté myšlení, výchozí kontext 4 096 a maximálně 512 výstupních tokenů.
  Jeden požadavek běží a nejvýše 15 čeká. Náhradní přehrávání má přednost
  před čekajícími úlohami. Čekání se počítá do původního limitu.
  Po nastavené době klidu se proces ukončí. Při chybě se dotaz automaticky
  nepřeposílá jinému poskytovateli.

## Opakovatelný benchmark

Spouštějte z kořene repozitáře po `pnpm install --frozen-lockfile`. Cesty
doplňte podle umístění běhového souboru a GGUF. Pro Linux má spustitelný
soubor název `llama-server`. Pro Ollamu musí být tag dostupný na místním
serveru. Před měřením uvolněte GPU a ukončete ostatní generování.

```sh
pnpm benchmark --help
pnpm benchmark --engine ollama --model qwen3.5:4b --out ollama.json
pnpm benchmark --engine cuda --server ./llama-server.exe --gguf ./qwen3.5-4b.gguf --out reference.json
pnpm benchmark --engine cuda --server ./llama-server.exe --gguf ./distil-2b.gguf --baseline docs/benchmarks/qwen35-4b-cuda.json --out student.json --gate
```

- [Sada](../apps/server/tests/harness-eval-cases.ts) má 50 rozborů,
  20 výběrů zdroje, 10 dávek po osmi souborech a 30 popisů titulů.
  Případy `holdout` držte mimo trénink i úpravy promptu. U zdrojů
  samostatný holdout zatím chybí. Před rozhodnutím o nasazení destilátu
  připravte i nová data pro tuto úlohu.
- `--suites filters,sources,batch,recall` vybírá úlohy. `--limit 3`
  spustí první tři případy z každé vybrané části. `routed` přepočítá
  rozbor podle produkčního rozhodnutí mezi pravidly a modelem bez dalšího
  volání. Čistě pravidlovým případům připíše 0 ms inference.
- Výchozí test nepoužívá Wikipedii. `--suites recall --wikipedia` povolí
  živé vyhledávání podle anglických klíčových slov z testovacích popisů.
  Měří první tip i výsledek s nápovědou. Výsledky služby se časem mění.
- `--baseline` kontroluje otisk vstupů a rozpočty tokenů. Výpis uvádí
  indexy zlepšených a zhoršených případů od nuly, změnu počtu správných
  odpovědí a změny p50 a p95 v ms. Pro porovnání rychlosti použijte vlastní
  základní běh na stejném zařízení. [Uložená reference](benchmarks/qwen35-4b-cuda.json)
  obsahuje i jednotlivé časy a chyby.
- `--gate` vyžaduje úplné vybrané části, žádné technické chyby, alespoň
  90 % u rozboru i směrování na holdoutu a 90 % v každé části zdrojů.
  U popisů se kontroluje pokles proti referenci. Pokud má úloha holdout,
  používá se pro srovnání tento oddíl. Živý test navíc potřebuje využitou
  nápovědu a celkovou úspěšnost alespoň na úrovni samotného modelu.
  Při nesplnění vrátí proces kód 1 a výsledky uloží. Pro rozhodnutí o
  nasazení posuzujte také p95 dávky vůči 12 s pro náhradní přehrávání.
- `firstMs` je čas do první kompletní kontrolní odpovědi včetně načtení
  modelu, pokud už nebyl v paměti. Hašování a stahování se do něj nepočítá.
  p50 a p95 zahrnují i chyby. Propustnost dělí vykázané výstupní tokeny
  celým časem úlohy. VRAM je přírůstek maxima využití celé první NVIDIA
  karty podle `nvidia-smi` po 350 ms. Bez telemetrie je hodnota `null`.
  RAM udává úbytek volné paměti celého systému, včetně cache a ostatních
  aplikací. Nejde o přesné měření paměti procesu.

## Lokální výsledky z 18. 12. 2026

Windows, i7-13700H, RTX 4070 Laptop 8 GiB, llama.cpp b13368, Ollama 0.40.17,
kontext 4 096, výstup 512 tokenů, vypnuté myšlení. Každý řádek představuje
jeden průchod 110 případy. Během části doplňkových měření běžely i testy
aplikace. U popisů je teplota 0,2 a pořadí výsledků může kolísat.

| Model a server | Filtry /50 | Holdout /20 | Směrování /50 | Zdroje /20 | Dávky /10 | První tip /30 | Chyby /110 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qwen 4B · CUDA | 47 | 19 | 46 | 19 | 10 | 7 | 1 |
| Qwen 4B · Ollama, import stejného GGUF | 34 | 15 | 38 | 14 | 7 | 7 | 4 |
| qwen3.5:4b · Ollama, běžný balíček | 47 | 19 | 46 | 20 | 10 | 10 | 1 |
| Qwen 2B · CUDA | 27 | 10 | 28 | 12 | 3 | 0 | 9 |
| Bonsai 2 9B · CUDA | 45 | 16 | 45 | 14 | 9 | 9 | 0 |

| Model a server | Start ms | Filtry p50 / p95 ms | Výstup filtrů tok/s | Zdroje p50 ms | Dávky p50 / p95 ms | VRAM MiB | RAM systému MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qwen 4B · CUDA | 2 360 | 562 / 621 | 64,2 | 1 388 | 3 788 / 4 155 | 3 011 | 9 345 |
| Qwen 4B · Ollama, import | 3 577 | 689 / 864 | 52,8 | 1 452 | 4 180 / 4 536 | 3 019 | 9 129 |
| qwen3.5:4b · Ollama, běžný balíček | 4 625 | 645 / 735 | 55,7 | 1 451 | 4 199 / 4 541 | 3 893 | 7 195 |
| Qwen 2B · CUDA | 1 938 | 279 / 340 | 124,3 | 1 183 | 3 786 / 3 859 | 1 483 | 5 151 |
| Bonsai 2 9B · CUDA | 3 834 | 544 / 605 | 65,7 | 1 343 | 3 309 / 4 351 | 2 675 | 10 497 |

První dva řádky používají [tentýž GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/tree/e87f176479d0855a907a41277aca2f8ee7a09523).
Do izolované Ollamy byl importován přes `FROM ./Qwen3.5-4B-Q4_K_M.gguf`.
Rozdíl v kvalitě může zahrnovat šablonu a výchozí parametry obou serverů.
Běžný balíček Ollamy má jiná metadata. Přímé načtení jeho datového souboru
v b13368 skončilo chybou délky `qwen35.rope.dimension_sections`. U Bonsai
stejný způsob načtení fungoval. Zápis do knihovny původní Ollamy nebyl potřeba.

**Limity.** Qwen 4B na CUDA nedokončil jednu odpověď při vybavování titulu.
Plná sada proto nesplňuje podmínku nulového počtu chyb. Skutečné přehrání
ani katalogové ověření filmů se zde neměří. Ve Windows CPU prošlo načtení 2B,
ale obě krátce testované dávky překročily 17 s a skončily chybou. Vulkan
s 4B při prvním spuštění překročil limit ve dvou ze tří rozborů. Při opakování
stejných 12 případů už k chybě nedošlo a medián rozboru byl 1 011 ms.
Tato malá měření slouží jen ke kontrole kompatibility.

### Kontrolní běh po instalaci přes API

Qwen 4B na CUDA se stejnou sadou `--suites filters,sources,batch --gate`
zopakoval všech 80 výsledků proti uložené referenci bez jediné změny.
Medián rozboru byl 569 ms a p95 dávky po osmi souborech 4 279 ms.

V samostatném párovém běhu `--suites recall --wikipedia` se první tip
zlepšil z **8/30 na 21/30**. Na oddělených deseti popisech se úspěšnost
zlepšila z 3/10 na 9/10. Wikipedia pomohla opravit 13 případů a žádný
správný tip nezhoršila. Výběr z nápovědy se použil 24krát. Ve čtyřech
případech se nedokončila už výchozí odpověď modelu. Počítají se jako
neúspěch v obou větvích. Medián vzrostl z 6 299 na 9 529 ms, p95 ze
7 750 na 12 044 ms. Špička VRAM byla 3 015 MiB. Tento běh používá
nové generování a aktuální výsledky Wikipedie, takže jeho výchozí
skóre se od předchozího měření mírně liší.
