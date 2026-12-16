1. Ve službě Local folders and drives nefunguje tlačítko Select Folder - nic neotevře. Také z toho není jasné kam se bude stahovat obsah přes Streamer.

2. Defaultní nastavení Reports bug: Odešli bud na Github a zároven do Admin centra. 

Set STREAMERAI_GITHUB_REPO and STREAMERAI_ISSUES_PAT on the server to enable publishing.
Tyto proměnné musí být součástí appky při sestavení přes originální Github repo. Při custom sestavení budou v env.

3. Cloudflare Tunnel přesun do menu baru pod Configuration -> Connection (ikona vysílače)

4. Chce updates musí ukázat Up to date když je OK. Stahování aktualizace by mělo mít download bar

5. Dopln ikonky do Household Administration (třeba Cloud), uprav report bug tak aby tam šlo nativně přiložit screen přes Ctrl+C

6. Report Bug dej i na hlavní stránku výběru profilu

7. Chhose home server dej na hlavní stránku s profily, ne do profile menu

8. Při klinutí na automaticky nalezený server při výběru Household dostávám: 
Could not connect
net::ERR_ADDRESS_UNREACHABLE

Pokd zadám IP ručně, tak připojení projde, ale server klienta zapomněl a chce ho znovu přidat.

Také ještě uprav UI/UX chybové hlášky.

9. Když se chci připojit přes Clienta, tak kliknutí na automaticky nalezený server vypíše červený ERROR CONNECTION

10. Animace se zastavili i bez zapnuté Optimalizace. Optimalizace by měla vypnout jen animace spojené s Theme.

11. Clouflare Tunnel průvodce by si mohl sám stáhnout a nainstalovat Cloudflare One Client - případně jej i nakonfigurovat

