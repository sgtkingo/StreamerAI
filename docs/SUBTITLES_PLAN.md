# Titulky pro konkrétní verzi filmu nebo epizody

V **Settings → Services → Subtitle sources → Add More** lze nainstalovat
**Webshare Subtitles** a **OpenSubtitles**. Každý doplněk má vlastní připojení.
Přihlášení ke zdroji videí Webshare se pro titulky nepřebírá. Po instalaci
se k titulkům Webshare přihlaste zvlášť. Pro OpenSubtitles zadejte
[klíč aplikace](https://www.opensubtitles.com/en/consumers). Překlad lze zapnout v **Agents → AI subtitle translation**.
Přepis zvuku bez dostupných titulků se zapíná samostatně v podsekci
**Whisper audio transcription**.

## Současný průchod přehrávačem

1. Server ověří oprávnění k přehrávání a přes FFprobe zjistí skutečné stopy.
   Výběr zvuku a titulků sdílejí server a přehrávač v
   [playback-preferences.ts](../packages/contracts/src/playback-preferences.ts).
   Nastavení filmu nebo seriálu má přednost před profilem včetně volby **Off**.
   Jinak při zapnutém **Automatically find subtitles** rozhoduje zvolená
   primární nebo sekundární zvuková stopa. Neznámý zvuk bez výjimky pro titul
   hledání nespustí.
2. Úplná přehratelná textová stopa požadovaného jazyka má přednost. Další
   možností jsou dostupné externí stopy včetně nainstalovaných doplňků.
   Samotná vynucená stopa může obsahovat jen nápisy. Pokud chybí celé dialogy,
   [služba pro externí titulky](../apps/server/src/services/multi-source-subtitle-service.ts)
   zkusí Webshare Subtitles a poté OpenSubtitles, pokud jazyk stále chybí.
   Chybějící nebo odpojenou službu přeskočí. Náhled na dlaždici hledání nespouští.
3. [Adaptér Webshare](../apps/server/src/media-drivers/external-subtitle-service.ts)
   u vlastního videa nejprve zkusí skupinu `subtitles` z `similar_files`.
   Když vhodnou stopu nenajde, použije `search` bez omezení na video,
   seřazené od nejmenších souborů. U jiných zdrojů včetně lokálních souborů
   použije rovnou tento druhý dotaz. Do něj jde normalizovaný název odvozený
   z názvu souboru, případně rok nebo číslo epizody. Cesta, URL videa a ID
   cizího zdroje zůstávají na serveru. [Dokumentace API Webshare](https://webshare.cz/apidoc/)
4. Shoda se kontroluje proti konkrétnímu souboru. Jiný rok, díl nebo odlišné
   označení části se při normalizaci odmítne. Pro automatické zapnutí musí být
   známý jazyk, shoda nesmí být jen překlep a titulky nesmí být vynucené.
   Jazyk se odvozuje z přípon jako `.cz.srt`, `.ces.ass` nebo `.sk.vtt`.
   Soubor bez určeného jazyka lze vybrat ručně. Název sám nezaručuje stejný
   střih ani přesné časování.
5. [OpenSubtitles](../apps/server/src/integrations/open-subtitles.ts) hledá podle
   názvu z katalogu, jazyka a roku filmu nebo čísla řady a dílu. Název souboru
   porovnává server lokálně. Pro automatické zapnutí se musí shodovat označení
   vydání nebo souboru. Jiný střih je možné zvolit ručně. Výsledky hledání se
   v rámci přehrávání sdílejí po jazycích.
6. Klient dostane ID platné pro dané přehrávání. Až při čtení prvního okna
   se ověří připojení a omezení souboru, stáhne se nejvýše 5 MiB a titulky
   se převedou na časované úseky. Další okna používají paměťovou cache.
   Podrobnosti jsou v [popisu přehrávače](PLAYER.md#external-subtitles).

**Rozsah ověření.** Ve veřejném API chyběla u testovacích názvů skupina
`subtitles`, přestože server vrátil `OK`. Pro název
`The Sisters Brothers 2018 WEB-DL.x264.mkv` našel adaptér přes druhý dotaz
český SRT se shodným označením verze. Šlo o metadata bez přihlášení.
Autorizované stažení, dekódování, vazbu na přehrávání a opakované čtení
ověřují testy s náhradními odpověďmi. Z tohoto vzorku nelze odvodit pokrytí katalogu.

## Poskytovatelé a rozsah ověření

| Služba | Co lze ověřit | Doporučený postup |
| --- | --- | --- |
| OpenSubtitles.com | [Oficiální příklad REST API](https://blog.opensubtitles.com/opensubtitles/how-to-build-a-movie-subtitle-finder-cli-with-python-and-the-opensubtitles-api) popisuje klíč aplikace, identifikaci klienta, parametry hledání a limity stahování. | Klíč se ověřuje přes `GET /subtitles`. Používáme klíč aplikace bez přihlášení uživatele. `POST /download` s `file_id` se volá až při čtení stopy. Odkaz zůstane na serveru. Po HTTP 429 se požadavky dočasně pozastaví. |
| Titulky.com | [Pravidla přístupu](https://www.titulky.com/precti-si-FAQ-napovedu-3) omezují automatizaci na podporované nástroje. [Prémiové funkce](https://www.titulky.com/precti-si-vip-napovedu-1) zmiňují Kodi a vlastní doplněk pro Stremio. | Podporu StreamerAI ani veřejné rozhraní pro něj se nepodařilo potvrdit. Nejdříve ověřit u provozovatele povolený způsob připojení, autentizaci, limity a podmínky ukládání. Do té doby ponechat možnost ručního načtení souboru. |

Bez klíče vrátil živý seznam jazyků OpenSubtitles HTTP 200, ale hledání
HTTP 403. Úspěšné připojení a stažení jsme ověřili pomocí simulovaných
odpovědí. S platným klíčem zbývá ověřit limity a pokrytí českých a slovenských
stop u různých vydání stejného filmu a sousedních dílů seriálu.

## Experimenty na Showracku 21. 12. 2026

[Samostatný skript](../scripts/experiments/subtitles.py) používá 12 původních
anglických replik o cestě na nádraží. Překladače dostaly stejný výchozí text.
Pro přepis vznikla nahrávka dvou syntetických hlasů Microsoft David a Zira
s pauzami. Nepoužili jsme video ani titulky z knihovny. Žádná z těchto úloh se
nespouští při přehrávání. Oba dočasné kontejnery Lingarr byly po měření odstraněny.

### Překlad do češtiny

| Cesta | Podmínky | Čas na 12 replik |
| --- | --- | ---: |
| Ollama, Qwen3.5 4B | RTX 4090, první dávka včetně 13,70 s načítání | 15,47 s |
| Ollama, Qwen3.5 4B | Model v paměti, jedna dávka | 1,54 s |
| Ollama, Qwen3.5 4B | Model v paměti, tři dávky po čtyřech | 1,72 s |
| Lingarr 1.5.0, stejný model 4B | Dávka 12, výchozí parametry generování | 57,81 s |
| Lingarr 1.5.0, stejný model 4B | Dávka 12, vypnuté uvažování a teplota 0 | 2,44 s |
| Ollama, Qwen3.8 27B | Pouze CPU, čtyři vlákna, včetně 55,13 s načítání | 141,19 s |

Všechny dokončené varianty zachovaly 12 neprázdných položek ve správném pořadí.
Časy zůstaly mimo model. Přímé volání Ollama 0.40.19 používalo `/api/chat`,
schéma JSON, `think=false` a teplotu 0. Lingarr přes lokální rozhraní
LocalAI volal [kompatibilní rozhraní Ollama](https://docs.ollama.com/api/openai-compatibility)
přes pomocný proces mezi WSL a Windows. Ve druhém měření tento proces doplnil
`reasoning_effort=none` a `temperature=0`. Liší se pokyny pro překlad i síťová
cesta. Rozdíl časů proto nelze připsat čistě režii Lingarr. Původní pokus po
jedné větě jsme po 240 sekundách ukončili u sedmé repliky. Odpovědi z cache
Lingarr za 13 a 30 ms do srovnání nezahrnujeme. Větší model běžel na CPU kvůli
obsazené grafické kartě. DeepL jsme nevolali.

Věta „Then why is it ticking?“ uzavírá dialog o podezřelé krabici. Přímý 4B
model ji přeložil „Potom proč tichne?“, rychlá dávka přes Lingarr „Pak proč
bouchá?“. Model 27B zachoval pointu „Tak proč to tiká?“, ale chyboval ve shodě
„Pomůžeš mi s tím krabicí?“. Jediná scéna nestačí k hodnocení kvality češtiny.
Pro další test dává smysl vlastní řízení nad Ollama s krátkými dávkami,
kontextem scény a kontrolou významu. Automatické zapnutí 4B modelu zatím
nedoporučujeme. Lingarr lze nabídnout uživatelům, kteří ho už provozují.

### Přepis anglického zvuku

Zvuk má 39,01 s a obsahuje 80 slov. Obě varianty běžely na CPU se čtyřmi
vlákny a načetly model z disku. Poměr času zpracování k délce zvuku označujeme
RTF. Pro whisper.cpp měříme celý běh CLI včetně otevření WAV. U faster-whisper
začíná měření nad dekódovaným PCM před vytvořením modelu. Časy nezahrnují
syntézu hlasu ani stahování modelů.

| Nástroj a model | Čas | RTF | Chyby slov | Medián / maximum odchylky začátku |
| --- | ---: | ---: | ---: | ---: |
| whisper.cpp 1.8.3, `ggml-small-q5_1.bin` | 13,38 s | 0,343 | 0 z 80 | 200 / 1 000 ms |
| faster-whisper 1.2.1, small INT8, CTranslate2 4.9.4 | 5,84 s | 0,150 | 0 z 80 | 205 / 285 ms |

Oba nástroje vrátily 15 úseků. Po odstranění interpunkce a rozdílů ve velikosti
písmen byla chybovost slov nulová. Porovnali jsme 12 začátků se stejnou pozicí
prvního slova. Referencí je začátek vloženého zvukového klipu, který může
obsahovat ticho před řečí. U skutečných filmů očekáváme těžší podmínky.
Na tomto vzorku byl faster-whisper 2,29× rychlejší. Pro první integraci
doporučujeme využít distribuované whisper.cpp a před volbou dalšího procesu
ověřit delší úseky s hudbou, ruchy a souběžným překódováním.

### Opakování měření

Skript zapisuje WAV a JSON do aktuální složky. Pro každý pokus použít vlastní
pracovní adresář. Na Showracku zůstaly výstupy v `~/StreamerAI-subtitles-20261221`.

- `python subtitles.py translate` používá lokální Ollama na portu 11434 a
  `qwen3.5:4b`. Pro větší variantu nastavit `PILOT_MODEL=qwen3.8:27b` a
  `PILOT_CPU=1`. Zvlášť vyhodnotit čas načtení uložený v odpovědi.
- `python subtitles.py lingarr` volá [HTTP API](https://lingarr.com/developers/http-api.html)
  připravené lokální testovací instance na portu 19876. Použít čistou cache,
  dávkování do 12 řádků a pouze místní model. Skript nemění nastavení služby.
- `python subtitles.py speech` potřebuje Windows s oběma hlasy, CLI ve
  `whisper/Release/whisper-cli.exe` a vícejazyčný model pod názvem `small.bin`.
  Použili jsme stejné verze a ověřené součty jako [distribuce](../scripts/distribution/speech-runtime.mjs)
  a [správce modelů](../apps/server/src/services/speech.ts). Do samostatného
  prostředí Pythonu patří `faster-whisper==1.2.1`, `ctranslate2==4.9.4`, NumPy a
  místní kopie [Systran/faster-whisper-small](https://huggingface.co/Systran/faster-whisper-small)
  v adresáři `faster-small`. Vstup je mono PCM 16 kHz, 16 bitů.

## Fáze 2 – překlad existujících titulků

V průvodci domácnosti následuje po volbě agenta krok **Titulky a hlas**.
Při prvním nastavení se pro vestavěný model a běžné modely Ollamy předvolí
automatický překlad se slovníkem. U externích služeb a předplatných správce
překlad zapíná výslovně. Uložené volby mají při opakovaném průchodu přednost.
Přepis ze zvuku a hlasové vyhledávání lze připravit i bez agenta. Průvodce
zobrazí velikost vybraných modelů včetně potřebného běhového prostředí
a vyžádá si jeden souhlas. Stahování pokračuje na pozadí.

V **Agents → AI subtitle translation** může správce zapnout samostatný
[překladový modul](../apps/server/src/services/subtitle-translation.ts) pro
domácnost. Výchozí stav je vypnuto. Je možné zadat vlastní nainstalovaný
model, případně ponechat model nastavený pro Ollamu. Velikost dávky je
1 až 16 replik, výchozí hodnota 8. Nastavení vyhledávacího agenta se nemění.

V **Start translation** lze pro každý překladač zvolit **Auto** při chybějících
preferovaných titulcích nebo **Manual** pro spuštění bleskem v nabídce
**Subtitles**. Výchozí volba je Auto pro **Dedicated local Ollama** a Manual
pro **Same as global agent**. Globální agent použije stávající připojení včetně
podporovaných API, Codex CLI a Claude CLI. Vypnutý agent ani MCP překlad
nenabízejí. Poskytovatel může získat text a účtovat použití. Přehrávač proto
u blesku uvádí poskytovatele. Po změně agenta je nutné načíst novou nabídku.
Do požadavku nevkládáme historii chatu ani nástroje Streameru.

Cílový jazyk určuje titul nebo profil podle zvoleného zvuku. Volba **Off**
brání automatickému spuštění. Pro ruční překlad se pak nabídne primární
jazyk zvuku z profilu. Po neúspěšném dohledání hotových titulků se vybere dostupná
textová stopa ve známém jazyce. Přednost má jazyk zvuku a potom angličtina.
Vynucené, nejisté a obrazové stopy se vynechají. Soubor načtený ručně
v prohlížeči zůstává v prohlížeči. Pokud žádná předloha nevyhovuje,
přehrávač překlad nenabídne.

Přehrávač začíná 30sekundovým úsekem u aktuální scény. U samostatné místní
Ollamy a vestavěného modelu se známou délkou videa pak postupně překládá až
do konce a doplní i vynechaný začátek. Při posunu dostane přednost nová scéna.
Poskytovatel může účtovat překlad celé stopy, i když divák přehraje jen pár sekund.
Na možné náklady upozorňuje nastavení AI překladu i nabídka titulků v přehrávači.
Při neznámé délce videa
zůstává dostupný jen průběžný překlad.

Server ukládá průběh do `generated-subtitles/translations` v datovém adresáři.
Po přepnutí stopy nebo ukončení přehrávání se práce zastaví. Při dalším spuštění
lze pokračovat se stejnou předlohou. Po dokončení všech úseků server uloží SRT
a kontrolní součet. Přehrávač načte celou stopu najednou. Pro další přehrávání
stačí stejný profil, verze videa, epizoda a cílový jazyk. Původní předloha
ani připojení k modelu už nejsou potřeba. Původní titulky v cílovém jazyce
mají nadále přednost.

U samostatné Ollamy server přes `/api/show` ověří místní model.
Doporučujeme používat vlastní důvěryhodnou instanci Ollamy. Tento režim
nepřepíná na cloud. Do `/api/chat` jdou jazykové pokyny, očíslované
texty a nejvýše dvě předcházející repliky ze stejného úseku. Volitelně
přidáváme údaje o díle a odpovídající hesla ze slovníčku. Časy doplňuje
server. Při chybě formátu nebo pořadí se dávka jednou rozdělí. Při dalším
selhání přehrávač zobrazí chybu a uživatel může zvolit originál. Pro rychlé opakování
si překladač navíc drží v paměti až 512 replik jednoho přehrávání. Zrušení přehrávání nebo
změna nastavení zruší i běžící požadavky.

Při zkoušce na filmu Tears of Steel místní Qwen3.5 4B zpracoval 76 replik
v 18 požadavcích na překlad. Ověřili jsme zachování časů a shodu replik
přes hranice úseků. V oslovení postav zůstaly chyby ve skloňování.

### Jak překlad zachovává názvosloví díla

**Use title context** přidá k replikám ověřený název, původní název,
rok, typ díla, až 480 znaků popisu a dostupné číslo řady a dílu.
Samostatná Ollama má tuto volbu ve výchozím stavu zapnutou. U globálního
agenta ji správce zapíná výslovně, protože může jít o externí službu.
Bez ověřeného titulu překladač dál pracuje jen s dialogy.

[Slovníček](../apps/server/src/services/subtitle-glossary.ts) vybírá ke každé
replice nejvýše čtyři hesla, celkem osm na dávku. Pro překlad z angličtiny
do češtiny obsahuje krátké názvy ze světa Harryho Pottera, Středozemě,
Star Wars a Narnie. Model může navrhnout další dvojice ve stejné odpovědi.
Nová dvojice se použije v dalších úsecích až po potvrzení ve dvou replikách
s různými časy. Slovníček zanikne s přehráváním. Model může při překladu
jména skloňovat.

**Offline movie glossary** v **Admin → Agent → AI subtitle translation**
je po zapnutí kontextu ve výchozím stavu aktivní. K ověřenému filmu
či seriálu vybere slovníček podle jazyka titulků a překladu. Filmy podporují
směr angličtina → čeština, seriál Harry Potter (2026) oba směry.
Bez shody pokračuje překlad bez balíčku.
Slovníček se instaluje i aktualizuje s aplikací. V části **Features and
dictionaries** lze přes **My dictionary** přidat vlastní CSV pro konkrétní
filmy nebo všechny tituly. Vlastní hesla mají přednost a jsou uložená
u účtu. [Filmové slovníčky](SUBTITLE_GLOSSARIES.md) popisují formát CSV,
prohlížení dostupných hesel, měření na 1 000 filmech i přípravu dat.

**Look up names on Wikipedia** je ve výchozím stavu vypnuté. Vyžaduje
i povolenou Wikipedii v nastavení Harness. Po zahájení překladu vyhledáme
podle názvu a roku článek odpovídající typu díla. Z prvních nejvýše 500
odkazů sestavíme dvojice názvů podle jazykových verzí článků. Při nejasné
shodě nebo po 6,5 sekundy čekání pokračujeme bez nich. Wikipedie nedostává
repliky, popis díla ani název souboru.

### Kdy se hodí Lingarr

Lingarr je v Marketplace ve skupině **Subtitles** označen jako **Planned**.
Lze jej rezervovat. Instalace ani zpracování knihovny se zatím nespouštějí.

Pro dávkové doplňování knihovny před sledováním nabízí Lingarr hotové
[napojení na Sonarr a Radarr, frontu pracovních úloh a pořadí záložních překladačů](https://github.com/lingarr-translate/lingarr/blob/main/Settings.MD).
Pro průběžný překlad ve StreamerAI lze vlastnímu modulu předat jen právě
potřebný úsek a přerušit výpočet při změně stopy. Při stejném modelu nelze
z použití Lingarr samotného vyvozovat kvalitnější češtinu.

| Varianta | Přínos | Co ověřit před nasazením |
| --- | --- | --- |
| Vlastní řízení překladu nad lokálním modelem | [Ollama](https://docs.ollama.com/capabilities/structured-outputs) i [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md) umějí omezit strukturu odpovědi. Lze využít [stávající instalaci](INFERENCE.md) a samostatný požadavek bez historie chatu či nástrojů. | Na delší ukázce změřit konzistenci oslovení a souběh s přehráváním. Výsledky hledání filmů nevypovídají o kvalitě překladu. |
| [Lingarr](https://github.com/lingarr-translate/lingarr) jako volitelná samostatná služba | Nabízí lokální i vzdálené překladače. [HTTP API](https://lingarr.com/developers/http-api.html) umožňuje předat dávku textů přes `POST /api/Translate/content` bez připojení adresáře s filmy. | Ověřit mapování vrácených řádků, chování při zrušení, ukládání obsahu a provoz dalšího procesu na Windows i v Dockeru. |
| Externí překlad | [DeepL API](https://developers.deepl.com/api-reference/translate/request-translation) přijímá pole textů a [kontext okolních vět](https://developers.deepl.com/docs/learning-how-tos/examples-and-guides/how-to-use-context-parameter). Alternativou je vzdálený jazykový model se stejnou kontrolou výsledku jako u lokální inference. | Pouze po výslovném zapnutí pro daného poskytovatele. Předem odhadnout objem a cenu, nastavit rozpočet, časový limit a pravidla uchování dat. Z lokální chyby automaticky nepřecházet do cloudu. |

### Další vývoj

1. Když není dostupná úplná stopa v cílovém jazyce, vybrat úplnou výchozí
   stopu odpovídající verzi filmu. Preferovat jazyk dialogu. Vynechat stopy
   pouze pro nápisy. Text získat přes [SubtitleService](../apps/server/src/services/subtitle-service.ts).
   Obrazové PGS a VobSub by vyžadovaly samostatné OCR.
2. Ponechat časy a formátování na serveru. Přidělit každému úseku stabilní
   identifikátor. Poslat dávku například 8 replik a několik okolních vět
   pouze jako kontext. Velikost přizpůsobit rozpočtu tokenů. Požadovat jen
   dvojice `{id, text}`. Pro stejnou epizodu sdílet slovník jmen a oslovení.
   Vstupní text zpracovávat jako data bez možnosti volat nástroje.
3. Vyžadovat přesně jednu odpověď pro každé ID. Odmítnout chybějící či cizí
   řádky, prázdný text, vložené značky a neúnosnou délku. Chybnou část
   zkusit jednou v menší dávce. Při dalším selhání ponechat původní stopu
   a rozpracovaný výsledek neoznačovat za hotový.
4. Začít u aktuální pozice a připravovat následující okno. Hraniční úseky
   překládat jen jednou. Hotovou stopu označit jako strojový překlad, uvést
   zdrojový jazyk a zachovat volbu originálu. Po přepnutí jazyka respektovat
   novou volbu, i když původní úloha doběhne později.

## Filmový test na místním počítači

[Film Tears of Steel od Blender Foundation](https://mango.blender.org/download/)
jsme stáhli přes [OfflineDownloadManager](../apps/server/src/services/offline-download-manager.ts)
v izolované instanci Streameru s dočasným adaptérem pro jedinou
[oficiální kopii 720p](https://download.blender.org/demo/movies/ToS/tears_of_steel_720p.mov).
[Anglické titulky](https://download.blender.org/demo/movies/ToS/subtitles/TOS-en.srt)
pocházejí ze stejného zdroje. Přístup SSH na Showrack se při přenosu přerušil.
Všech osm níže uvedených běhů proto proběhlo na místním Intel Core i7-13700H
se čtyřmi vlákny CPU. Měření na syntetickém dialogu výše proběhlo na jiném stroji.

Délka zvuku byla 734,09 s. Poslední ze 76 replik SRT končí v čase 09:27.
Sloupec „Závěr“ počítá slova v úsecích začínajících od 09:30, tedy po třech
sekundách rezervy. WER je počet vložení, vynechání a záměn slov dělený
363 slovy reference po normalizaci. Vložená slova mohou zvýšit WER nad 100 %.
Filmové titulky mohou věty krátit, proto WER zde vyjadřuje odchylku od SRT.
Před závěrem porovnáváme jen výstup s počátkem úseku před 09:30.

| Nástroj | Varianta | Doba | WER celkem | WER před závěrem | Závěr |
| --- | --- | ---: | ---: | ---: | ---: |
| whisper.cpp | Bez VAD | 175,24 s | 187,3 % | 28,9 % | 576 |
| whisper.cpp | Bez VAD a předchozího textu | 147,87 s | 35,0 % | 32,0 % | 11 |
| whisper.cpp | Výchozí VAD | 30,83 s | 46,3 % | 46,3 % | 0 |
| whisper.cpp | Citlivější VAD | 42,33 s | 35,8 % | 35,8 % | 0 |
| faster-whisper | Bez VAD | 98,90 s | 27,0 % | 25,6 % | 5 |
| faster-whisper | Bez VAD a předchozího textu | **85,13 s** | **22,6 %** | **22,3 %** | 1 |
| faster-whisper | Výchozí VAD | 29,83 s | 39,7 % | 39,7 % | 0 |
| faster-whisper | Citlivější VAD | 30,09 s | 33,1 % | 33,1 % | 0 |

**Pro další filmový pilot doporučujeme faster-whisper s vypnutým přebíráním
předchozího textu.** Na této ukázce se nejvíce přiblížil referenci. Původní
whisper.cpp opakoval během závěru dřívější repliku. Detekce řeči (VAD) závěr
vyčistila u obou nástrojů a zrychlila běh, ale za cenu chybějících slov.
Pro stroje se stávajícím whisper.cpp stojí za zkoušku citlivější VAD.
Před výběrem výchozího režimu je potřeba více filmů i ruční kontrola
časování. Každý údaj je jeden běh na sdíleném počítači. Rozdíly v čase
zahrnují zatížení stroje, načtení modelu i rozdílnou kvantizaci.

### Kontrolní měření filmu na Showracku

Po obnovení SSH jsme na Showracku (AMD EPYC 9474F, čtyři vlákna CPU)
zopakovali dvě varianty každého nástroje. Kontrolní součty SHA-256 zvuku,
titulků, skriptu a modelu Silero se shodovaly s místními. Běhy probíhaly
postupně. Výstupy jsou v `~/StreamerAI-subtitles-20261221/tos-*.json`.

| Nástroj | Varianta | Doba | WER celkem | WER před závěrem | Závěr |
| --- | --- | ---: | ---: | ---: | ---: |
| whisper.cpp | Bez VAD a předchozího textu | 147,86 s | 35,0 % | 32,0 % | 11 |
| faster-whisper | Bez VAD a předchozího textu | **81,62 s** | **24,0 %** | **23,1 %** | 3 |
| whisper.cpp | Citlivější VAD | 43,99 s | 35,8 % | 35,8 % | 0 |
| faster-whisper | Citlivější VAD | 23,36 s | 32,5 % | 32,5 % | 0 |

U variant bez předchozího textu zpracoval faster-whisper na Showracku
film 1,81× rychleji a vykázal 87 odchylek oproti 127 u whisper.cpp.
Citlivější VAD odstranila slova v závěru. U faster-whisper ale zvýšila
celkový počet odchylek na 118. Oba stroje tak pro tento film vedou
ke stejnému doporučení.

### Oprava přepisu lokálním modelem na Showracku

Tento experiment s úpravou přepisu běží odděleně od přehrávače. Vstupem je stejných 72 úseků faster-whisper bez VAD a bez
návaznosti na předchozí text z měření na Showracku (81,62 s).

[Skript](../scripts/experiments/refine.py) posílá místní Ollamě po osmi úsecích.
Kontrolní běh obsahuje jen aktuální dávku. Kontextová varianta přidává čtyři
předchozí úseky a vlastní shrnutí [synopse od autorů](https://mango.blender.org/production/mango-synopsis/).
Model může opravit chybu rozpoznání nebo doplnit chybějící slovo. Skript odmítá
úpravy s více než dvěma změnami slov v úseku a nepřebírá od modelu časy.
Referenční SRT se čte pouze při výpočtu skóre.

| Úprava | Čas navíc | Změněné úseky | Odchylky / 363 slov | WER |
| --- | ---: | ---: | ---: | ---: |
| Samotný přepis | 0 s | 0 | 87 | 24,0 % |
| Qwen3.5 4B, bez kontextu | 1,80 s | 0 | 87 | 24,0 % |
| Qwen3.5 4B, s kontextem | 3,53 s | 2 | 89 | 24,5 % |
| Qwen3.8 27B, bez kontextu | 156,39 s | 2 | 88 | 24,2 % |
| Qwen3.8 27B, s kontextem | 203,19 s | 1 | 88 | 24,2 % |
| Qwen3.5 4B, pouze jména s kontextem | 0,56 s | 4 | 84 | 23,1 % |

Časy začínají po zahřátí modelu. Pro 27B jsme vynutili čtyři vlákna CPU,
u 4B volila zařízení Ollama. Časy tedy nesrovnávají jen velikost modelu.
Všech pět výstupů zachovalo časy všech 72 úseků. V závěru zůstala tři
slova navíc. Přepis neměl k dispozici zvuk pro druhé rozpoznání chybějící řeči.

Volná korektura měnila i správně rozpoznané výrazy. Po kontrole prvních výsledků
jsme na témže filmu přidali průzkumnou variantu omezenou na jména. Model ze
synopse získal jména Thom a Celia. Skript nabídl jen slova s velkým počátečním
písmenem, shodným prvním písmenem a vzdáleností jednoho znaku.
Model posoudil předchozí dialog a schválil čtyři opravy Tom → Thom.
Odchylek vůči redakčnímu SRT ubyly tři. Jde o výsledek na jednom známém filmu.
Pro další test doporučujeme ověřit opravy jmen na jiných filmech a u nejasných
vět znovu rozpoznat příslušný zvuk. Automatické domýšlení replik nedoporučujeme.

V adresáři s `film.py`, výsledkem `tos-faster-independent.json`, WAV a SRT
spustit `python refine.py`, `python refine.py --large-cpu` a
`python refine.py --names`. Vyžadují spuštěnou lokální Ollamu a příslušné modely.
Při opakování se přepíší pouze výstupy `tos-edited-*.json` dané varianty.

### Opakování filmového testu

Ve složce se stejnými modely jako v předchozím pokusu uložit anglické titulky
jako `tos.srt`. Převést zvuk přes `ffmpeg -i tears_of_steel_720p.mov -vn -ac 1 -ar 16000 -c:a pcm_s16le tos.wav`.
Pro whisper.cpp stáhnout [Silero VAD 6.2.0](https://huggingface.co/ggml-org/whisper-vad/tree/main)
jako `silero.bin`. Spustit [film.py](../scripts/experiments/film.py) ve stejném
prostředí Pythonu. Výstupní JSON obsahuje metriky a segmenty. Do repozitáře
se neukládá médium ani přepis.

Oba nástroje mají nastaven jazyk `en` a šířku hledání 5. Pro omezení návaznosti
používáme `-mc 0` u whisper.cpp a `condition_on_previous_text=False`
u faster-whisper. Citlivější VAD používá práh 0,2, minimum řeči 120 ms,
minimum ticha 700 ms a rozšíření okrajů o 400 ms. Výchozí hodnoty VAD se
mezi nástroji liší.

## Fáze 3 – přepis mluveného slova

Vlastník otevře **Agents → AI subtitle translation → Whisper audio transcription**,
zvolí **Enable audio transcription** a potvrdí velikost stahování. Poté může stránku
opustit. Průběh stahování, instalace a ověřování je vidět i po návratu.
Přepis funguje nezávisle na překladu i hlasovém vyhledávání.

- Server jednorázově stáhne přibližně 635 MB na Windows x64 nebo 671 MB na
  Linuxu x64. Součástí je [přenosný Python](https://github.com/astral-sh/python-build-standalone),
  [faster-whisper](https://github.com/SYSTRAN/faster-whisper) a
  [vícejazyčný model Small](https://huggingface.co/Systran/faster-whisper-small).
  [Seznam balíčků](../apps/server/src/services/faster-whisper-lock.json)
  určuje verze, přesné velikosti a SHA-256. Instalace kontroluje všechny soubory,
  používá pouze stažené binární balíčky a před zpřístupněním načte model.
  Adresář `transcription` v datovém úložišti musí umožňovat spouštění programů.
  V Dockeru používejte trvalý svazek s daty serveru.
- Pokud chybějí veškeré titulky a existuje zvuková stopa, v nabídce
  **Subtitles** zvolte tyrkysový blesk **Generate subtitles**. Žlutý blesk
  zůstává vyhrazený překladu. Vložené stopy včetně obrazových a vynucených,
  dohledané externí titulky i soubor otevřený v prohlížeči skryjí nabídku
  prvního přepisu. Už uložený přepis zůstává dostupný.
- [Přepis](../apps/server/src/services/subtitle-transcription.ts) čte vybranou
  zvukovou stopu znovu od začátku přes FFmpeg, takže síťový zdroj může
  přenést další kopii videa. Převádí ji na mono PCM 16 kHz a posílá přes rouru
  lokálnímu procesu. Známý jazyk určuje stopa, jinak ho odhaduje model.
  Používáme CPU INT8, čtyři vlákna, šířku hledání 5, časování slov,
  `condition_on_previous_text=False` a `vad_filter=False`.
  Přepis nepoužívá překladač, kontextový model ani popis filmu.
- První dávka pokrývá 30 sekund, další po 120 sekundách. Na okrajích používáme
  dvě sekundy zvuku navíc a slova přiřazujeme podle jejich středu. Prohlížeč
  zobrazuje hotové úseky průběžně. Po přetočení dopředu mohou titulky chvíli chybět.
  Volba **Off**, změna zvuku nebo ukončení přehrávání zruší nedokončenou práci.
  Server ukládá hotový neprázdný přepis s časováním do adresáře
  `generated-subtitles` v datovém úložišti. Zvuk na disk neukládá.
  Při dalším přehrání stejného zdroje a zvukové stopy zvolte **Generated subtitles**.
  Volba **Regenerate subtitles** s tyrkysovým bleskem spustí nový přepis.
  Předchozí soubor se nahradí až po úspěšném dokončení a zápisu nového přepisu.

Při zkoušce přes HTTP na místním Windows x64 se stejnou kopií Tears of Steel
dorazila první půlminuta po 5,66 s. Celých 734,09 s zvuku bylo hotovo za
125,13 s v sedmi dávkách. Vzniklo 82 časovaných úseků, WER oproti SRT bylo
24,8 % (90 odchylek z 363 slov), v závěru zůstalo jedno slovo navíc.
Na stroji současně běžely testy. Jde o jeden běh, s jiným zvukem či vytížením
se mohou čas a přesnost lišit. Jednorázové stažení a načtení modelu jsme
ověřili na Windows x64 i v linuxovém kontejneru x64.

## Společné provozní podmínky a vyhodnocení

Obě fáze provozovat mimo požadavek na manifest. Stav úlohy vázat na
oprávnění k přehrávání, revizi média, zdrojovou stopu, jazyky, model a verzi
nastavení. Omezit počet souběžných úloh, dát přednost přehrávání a při přetočení
zrušit nepotřebnou práci. Výsledek bez stabilního ID média ponechat jen po dobu
přehrávání. Nesdílet mezi účty. Neukládat repliky, zvuk ani přístupové údaje do
logů či synchronizace. Trvalou cache zavést až po ověření podmínek zdroje.

Pro další pilot použít povolené filmové ukázky se známým přepisem a překladem.
Porovnat čas do prvních titulků, předstih před videem, dopad na překódování,
RAM, VRAM a cenu za hodinu. U překladu požadovat zachování všech ID a časů,
ručně hodnotit význam, jména, tykání a vykání i rychlost čtení. U přepisu měřit
chybovost slov, odchylku začátků a konců od ruční reference a falešné repliky
v tichu. Zvlášť ověřit odpojení poskytovatele, zrušení přehrávání a nulový
odchozí provoz s textem a zvukem v čistě lokálním režimu.
