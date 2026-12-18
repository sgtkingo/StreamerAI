# Vlastní model pro Streamer na Leonardo BOOSTER

Pro vyhodnocení exportovaného GGUF použijte [společný benchmark](INFERENCE.md)
a [referenční měření Qwen3.5 4B](benchmarks/qwen35-4b-cuda.json).
Případy označené `holdout` vynechte z tréninku i výběru promptů.

Návrh experimentu k 17. 12. 2026. Účet ani zůstatek jsme neověřovali a na
clusteru jsme nic nespouštěli.

**První cíl je zkrátit výběr zdroje na CPU.** Porovnejme Qwen3.5-2B s adaptérem
proti současnému 4B se stejným [harnessem](HARNESS_PLAN.md). Podle
[původního měření](HARNESS_HANDOFF.md) trvalo posouzení osmi souborů
na referenčním CPU s 4B modelem 23–28 s. Náhradní přehrávání má
12 s. Ani dvojnásobné zrychlení tedy nemusí stačit. Před tréninkem změřme
také variantu, kdy model odpovídá jen příznaky shody pro jednotlivá ID.
Kratší odpověď může ušetřit víc času než menší model. Jde o samostatný
experiment mimo produkční kontrakt. Na stejných vstupech porovnejme
současných šest polí s odpovědí tvaru `{"matches":[false,true]}` v pořadí
zdrojů. Kontrolujme délku pole i chování po změně pořadí. Bez parsovaných
polí musí být rok a epizoda ověřitelné přímo z názvu. Při nejasnosti má
výběr přejít na původní postup. Do času započítejme i tato opakování.

## Kolik času máme

