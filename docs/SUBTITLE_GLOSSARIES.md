# Filmové slovníčky pro překlad titulků

Experiment pro angličtinu → češtinu. Silnější model může levně projít návrhy
pro celou sérii najednou. Nejspolehlivější přínos v pilotu měl menší model
při překladu vět, když dostal vybrané české jméno přímo u repliky. Přínos
velkého modelu při samotném výběru hesel zatím není prokázaný.

Výstupem je lokální zkušební balíček. [Přehrávač](SUBTITLES_PLAN.md) jej
zatím nestahuje ani nečte. Experiment se týká překladu textových titulků.
Přepis zvukové stopy přes Whisper se nemění.

## Co jsme naměřili na Showracku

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

## Překlad stejných vět s různými slovníčky

Použili jsme [stávající harness](../apps/server/src/services/subtitle-translation.ts)
s názvem a rokem, místní testovací zdroj hesel místo online vyhledávání a
Qwen3.5 4B na Showracku. Ve všech variantách zůstala původní vestavěná hesla.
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
„Lenka Láskorádová má plán.“ U prvních dvou variant jsme střídali pořadí
pokusů, opatrnější výběr jsme měřili později. Jedno měření rychlosti
nestačí k závěru o zrychlení či zpomalení.

V šesti dalších větách jsme zkoušeli běžná slova, která jsou také jmény
postav. První návrh vnutil do přání „Happy New Year!“ trpaslíka Štístka.
Po vyřazení deseti víceznačných jmen zmizelo při opakovaném testu na
stejných datech všech šest chybných dosazení, ale dvě věty zůstaly anglicky.
Zbývající tři odstraněné vazby ze Star Wars žádnou z testovaných vět
neovlivnily. Z dalších 12 vět na skloňování vyšlo dobře „s Lenkou Láskorádovou“,
chybně „s princeznou Fiona“. Tři věty u nesouvisejícího filmu měly stejný
výstup se slovníčkem i bez něj. Celkem šlo o 45 testovacích vět.
Před vydáním je potřeba hodnotit také význam, rod a pády na nezávislé sadě.

## Opakování pilotu

Z kořene repozitáře spusťte Python 3 se standardní knihovnou. Volba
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

Vzniknou `en-cs.sqlite`, `en-cs.sqlite.gz` a `manifest.json` s velikostmi
a SHA-256. Heslo si nese ID a revizi zdrojové položky. Kontrolní součet
umožní zjistit změnu obsahu, pravost vydavatele zatím nic neověřuje.

## Doporučení pro další krok

- Přidat oddělené posouzení míst a předmětů. Uchovat původ, revize, výjimky
  pro konkrétní film a místní opravy. Opakovaně zpracovávat pouze změněné
  skupiny. Před větší dávkou porovnat výběr 27B s pravidly bez modelu.
- Pro běžná slova vyžadovat důkaz, že replika skutečně odkazuje na postavu.
  Testovat také příjmení odvozená z celých jmen. Automatické přiřazení
  „Potter → Potterová“ podle Lily Potterové by poškodilo repliky o Harrym.
- Při distribuci využít [podepsaný katalog](MARKETPLACE_PLAN.md) a samostatný
  datový balíček na jazykovou dvojici. Klient si stáhne celý balíček,
  takže při přehrávání nemusí sdělovat cloudu, na který film se dívá.
  Ověřit podpis, verzi, hash, limity a schéma před aktivací. Ponechat
  předchozí verzi pro návrat při chybě.
- Na serveru vyhledávat pouze přes ověřené ID filmu při povoleném kontextu.
  Při nejasné identitě nebo chybějícím hesle zachovat dosavadní chování
  včetně samostatného souhlasu s Wikipedií. Do modelu posílat jen hesla
  relevantní pro konkrétní repliku.
