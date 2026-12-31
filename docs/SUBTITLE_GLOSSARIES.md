# Filmové slovníčky pro překlad titulků

## Zapnutí v administraci

V **Admin → Agent → AI subtitle translation** zapněte překlad. V části
**Features and dictionaries** jsou kontext, filmový slovník i dohledání jmen
na Wikipedii ve výchozím stavu zapnuté i při ručním spuštění. Wikipedie
vyžaduje povolení v Harness. Vlastní slovník se zapne po nahrání CSV. Jazykový pár se vybere podle jazyka původních titulků a jazyka,
do kterého je překládáte. Filmy mají slovníček **angličtina → čeština**.
Pro **Harry Potter (2026) · Series** jsou dostupné oba směry mezi češtinou
a angličtinou. Všechny epizody sdílejí [44 dvojic jmen a pojmů](../apps/server/src/services/series-glossary.harry-potter-2026.json).
Jde o pomůcku pro překlad založenou na zavedených českých názvech.
Identitu seriálu a rok premiéry uvádějí [Wikidata](https://www.wikidata.org/wiki/Q117662601)
a [HBO Max](https://www.hbomax.com/cz/cs/show/9d3f89d6-da94-4780-88d1-d12a36887992).

Změny uložte přes **Save subtitle settings**. Nastavení platí od dalšího
přehrávání pro všechny profily účtu. Při změně překladače je potřeba znovu povolit sdílení vlastního CSV.

V **Browse glossary** uvidíte dostupný směr překladu. Pokud je balíčků
víc, můžete mezi nimi přepínat v **Preview language pair**. Výběr platí
jen pro náhled. Z vlastního serveru se vždy načte jeden slovníček.
Podle názvu filmu či seriálu, roku a hesel v obou jazycích lze hledat i bez diakritiky.
Vyhledávací dotaz zůstane v prohlížeči.

- [Server](../apps/server/src/services/movie-glossary.ts) vybírá podle
  typu díla, ověřeného TMDB ID a roku premiéry filmu či seriálu. Rok
  vysílání jednotlivých epizod nerozhoduje. Bez shody pokračuje překlad bez
  balíčku. Film a seriál se stejným číselným ID mají oddělená hesla.
- Jedna replika může dostat až čtyři relevantní hesla. Celá dávka nejvýše
  osm. Vestavěné krátké tvary mají přednost před balíčkem a ten před
  Wikipedií. U hesel balíčku se respektují velká písmena. Ze jména
  „Lily Potter“ se neodvozuje překlad samotného příjmení.
- Slovníček funguje bez Wikipedie. Volitelné online dohledání má samostatný
  přepínač. Pokud je překladačem externí agent, dostane i vybrané dvojice
  u odpovídajících replik. Výběr hesel probíhá místně.
- [Datový soubor](../apps/server/src/services/movie-glossary.en-cs.json)
  je součástí aplikace. Změny přijdou s aktualizací aplikace. Experimentální
  SQLite ani balíčky z internetu přehrávač neotevírá. Přepis zvuku přes
  Whisper se nemění.

## Vlastní slovník

U **My dictionary** si stáhněte vzor přes **Example CSV**. Upravte ho,
vyberte **Upload CSV** a rozbalte **Preview**. Po kontrole uložte celý
formulář tlačítkem **Save subtitle settings**. Změny platí pro všechny
profily účtu od dalšího přehrávání. Slovník zůstane uložený i po aktualizaci
aplikace. Vypnutím **My dictionary** ho můžete dočasně přestat používat.

```csv
from,to,source,target,tmdb_id
en,cs,White Tree,Bílý strom,120
en,cs,Starport,Kosmický přístav,
```

- `from` a `to` určují původní a cílový jazyk. Použijte dva různé kódy
  ze seznamu `cs`, `en`, `sk`, `de`, `fr`, `es`, `it`, `pl`, `ja`.
- Do `source` napište výraz tak, jak se objevuje v titulcích, včetně
  velkých písmen. Do `target` patří váš překlad. Každý výraz má 2 až 56
  znaků a nejvýše 7 slov. Začněte písmenem. Lze použít i číslice, mezery,
  spojovníky a apostrofy.
- Sloupec `tmdb_id` je nepovinný. První příklad platí pouze pro ověřený
  film s TMDB ID 120. Druhý platí pro všechny tituly. Při shodě má přednost
  vaše heslo pro film, potom vaše obecné heslo a pak vestavěný slovníček.
- Soubor uložte jako CSV v UTF-8. Oddělovačem může být čárka nebo středník.
  Limit je 500 hesel a 64 KB. Jeden soubor může obsahovat více jazyků i filmů.

Na účtu je jeden vlastní slovník. Další hesla přidáte tak, že přes **Download
CSV** stáhnete stávající soubor, doplníte řádky a použijete **Replace CSV**.
Volba **Remove** připraví smazání. Před uložením lze změny vrátit přes **Discard**.

Vlastní slovník funguje i bez **Use title context** a Wikipedie. Výběr
probíhá na serveru. Překladač včetně externího agenta dostane u repliky
jen odpovídající dvojice výrazů. Při změně překladače zapněte **My dictionary**
znovu.

## Rozšířený pilot na 1 000 filmech

K původním 50 titulům jsme přidali dalších 950 filmů podle počtu jazykových
odkazů na Wikidatech. Vyžadovali jsme anglický článek, ID filmu na TMDB a
rok. K vazbám na postavy (P674) přibylo místo děje (P840) a položky
uvedené v díle (P1441 v opačném směru). České a anglické nebo mezinárodní
popisky jsme znovu načetli podle ID a uložili s čísly revizí.
[Wikidata popisují přístup ke strukturovaným datům a jejich licenci](https://www.wikidata.org/wiki/Wikidata:Data_access).

Získali jsme 843 dvojic pro 704 filmů. Po kontrole a započtení sdílených
hesel původních sérií má **615 filmů** alespoň jedno z **386 hesel**.
Celkem je v exportu 1 419 vazeb mezi filmy a hesly. U části filmů jde jen
o název lokace. Pokrytí neříká, kolik výrazů se v titulcích skutečně
objeví. Výběr zatím neprošel nezávislou jazykovou kontrolou.

### Kontrola modelů na RTX 4090

Každý model nejprve posoudil 843 kandidátů v dávkách po nejvýše 24.
Pak dostal čtyři promíchané dávky s celkem 40 dříve vybranými dvojicemi
a stejným počtem záměrně prohozených překladů. Očekávaná odpověď byla
seznam indexů. Oba modely běžely přes místní Ollamu s kontextem 4 096,
teplotou 0 a seedem 1. Qwen měl vypnuté přemýšlení a GPT-OSS úroveň low.

| Model | Doporučeno z 843 | Přijato správně ze 40 | Přijato chybně ze 40 záměn | Čas 40 volání včetně načtení | VRAM dle Ollamy |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen3.8 27B | 802 | 38 | 0 | 57,97 s | 15 926 MiB |
| GPT-OSS 20B | 637 | 26 | 1 | 113,55 s | 12 149 MiB |

Qwen doporučil i mnoho problematických hesel z databáze. Pro další přípravu
bychom ho použili jako pomoc při třídění. Uměle prohozená jména šlo odhalit
snáz než přezdívky, odlišné varianty dabingu a chybějící příjmení. Hlas
modelu sám o sobě ke schválení nestačí.

### Překlad s rozšířeným balíčkem

Qwen3.5 4B dostal přes stávající harness 24 nových vlastních vět ze
17 filmů, tentokrát včetně míst a předmětů. Obě varianty měly stejný
kontext filmu a vestavěná hesla, Wikipedie zůstala vypnutá. Střídali jsme
pořadí variant. Počítali jsme přítomnost celé vybrané české podoby bez
rozlišení velikosti písmen. Bez balíčku se objevila ve **3 z 24** vět,
se zapnutým balíčkem ve **24 z 24**. Výchozí režim u jedné věty vrátil
řádek navíc i po opakování. Počítáme ji jako neúspěch.

Součet časů prvních 17 volání po odečtení načítání modelu byl 5,96 s
bez balíčku a 6,16 s s balíčkem. Sada záměrně obsahuje přítomná hesla
v základním tvaru. Výsledek nelze zobecnit na kvalitu titulků. Například
model použil správně „Baghíra“, ale napsal „Baghíra je obavy.“

## Původní pilot na 50 filmech

Zvolili jsme 50 filmů ve 14 skupinách včetně pokračování a samostatných
filmů. Každý film má vlastní identifikátory Wikidata a TMDB a rok uvedení.
Pracujeme se strukturovanými daty. [Přístup k datům Wikidata](https://www.wikidata.org/wiki/Wikidata:Data_access)
popisuje zdroj i podmínky použití. Nepoužíváme žádné filmové dialogy ani
soubory z uživatelské knihovny.

1. Z filmových položek jsme vybrali odkazy na postavy (P674) a přes jejich
   identifikátory spojili anglická nebo mezinárodní jména s českými. Po
   vynechání zastaralých vazeb, shodných podob a chybějících překladů zbylo
   **91 kandidátů**. Už samotné vyřazení zastaralých údajů odstranilo tři
   bitvy ze Star Wars chybně vedené jako postavy.
2. Qwen3.8 27B Q4_K_M doporučil 88 párů. Vyřadil např. „Dobby Dobby“,
   přehlédl ale „Peter Pevensie → Petr“. Nové dvojice nenavrhl. Při
   samostatném pokusu bez zdrojů si pro Quidditch vymyslel „Kvídač“.
3. Po druhé kontrole, vynechání duplicit se základním slovníčkem a odložení
   deseti víceznačných jmen zůstal návrh se **40 hesly v 8 skupinách**.
   Alespoň jedno heslo může využít 37 z 50 filmů. Pokračování sdílejí
   hesla série, takže tento počet nevypovídá o výskytu ve skutečných
   titulcích. Mezi mezerami jsou Duna, Matrix a Ledové království.
   Gzip má 5 048 bajtů, rozbalená databáze 32 768 bajtů.

Na RTX 4090 hlásila Ollama pro 27B využití 15 926 MiB VRAM. Součet časů
14 požadavků byl 14,93 s, z toho 7,79 s načítání. Při dřívějším studeném
startu trvalo načtení 48,85 s. Časy nezahrnují získání dat, čekání na
volnou GPU ani kontrolu návrhů. Ty mohou celou přípravu výrazně prodloužit.

### Překlad stejných vět s různými slovníčky

Použili jsme [stávající harness](../apps/server/src/services/subtitle-translation.ts)
s názvem a rokem, místní testovací zdroj hesel místo online vyhledávání a
Qwen3.5 4B na Showracku. V obou případech zůstala původní vestavěná hesla.
Model dostal požadavky vytvořené harnessem včetně schématu JSON, s teplotou
0 a vypnutým přemýšlením. Při osmi dávkách hlásila Ollama pro 4B
2 995 MiB VRAM. Pro každý pokus jsme použili novou relaci.

| Varianta | Správná jména z 24 | Chybně dosazená jména ze 6 | Čas osmi dávek po odečtení načítání |
| --- | ---: | ---: | ---: |
| Dosavadní slovníček | 0 | 0 | 4,65 s |
| První návrh s 53 hesly | 24 | 6 | 4,99 s |
| Opatrnější výběr se 40 hesly | 18 | 0 | 4,61 s |

Prvních 24 vlastních vět záměrně obsahovalo jména z prvního návrhu, která
dosavadní slovníček neobsahoval. Počítali jsme přítomnost celé očekávané
české podoby v základním tvaru bez ohledu na velikost písmen. Příklad
„Luna Lovegood has a plan.“ se změnil z „Luna Lovegood má plán.“ na
„Lenka Láskorádová má plán.“ V první variantě jsme střídali pořadí
pokusů, opatrnější výběr jsme měřili později. Jedno měření rychlosti
nestačí k závěru o zrychlení či zpomalení.

V šesti dalších větách jsme zkoušeli běžná slova, která jsou také jmény
postav. První návrh vnutil do přání „Happy New Year!“ trpaslíka Štístka.
Po úpravě výběru podle těchto příkladů zmizelo všech šest chybných dosazení,
ale dvě věty zůstaly anglicky. Jde o opakovaný test po úpravě na stejných
datech. Z dalších 12 vět na skloňování vyšla dobře „s Lenkou Láskorádovou“,
chybně „s princeznou Fiona“. Tři věty u nesouvisejícího filmu měly stejný
výstup se slovníčkem i bez něj. Celkem šlo o 45 testovacích vět.
Před vydáním je potřeba hodnotit také význam, rod a pády na nezávislé sadě.

## Jak přidat další jazykový pár

Pro filmy připravte pro každý směr samostatnou sadu. U seriálů jsou
v poli `bidirectional` jen dvojice jednoznačné v obou směrech.
Každý seriál má vlastní soubor s ID na TMDB a Wikidatech, rokem premiéry
a názvem. Při registraci v druhém argumentu `createMovieGlossaries` se
kontroluje jedinečnost hesel v obou jazycích.

Například pro němčinu a francouzštinu začněte příkazem

```powershell
python scripts/experiments/glossary_review.py review-de-fr.json --languages de fr
```

Pilot používá stejných 50 filmů a jejich anglické názvy. Z Wikidat získá
německé a francouzské názvy postav. Volitelný přepínač `--ollama` přidá
posouzení modelem v daném směru. Po ruční kontrole a schválení hesel
podle postupu níže spusťte

```powershell
node scripts/experiments/glossary-pack.mjs review-de-fr.json demo-de-fr
```

Export čte `from` a `to` z dat. Nepřijme smíchané směry, shodné jazyky
ani jazyky mimo [seznam přehrávače](../packages/contracts/src/media-languages.ts).
Původní data bez označení se zpracují jako `en` → `cs`.
Za název složky lze připojit dva kódy pro kontrolu směru, například `de fr`.

Zkontrolovaný `de-fr.json` uložte do `apps/server/src/services` pod názvem
`movie-glossary.de-fr.json`. V [movie-glossary.ts](../apps/server/src/services/movie-glossary.ts)
jej importujte vedle `enCs` a přidejte do pole v `createMovieGlossaries`.
Pro zachování původního náhledu ponechte první balíček `enCs`.
Každý pár má vlastní překlady i vlastní seznam filmů. Změna se k uživatelům
dostane s aktualizací aplikace.

## Příprava a export slovníčku

Pro původní vzorek 50 filmů spusťte z kořene repozitáře Python 3 se standardní knihovnou. Volba
`--ollama` přidá místní posouzení přes již nainstalovaný model na
`127.0.0.1:11434`. Bez ní vznikne stejná fronta k posouzení bez hlasů modelu.
V obou případech se načítají aktuální veřejná data, takže se počty mohou měnit.

```powershell
python scripts/experiments/glossary_review.py review.json --ollama
```

[Generátor](../scripts/experiments/glossary_review.py) nastaví
`approved` na `false`. V pracovní kopii zkontrolujte skupinu filmů, konkrétní
český překlad, možné zkratky příjmení a kolize s běžnými slovy. Pouze
u ověřených párů nastavte `approved` na `true`. Víceznačná hesla označte
`ambiguous: true`. Do balíčku se nedostanou ani po schválení.
`suggested` je doporučení modelu. Jeho volné návrhy v `modelReview.extra`
se nikdy neimportují.

[Export](../scripts/experiments/glossary-pack.mjs) používá projektovou verzi
Node.js a stejný filtr jako [slovníček](../apps/server/src/services/subtitle-glossary.ts).
Vyžaduje novou výstupní složku a alespoň jednu schválenou dvojici.

```powershell
node scripts/experiments/glossary-pack.mjs review.json demo
python -B -m unittest discover -s scripts/experiments -p test_glossary_review.py
node --test scripts/experiments/glossary-pack.test.mjs
```

Export zapisuje také `en-cs.json`. Každé heslo obsahuje Wikidata ID,
revizi, zdrojový a cílový tvar. Řádek filmu obsahuje TMDB ID, rok, název,
Wikidata ID a odkazy na hesla. Pro výjimky použijte samostatnou skupinu
filmu s přesně vybranými hesly. Do aplikace patří zkontrolovaný JSON
po formátování přes Prettier. Původní vzorek nepřepisuje rozšířený katalog.

Vzniknou `en-cs.sqlite`, `en-cs.sqlite.gz` a `manifest.json` s velikostmi
a SHA-256. Heslo si nese ID a revizi zdrojové položky. Kontrolní součet
umožní zjistit změnu obsahu, pravost vydavatele zatím nic neověřuje.

## Doporučení pro další krok

- Při aktualizaci zpracovávat pouze změněné revize. Rozšířit nezávislé
  testy o skloňování, varianty dabingu a běžné věty bez filmových jmen.
- Pro běžná slova vyžadovat důkaz, že replika skutečně odkazuje na postavu.
  Testovat také příjmení odvozená z celých jmen. Automatické přiřazení
  „Potter → Potterová“ podle Lily Potterové by poškodilo repliky o Harrym.
- Nové revize vestavěného slovníčku zahrnovat do aktualizací aplikace.
  Při kontrole vydání ověřit, že vlastní hesla správce zůstávají zachována.