Na [Leonardo BOOSTER](https://docs.hpc.cineca.it/hpc/leonardo.html) má uzel
32 CPU jader a čtyři A100 po 64 GiB. Při plném využití znamená **20 000
uzlohodin až 80 000 GPUhodin**. Nejdřív ověřme číslo v přidělení projektu,
jeho účel, datum konce a měsíční limit přes `saldo -b`.
[CINECA účtuje](https://docs.hpc.cineca.it/hpc/hpc_intro.html) plnou
uzlohodinu jako 32 efektivních CPUh. Pokud zůstatek 20 000 pochází ze sloupce
v CPUh, zbývá jen **625 plných uzlohodin**. Při sdílení rozhoduje největší
podíl rezervovaných prostředků včetně paměti.

Navržené stropy pilotu jsou rozpočtové limity. Skutečná délka závisí na
propustnosti, kterou změříme v prvním kroku.

| Fáze | Nejvýše uzlohodin | Podmínka pokračování |
| --- | ---: | --- |
| Test prostředí, 100 kroků, export neupravené 2B a 4B | 4 | Funguje obnovení běhu i načtení obou modelů v Ollamě |
| Učitel 27B, tvorba a kontrola dat | 20 | Ruční audit 100 příkladů na jazyk má nejvýše dvě chyby v každém jazyce |
| Čtyři varianty tréninku, každá se třemi hodnotami `seed` | 48 | Alespoň jedna varianta splní vývojová kritéria níže |
| Potvrzení nejlepší varianty, export a srovnání přesností | 16 | Přínos zůstane i po kvantizaci |
| Rezerva na neúspěšné běhy | 12 | Použít jen po opravě konkrétní příčiny |
| **Celkem** | **100** | **400 GPUhodin při plném obsazení, 0,5 % z 20 000 uzlohodin** |

Měřme součet zpracovaných tokenů za sekundu za celý uzel. Například 12 běhů
po 12 000 příkladech, 800 tokenech a dvou epochách představuje 230,4 milionu
tokenů. Pro 48 uzlohodin je potřeba alespoň 1 334 tokenů/s za uzel včetně
režie. Při nižší rychlosti nejdřív porovnejme varianty s jednou hodnotou `seed`
a zopakujme jen nejlepší. Rezervu nerozpouštějme automaticky.

## Co učit a jak odlišit přínos učitele

Při tréninku LoRA zůstanou původní váhy beze změny a učí se malé přídavné
matice. Při destilaci získáváme od většího učitele ukázky odpovědí pro
menší model. Obě metody lze použít spolu. V pilotu použijme
instrukční modely [2B](https://huggingface.co/Qwen/Qwen3.5-2B) a
[4B](https://huggingface.co/Qwen/Qwen3.5-4B). Pro každou velikost změřme
výchozí model a trénujme dvě varianty se stejným počtem příkladů.

| Varianta | Tréninkové příklady | Co ověří |
| --- | --- | --- |
| A | 12 000 příkladů z vlastního generátoru s přesnou odpovědí | Kolik zvládne samotné učení na pravidlech |
| B | Stejných 9 000 základních příkladů jako A a 3 000 obtížných příkladů s ověřenou odpovědí [Qwen3.5-27B](https://huggingface.co/Qwen/Qwen3.5-27B) | Přínos nahrazení čtvrtiny dat destilovanými ukázkami |

Srovnání A a B mění současně obtížnost dat i jejich zdroj. Pokud B vyhraje,
využijme potvrzovací fázi i na kontrolu se stejnými obtížnými vstupy a
štítky z generátoru nebo ruční kontroly. Když jsou ověřené odpovědi učitele
stejné jako odpovědi generátoru, přínos spočívá ve výběru příkladů. V takovém
případě další předpočítávání odpovědí učitele ušetříme.

1. Vygenerujme fiktivní tituly s překlady, rokem, díly a variantami zápisu.
   Z nich sestavme dávky 1–8 souborů v češtině, angličtině a němčině.
   Střídejme pořadí, nulovou shodu, několik shod, záměnu roku, pokračování,
   chybějící údaje a nepravé pokyny v názvech. Poměr jazyků a kategorií
   zachovejme v A i B. Vstupy serializujme stejně jako
   [služba výběru zdroje](../apps/server/src/services/source-ai-pick.ts).
2. Učiteli dejme obtížné varianty s přirozenými překlady a zkratkami.
   Vyžádejme pouze cílový JSON. Ověřme jedinečnost a úplnost ID, správnost
   štítků vůči původnímu zadání a soulad s údaji v názvu souboru. Sporné
   odpovědi vyřaďme nebo ručně opravme. Zaznamenejme podíl odmítnutých
   příkladů podle kategorie, aby nezmizely právě ty nejtěžší.
3. Rozdělme rodiny titulů a šablony před generováním. Ověřme duplicity
   napříč sadami včetně překladů. [Stávající evaluační případy](../apps/server/tests/harness-eval-cases.ts)
   ponechme výhradně k regresním testům. Pro vývoj a závěrečný test připravme
   dvě nové oddělené sady po 900 ručně ověřených požadavcích, po 300 na jazyk.
   Závěrečný test otevřeme až po výběru jedné varianty.
4. Pro každý vzorek uložme původ, oprávnění k použití, verzi generátoru,
   hodnotu `seed`, revizi učitele a stav kontroly. Vynechme TMDB, produkční logy
   a konverzace domácností. Všechny tři karty modelů uvádějí Apache 2.0.
   Před případnou distribucí přiložme [licenci a příslušná oznámení](https://www.apache.org/licenses/LICENSE-2.0),
   označme změny a zvlášť prověřme práva k datům a podmínky projektu.

## Postup na jednom uzlu

- Nejprve ověřme prostředí v `boost_usr_prod` s `boost_qos_dbg` do 30 minut.
  Pro běžnou frontu plánujme úseky do 24 hodin. Na bezdiskovém uzlu má
  `/tmp` jen 10 GB. Váhy, data a [kontejner Singularity](https://docs.hpc.cineca.it/services/singularity.html)
  připravme předem na sdíleném úložišti. Do manifestu uložme kontrolní součty,
  verze CUDA, PyTorch, Transformers, PEFT, trénovacího kódu a šablony chatu.
  Limity ověřme v [tabulce front](https://docs.hpc.cineca.it/hpc/leonardo.html).
- Učitele v bf16 zkusme na dvojici GPU s rozdělenými vahami. Druhou dvojici
  využijme na další nezávislou dávku. Studentům přidělme po jedné GPU, až
  čtyři nezávislé experimenty současně. Kontrolujme špičku VRAM, délku odpovědí,
  počet přijatých příkladů za hodinu a skutečnou spotřebu podle `saldo`.
- Trénujme textovou část v bf16, LoRA s `r=16` a `lora_alpha=16` na projekcích
  pozornosti a MLP. Začněme s AdamW, rychlostí učení 0,0001, efektivní dávkou
  32, kontextem 4 096 a nejvýše dvěma epochami. Ztrátu počítejme jen na
  odpovědi asistenta. Ověřme masku tokenů a seznam upravovaných vrstev.
  [Unsloth](https://unsloth.ai/docs/models/qwen3.5/fine-tune) u Qwen3.5
  doporučuje Transformers 5 a varuje před čtyřbitovým tréninkem.
- Uchovejme samostatný adaptér. Pro nasazení jej [slučme se stejnou revizí základu](https://huggingface.co/docs/peft/developer_guides/checkpoint)
  v bf16, převeďme do GGUF, kvantizujme na Q4_K_M a [importujme do Ollamy](https://docs.ollama.com/import)
  pod samostatným lokálním názvem. Stejně převeďme i neupravený základ,
  abychom oddělili vliv převodu od vlivu tréninku. Porovnejme šablonu,
  speciální tokeny a výstupy před sloučením, po něm a po kvantizaci.

## Rozhodnutí na cílovém počítači

Změřme stejné vstupy s teplotou 0, vypnutým přemýšlením, kontextem 4 096
a limitem 512 výstupních tokenů. Výchozí referencí je oficiální 4B Q4
s aktuálním harnessem. Hodnoťme vybraný soubor po aplikaci pravidel.
Odděleně vykazujme chybné přijetí, přehlédnutou shodu, neplatný JSON, chybu
v předvýběru a vypršení času. Náhradní volbu podle pořadí nezapočítejme jako
úspěch modelu. Měřme studený start a p50/p95 po zahřátí na CPU a GPU zvlášť.

Navržené podmínky pro vývoj i finální test jsou následující.

- Alespoň 90 % správně v každém jazyce. Pro rozdíl přesností (kandidát
  minus 4B) spočítejme na celé sadě párovým bootstrapem 95% interval
  spolehlivosti. Jeho dolní mez musí překročit −2 procentní body. Vzorkujme
  po rodinách titulů. Při neprůkazném výsledku ponechme výchozí model.
- Žádná volba explicitně jiné epizody ani přijetí podvrženého pokynu na
  kontrolní sadě. Nejvýše 0,5 % neplatných výstupů. Změřme i čistě záporné
  seznamy. Kontroly v kódu ponechme bez ohledu na úspěšnost modelu.
- Pro 2B požadujme p95 pod 12 s na CPU pro osm souborů po zahřátí a nižší
  paměťovou špičku. U 4B má smysl výměna při zisku alespoň tří procentních
  bodů bez růstu paměti a p95 vůči původnímu 4B na stejném stroji.
- Ověřme [kontrolu JSON a volání nástrojů](../apps/server/src/integrations/ollama-preflight.ts),
  [výběr zdroje](../apps/server/tests/ollama-source-pick.integration.test.ts)
  i [doporučování](../apps/server/tests/ollama-discovery.integration.test.ts).
  V protokolu zkontrolujme název a digest skutečně použitého modelu.
  Pokud se doporučování nebo řazení zhorší, ponechme stávající výchozí model.

Další kapacitu využijme podle chyb z vývojové sady. Při pomalém dekódování
má přednost kratší výstup, při chybách překladů cílené příklady. Rozbor
dotazů lze poté vyzkoušet se samostatným adaptérem nad syntetickými filtry.
Jeho zapojení do aplikace závisí na rozhodnutích v [předávacích poznámkách](HARNESS_HANDOFF.md).
Znalost filmových novinek řešme aktualizovatelným vyhledáváním.
