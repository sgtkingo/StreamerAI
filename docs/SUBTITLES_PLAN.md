# Titulky pro konkrétní verzi filmu nebo epizody

První verze dohledává chybějící textové titulky přes připojený Webshare.
Další poskytovatelé, překlad a přepis zvuku jsou návrh. Tato změna neinstaluje
modely, nespouští přepis a neposílá text titulků ani zvuk překladové službě.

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
   zkusí připojený Webshare. Kontrola dostupnosti na dlaždici hledání nespouští.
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
5. Klient dostane ID platné pro dané přehrávání. Až při čtení prvního okna
   se ověří připojení a omezení souboru, stáhne se nejvýše 5 MiB a titulky
   se převedou na časované úseky. Další okna používají paměťovou cache.
   Podrobnosti jsou v [popisu přehrávače](PLAYER.md#external-subtitles).

**Rozsah ověření.** Ve veřejném API chyběla u testovacích názvů skupina
`subtitles`, přestože server vrátil `OK`. Pro název
`The Sisters Brothers 2018 WEB-DL.x264.mkv` našel adaptér přes druhý dotaz
český SRT se shodným označením verze. Šlo o metadata bez přihlášení.
Autorizované stažení, dekódování, vazbu na přehrávání a opakované čtení
ověřují testy s náhradními odpověďmi. Z tohoto vzorku nelze odvodit pokrytí katalogu.

## Další zdroje

| Služba | Co lze ověřit | Doporučený postup |
| --- | --- | --- |
| OpenSubtitles.com | [Oficiální příklad REST API](https://blog.opensubtitles.com/opensubtitles/how-to-build-a-movie-subtitle-finder-cli-with-python-and-the-opensubtitles-api) popisuje klíč aplikace, identifikaci klienta, dotaz podle jazyka, čísla dílu a otisku videa i kvóty stahování. | Nejvhodnější další adaptér pro již existující `SubtitleProvider`. Zaregistrovat aplikaci, klíč uložit do serverového trezoru. Přes `GET /subtitles` hledat podle stabilního ID, pokud je k dispozici, jinak podle názvu, roku a epizody. Ověřit verzi vydání. `POST /download` s `file_id` volat až po výběru. Krátkodobý odkaz i token držet na serveru. Respektovat zbývající kvótu a při 429 pozastavit dotazy. |
| Titulky.com | [Pravidla přístupu](https://www.titulky.com/precti-si-FAQ-napovedu-3) omezují automatizaci na podporované nástroje. [Prémiové funkce](https://www.titulky.com/precti-si-vip-napovedu-1) zmiňují Kodi a vlastní doplněk pro Stremio. | Podporu StreamerAI ani veřejné rozhraní pro něj se nepodařilo potvrdit. Nejdříve ověřit u provozovatele povolený způsob připojení, autentizaci, limity a podmínky ukládání. Do té doby ponechat možnost ručního načtení souboru. |

Při pilotu OpenSubtitles použít několik verzí stejného filmu a sousední díly seriálu.
Změřit, kolik správných českých a slovenských stop přibude po neúspěchu Webshare
a kolik stažení připadne na jeden použitelný výsledek. Otisk počítat jen tam,
kde lze přečíst potřebné rozsahy bez stažení celého videa. Přístup k oběma
službám byl posouzen podle dokumentace, bez testu s přihlašovacími údaji.

## Fáze 2 – překlad existujících titulků

**Doporučení pro první prototyp** je vlastní malá služba nad existujícími
časovanými úseky a lokální inferencí. Uživatel tak může začít se stávajícím
serverem. Stejnou sadu ukázek porovnat s Lingarr a jednou externí službou.

| Varianta | Přínos | Co ověřit před nasazením |
| --- | --- | --- |
| Vlastní řízení překladu nad lokálním modelem | [Ollama](https://docs.ollama.com/capabilities/structured-outputs) i [llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md) umějí omezit strukturu odpovědi. Lze využít [stávající instalaci](INFERENCE.md) a samostatný požadavek bez historie chatu či nástrojů. | Na instalované verzi ověřit podporu schématu. Vyzkoušet stávající 4B model, změřit rychlost, konzistenci oslovení a souběh s přehráváním. Výsledky hledání filmů nevypovídají o kvalitě překladu. |
| [Lingarr](https://github.com/lingarr-translate/lingarr) jako volitelná samostatná služba | Nabízí lokální i vzdálené překladače. [HTTP API](https://lingarr.com/developers/http-api.html) umožňuje předat dávku textů přes `POST /api/Translate/content` bez připojení adresáře s filmy. | Ověřit mapování vrácených řádků, chování při zrušení, ukládání obsahu a provoz dalšího procesu na Windows i v Dockeru. |
| Externí překlad | [DeepL API](https://developers.deepl.com/api-reference/translate/request-translation) přijímá pole textů a [kontext okolních vět](https://developers.deepl.com/docs/learning-how-tos/examples-and-guides/how-to-use-context-parameter). Alternativou je vzdálený jazykový model se stejnou kontrolou výsledku jako u lokální inference. | Pouze po výslovném zapnutí pro daného poskytovatele. Předem odhadnout objem a cenu, nastavit rozpočet, časový limit a pravidla uchování dat. Z lokální chyby automaticky nepřecházet do cloudu. |

### Návrh zpracování

1. Když není dostupná úplná stopa v cílovém jazyce, vybrat úplnou výchozí
   stopu odpovídající verzi filmu. Preferovat jazyk dialogu. Vynechat stopy
   pouze pro nápisy. Text získat přes [SubtitleService](../apps/server/src/services/subtitle-service.ts).
   Obrazové PGS a VobSub by vyžadovaly samostatné OCR.
2. Ponechat časy a formátování na serveru. Přidělit každému úseku stabilní
   identifikátor. Poslat dávku například 10–20 replik a několik okolních vět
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

## Fáze 3 – přepis mluveného slova

Přepis spustit až při chybějící použitelné textové předloze a po zapnutí
uživatelem. Nejdřív vytvářet titulky v jazyce řeči. Překlad do češtiny nebo
slovenštiny případně provede fáze 2.

| Řešení | Doporučené využití |
| --- | --- |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | První lokální prototyp. StreamerAI již [distribuuje whisper-cli](../scripts/distribution/speech-runtime.mjs) a umí ověřit vícejazyčný model. [CLI podporuje JSON, SRT i VTT](https://github.com/ggml-org/whisper.cpp/blob/master/examples/cli/README.md). Pro časování použít JSON. Detekce řeči vyžaduje samostatný model VAD. |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | Porovnat na serveru s GPU nebo CPU v režimu INT8. Podporuje časy slov a filtr detekce řeči. Pro běh ve zvláštním procesu lze vyzkoušet [Whisper ASR Webservice](https://ahmetoner.com/whisper-asr-webservice/endpoints/) s `POST /asr?task=transcribe&output=json`. Náklady navíc tvoří služba, model a kompatibilita ovladačů. |

[Hlasové vyhledávání](../apps/server/src/services/speech.ts) dnes přijímá nejvýše
30 sekund zvuku a vrací prostý text bez časů. Zachovat jeho limit. Znovu použít
instalaci nástroje a správu modelu, pro film vytvořit samostatnou úlohu.

- Přes [FFmpeg](../apps/server/src/services/playback-media-engine.ts) vybrat konkrétní
  zvukovou stopu a po částech převést na mono PCM 16 kHz, 16 bitů. První pokus
  s úseky po 30 sekundách a překryvem 2 sekundy. Pracovat s časem prvního
  dekódovaného vzorku kvůli posunu zvuku proti videu. Službě mimo server
  předávat jen potřebný zvuk, nikdy soukromý odkaz, cestu nebo token.
- Z časů segmentů vytvořit absolutní milisekundy, sjednotit překryvy a dělit
  věty podle pauz a čitelnosti. Otestovat ticho, hudbu, překrývající se řeč,
  změny jazyků a přetočení doprostřed věty. Výstup označit jako automatický přepis.
- Na pomalém stroji nabídnout zpracování předem. Pro průběžný režim změřit
  poměr doby zpracování k délce zvuku včetně případného překladu. Pokud
  dlouhodobě dosahuje 1 nebo více, přehrávání by přípravu titulků dohnalo.

## Společné provozní podmínky a vyhodnocení

Obě budoucí fáze provozovat mimo požadavek na manifest. Stav úlohy vázat na
oprávnění k přehrávání, revizi média, zdrojovou stopu, jazyky, model a verzi
nastavení. Omezit počet souběžných úloh, dát přednost přehrávání a při přetočení
zrušit nepotřebnou práci. Výsledek bez stabilního ID média ponechat jen po dobu
přehrávání. Nesdílet mezi účty. Neukládat repliky, zvuk ani přístupové údaje do
logů či synchronizace. Trvalou cache zavést až po ověření podmínek zdroje.

Pro pilot použít vlastní nebo povolené ukázky se známým přepisem a překladem.
Porovnat čas do prvních titulků, předstih před videem, dopad na překódování,
RAM, VRAM a cenu za hodinu. U překladu požadovat zachování všech ID a časů,
ručně hodnotit význam, jména, tykání a vykání i rychlost čtení. U přepisu měřit
chybovost slov, odchylku začátků a konců od ruční reference a falešné repliky
v tichu. Zvlášť ověřit odpojení poskytovatele, zrušení přehrávání a nulový
odchozí provoz s textem a zvukem v čistě lokálním režimu.
