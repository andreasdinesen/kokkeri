# Kokkeri 🍳

Dit eget lokale opskrifts-bibliotek – et selvhostet alternativ til Paprika 3,
bygget som **rune** til [Yggdrasil Panel](https://yggdrasilpanel.com).
Én YAML-fil installerer hele appen i en container: Node.js-server + webapp +
SQLite. **Ingen npm-afhængigheder, ingen CDN – alt kører lokalt.**

## Funktioner

- **Opskrifter**: bibliotek med billeder, kategorier, tags, favoritter og
  1-5-stjerners vurdering. Søgning i titel, ingredienser og tags.
- **»Skal prøves«**: sæt bogmærket 🔖 på en opskrift, du en dag vil give et forsøg.
  Listen hentes frem igen med chippen *🔖 Skal prøves* i filtrene, fra tallet på
  overblikket eller med ⌘K. Når du er kommet igennem kogetilstanden, ryger den
  af listen af sig selv — den er jo prøvet nu.
- **Import fra URL**: indsæt et link til en opskrift (Valdemarsro, Arla,
  Madens Verden m.fl.) – Kokkeri læser selv siden (schema.org/Recipe som
  JSON-LD *og* microdata), trækker titel, ingredienser, fremgangsmåde, tider og
  billede ud og gemmer kilde-linket, så du altid kan gå tilbage til originalen.
  Billeder skaleres og gemmes lokalt i databasen.
- **Kogebøger** 📚: opskrifter fra en bog får kogebog, forfatter og sidetal.
  Sortér og filtrér på bog eller forfatter, og klik på bogen for at se resten
  af dens opskrifter.
- **Scan fra foto** 📷: tag et billede af en opskrift i en kogebog, et udklip
  eller en håndskrevet seddel (op til fire billeder, hvis den fylder flere
  sider). AI'en læser titel, ingrediensgrupper, fremgangsmåde og noter som
  udstyr og sidetal, og du retter til, før du gemmer. Viser et af billederne
  den færdige ret, kan det blive opskriftens billede. Kræver Claude-nøgle —
  eller en egen AI-server med en model, der kan se billeder.
- **AI-fallback ved import**: har siden ingen maskinlæsbare data, kan AI'en
  læse sideteksten og bygge opskriften (kræver Claude API-nøgle).
- **Originalen** 📜: retter du i en opskrift, gemmes udgaven fra før. Se
  ændringerne linje for linje eller hele originalen – og gendan den, hvis du
  fortryder.
- **Portions-skalering**: skru op/ned for portioner – mængderne regnes om
  (forstår 1,5 · 1½ · ¾ · "2-3").
- **Kogetilstand**: fuldskærm, ét trin ad gangen med stor skrift,
  piletaster/knapper, ingredienser i sidepanelet – og skærmen holdes tændt.
- **Madplan**: uge-visning med opskrifter eller fritekst pr. dag,
  print, og iCal-abonnement så madplanen vises i Apple/Google Kalender.
  Søg en bestemt ret frem og træk den ned på dagen (eller vælg den og peg på
  dagen, hvis du sidder med en telefon), sæt »Rester« ind med to klik, fjern
  et måltid med ét, flyt alle dagens retter til en anden dag — og byt en ret ud uden at lægge den ind forfra.
  AI'en kan foreslå en hel uges madplan ud fra dine egne opskrifter.
- **Menuer** 🥂: saml flere opskrifter til én aften – fx nytårsaften – fordelt på
  velkomst, forret, hovedret, dessert osv., med vin og retter uden opskrift.
  Mængderne regnes om til antallet af gæster, og alle retterne får én fælles
  indkøbsliste, hvor ens varer er lagt sammen. Lav menuen direkte af en dag på
  madplanen, læg den på madplanen, eller print den som menukort.
- **Drinks** 🍸: en side med kun drinks – opskrifter i kategorien Drikkevarer eller
  med tagget »drink« eller »cocktail«. Til en fest udvælger du dem, I kan lave, og
  trykker *Vis kun de udvalgte*, så resten er væk fra siden. Udvalget er fælles, så
  du kan vælge på telefonen og vise det på en tablet.
- **Indkøbsliste**: tilføj en hel opskrift (skaleret) eller hele ugens madplan
  med ét klik, grupperet pr. opskrift, afkrydsning, print. Send den videre til
  Home Assistant, Todoist eller doda med ét klik.
- **Vinforslag fra huti**: knappen *🍷 Vinforslag* på en opskrift finder vin og
  champagne i huti, der passer til retten – og AI-assistenten (og Claude via MCP)
  kan selv se, hvad I har. Vinfeltet på madplanen og i menuer søger i de samme flasker.
- **Fryseren i huti** 🧊: forbind Kokkeri med husstandens inventar i
  huti med en personlig nøgle. Madplanens
  knap *Brug det, vi har* foreslår retter, der bruger det, I har – det, der skal
  spises snart, først – hver ret viser »fra huti: …«, indkøbslisten spørger, før
  den lægger noget på, som I allerede har, og med en skrivenøgle kan en ret
  »tage ud i huti«. *🧊 Hent fra huti* på indkøbslisten kopierer hutis
  indkøbsliste over (Kokkeri ændrer intet i huti). AI-assistenten (og Claude via
  MCP) kan se fryseren og hutis indkøbsliste.
- **Timere**: flere navngivne køkkentimere med forvalg, pause og +1 min – de
  overlever sideskift og genindlæsning, ringer med lyd og notifikation.
  Klik på et minuttal inde i en fremgangsmåde for at starte en timer direkte.
- **Hold skærmen tændt**: global til/fra-knap (Wake Lock API, kræver https) –
  slås automatisk til i kogetilstand.
- **AI-assistent**: et panel i højre side, der åbnes med ✨ Spørg i toppen af
  hver side (eller `⌘⌥A` / `Ctrl+Alt+A`). Assistenten søger selv i hele
  biblioteket, læser opskrifterne fuldt ud og linker direkte til dem – og kan
  se madplanen og indkøbslisten – og lægge retter på madplanen og varer på
  indkøbslisten, når du beder om det. Idéer, ingrediens-erstatninger, teknik; nye
  opskrift-forslag kan gemmes i biblioteket med ét klik. Samtalerne gemmes, så
  du kan finde dem igen under 🕘. Claude API-nøglen
  gemmes kun på serveren og sendes aldrig til browseren.
- **Tilbud** 🏷️: vælg de butikker, du handler i, så kan AI-assistenten se ugens
  tilbud fra eTilbudsavis og lægge en madplan ud fra dem – og indkøbslisten viser,
  hvilke varer der er på tilbud hvor, med et filter pr. butik.
- **Kommandopalet**: `Cmd/Ctrl+K` – hop til sider, opskrifter og handlinger.
- Flere brugere med kodeord + **passkeys** (WebAuthn), admin-brugerstyring,
  mørkt/lyst tema, logo-upload, backup/gendan (JSON + rå .db).
- **Glemt kodeord** uden mail: engangskoder, du selv gemmer – se nedenfor.

## Installation (Yggdrasil Panel)

1. Upload `runes/kokkeri.yaml` som en ny rune i panelet.
2. Opret en server på runen og start den – første bruger, der registrerer sig,
   bliver administrator.

Runen **bærer ikke koden**. Install-scriptet henter den udgivne `vN`-tag fra
GitHub, og `app/kilde.js` henter selv nyeste udgave, hver gang serveren starter.
Feltet **Kodeversion** låser til en bestemt udgave (skriv fx `30`) – vejen
tilbage, hvis en udgivelse er dårlig.

### Glemt kodeord

Kokkeri sender ikke mail. Der er tre veje ind igen:

1. **Genoprettelseskoder:** lav otte koder under **Indstillinger → Konto**, og gem
   dem uden for Kokkeri. Med en af dem sætter du et nyt kodeord under
   **Glemt kodeord?** på login-siden. Hver kode virker én gang.
2. **En administrator** giver dig et nyt kodeord under **Indstillinger → Brugere**.
3. **Via serveren**, når administratoren selv er låst ude: læg filen
   `glemt-kodeord.txt` med brugernavnet i ved siden af `kokkeri.db`, og genstart.
   Serveren sletter filen og skriver en engangskode i loggen. Koden gælder i en
   time og bruges under **Glemt kodeord?**.

Et nyt kodeord fra vej 1, 2 eller 3 logger brugeren ud på alle andre enheder.

### Ny udgave (for udvikleren)

```sh
# bump APP_VERSION i app/parts/p1_core.js, så:
python3 build_rune.py && node tests/opdatering.test.mjs
git commit -am "vN: …" && git push
git tag vN && git push origin vN     # UDEN taggen kan koden ikke hentes
```

Derefter er en **genstart** opdateringen. Runen skal kun udgives igen, når
selve runen ændrer sig.

## AI-funktionerne (valgfrit)

Opret en API-nøgle på [console.anthropic.com](https://console.anthropic.com) og
indsæt den under **Indstillinger → AI-assistent**. Uden nøgle virker alt andet
som normalt; AI-import, madplan-forslag og assistenten kræver den.

## Kør lokalt (udvikling)

```sh
# Kør serveren (Node >= 22):
mkdir -p /tmp/kkdata && BIND_PORT=8902 DATA_DIR=/tmp/kkdata node app/server.js

# Genbyg app.js + rune efter ændringer i app/parts/ (kræver PyYAML):
python3 build_rune.py
```

Frontenden er delt op i `app/parts/p*.js`, som `build_rune.py` samler til
`app/public/app.js` og pakker ind i `runes/kokkeri.yaml` – redigér aldrig de to
genererede filer direkte.

## Versionshistorik

- **v67**: Overblik viser igen **Seneste opskrifter** rigtigt. Siden v66 stod der »[object Object]« og en
  overflødig »Vælg kategori …« på kortene. Kun visningen var forkert; opskrifterne er uændrede.
- **v66**: **Drinks** 🍸 – et nyt menupunkt, der kun viser drinks. Udvælg nogle af dem til en fest,
  og vis kun de udvalgte.
- **v65**: **Vin og champagne kommer fra huti** i stedet for Cellarius: vinfeltet på madplanen og i
  menuer, 🍷 Vinforslag og assistenten. Bruger den huti-forbindelse, du har i forvejen – ingen ekstra
  nøgle – og kræver huti v61. Kortet Cellarius er væk fra Indstillinger.
- **v64**: **Ingen tom side 2 ved print i Safari.** Den kom, når browservinduet var højere end
  papiret, og gjaldt al print. Et åbent AI-panel kommer heller ikke længere med på arket.
- **v63**: **Flyt alle dagens retter** på madplanen: tryk »Flyt alle…« på dagen, eller træk i
  dagens navn. Dagens menu følger med. Rettet: trækker du retter over én ad gangen, bytter de
  kun plads, når der er præcis én ret på hver dag – ellers lægges retten til.
- **v62**: **Menuer** 🥂 – et nyt menupunkt, der samler flere opskrifter til én aften, fx
  nytårsaften: retter fordelt på forret, hovedret, dessert osv., vin, menukort til print og
  én fælles indkøbsliste til antallet af gæster. Kan laves direkte af en dag på madplanen.
  Rettet: mængder over 1000 skrives uden tusindpunktum – »1.600 g« blev læst som 1,6 g, når
  ens varer blev lagt sammen.
- **v61**: **Glemt kodeord – uden mail.** Lav otte engangskoder under Indstillinger →
  Konto, og sæt et nyt kodeord med en af dem under »Glemt kodeord?« på login-siden. Er
  den eneste administrator låst ude, giver filen `glemt-kodeord.txt` på serveren en
  engangskode i loggen ved næste genstart.
- **v60**: **Sidens kilde i URL-feltet.** Indsætter du sidens HTML i URL-feltet, flytter
  Kokkeri den selv over i indsæt-feltet (med linjeskiftene) i stedet for at sende den
  som et kæmpe link (»HTTP 400«). Uden link tages kilde-adressen fra sidens
  `canonical`/`og:url`.
- **v59**: **Tydelig besked, når en side afviser Kokkeri.** Sider med bot-værn (fx
  Cloudflare) svarer 403 til servere. Før endte det som et nøgent »HTTP 502«; nu siger
  importen, at siden afviser automatisk hentning, og folder »Indsæt indholdet her« ud,
  så du kan indsætte sidens kilde (⌘⌥U) fra din egen browser.
- **v58**: **Kun vin fra kælderen.** Vinfeltet på madplanen, vinforslagene og
  assistentens kig i kælderen viser nu kun vin (rød, hvid, rosé, mousserende, sød og
  hedvin) – whisky og gin fra Cellarius hører ikke til aftensmaden.
- **v57**: **Vin fra kælderen på madplanen.** Feltet »🍷 Vin til retten« søger i
  Cellarius-kælderen (når Cellarius er sat op): en liste med farve, antal flasker,
  drikkevindue og plads, der filtreres mens man skriver; vælg med mus eller piletaster
  og Enter. Fritekst virker stadig. Og huti-mærkerne springer vand, salt og peber over –
  nødlagerets vand stod som »fra huti: Vand« på næsten alle retter.
- **v56**: **Hent fra huti.** Indkøbslisten får
  *🧊 Hent fra huti* (kun når huti er forbundet): hutis åbne poster vises med
  flueben, og »Tilføj« kopierer de valgte over med mærket »fra huti«. Det, der
  allerede står på listen, er ikke afkrydset, og de samme poster kan ikke hentes to
  gange – heller ikke når teksten er rettet her. Kokkeri skriver intet tilbage til
  huti; en læsenøgle er nok. Nyt læseværktøj `huti_shopping_list` til assistenten og
  Claude via MCP. Nøglerne til andre apps og scripts (Claude Code, Claude Desktop, qlk,
  egne scripts) har fået deres eget kort, *🔑 Adgangsnøgler*, lige efter Claude-adgang
  (MCP), og huti-panelets tekst er kortere og peger på hutis *Adgangsnøgler*.
  Indstillingerne har fået en sideoversigt i højre side (som i doda): en streg pr.
  kort, der folder sig ud med navnet, viser hvor du er, og ruller dertil ved klik.
- **v55**: **Fryseren i huti.** Forbind huti under
  Indstillinger → Integrationer med en personlig huti-nøgle (læse er nok; nøglen
  bliver på serveren). Madplanen får *🧊 Brug det, vi har*: retter fra biblioteket,
  der bruger det, I har i fryseren, køleskabet og spisekammeret – det, der skal
  spises snart, først – med »Læg på« til en dag. Retterne på madplanen viser
  »fra huti: hjortekølle (spis snart, Fryser › Skuffe 2)«. Lægges en ret på
  indkøbslisten, vises det, huti har, og du vælger selv, om det springes over
  eller kommer med (med mærket »har i huti: …«). Med en skrivenøgle kan rettens
  vindue »tage ud i huti« – kun når du klikker. *✨ Foreslå madplan (AI)* bruger
  også det, I har i huti – det, der skal spises snart, først – og dagene viser
  »fra huti: …«. Nyt værktøj `huti_pantry` til assistenten og Claude via MCP.
  **Sikkerhed:** kun en administrator kan forbinde, teste og afbryde huti (andre ser
  panelet skrivebeskyttet), »tag ud« rammer kun madvarer, og admin-panelet advarer,
  når registreringen er åben. Alle kald til en adresse, en bruger har angivet
  (opskriftsimport, crawl, billeder, huti, egen AI-server, Home Assistant, doda,
  Cellarius), går gennem en netvagt: interne adresser kun for en administrator.
  En ikke-administrator kan ikke flytte en integration til en ny adresse uden at
  angive nøglen igen.
- **v54** (oktober 2026): **Vin til retten på madplanen – og pænere lister fra
  assistenten.** En ret på madplanen kan få en vin (felt i *Redigér*); den
  vises under retten, i rettens vindue og i kalenderen. Assistenten kan sætte
  den selv, når du beder om det – med det nye værktøj `set_wine_for_meal` eller
  feltet `wine` i `add_to_meal_plan` – og ser vinen i `get_meal_plan`.
  Assistentens svar viser nu indrykkede underpunkter og nummererede lister
  rigtigt (før stod »- Placering: …« som tekst med bindestreg), og værktøjerne
  har danske navne i panelet (»Kiggede i vinkælderen«).
- **v53** (oktober 2026): **AI-assistenten kan kigge i vinkælderen.** Nyt
  læseværktøj `get_wine_cellar` – også i Claude-connectoren – viser vinene i
  Cellarius med antal, plads og drikkevindue. Spørg assistenten »hvilken vin til
  …?« eller »kig i Cellarius«, så foreslår den kun flasker, der faktisk ligger i
  kælderen, og siger, hvor de står. Med en ret eller opskrift bruges Cellarius'
  egne forslag, når Cellarius tillader det; ellers vælger assistenten selv.
- **v52** (oktober 2026): **Cellarius er flyttet.** Standardadressen er nu
  `app.getcellarius.com`; en gemt gammel adresse (`cellarius.yggdrasilpanel.com`)
  flyttes af sig selv ved opstart. Vinforslagene viser, hvor flasken står
  (»Vinreol · Reol Skab B4«), og AI'en får drikkevinduet med: den foretrækker
  vine, der er klar eller bør drikkes snart, og tager kun en for ung vin, hvis
  intet andet passer. Forskellige årgange af samme vin er nu hver sit forslag.
- **v51** (oktober 2026): **Vinforslag fra Cellarius.** Under Indstillinger →
  Integrationer angiver du en læse-nøgle fra Cellarius (Indstillinger →
  Integrationer dér) og husstandens `account_id` (står på `…/api/v1/auth/me`,
  mens du er logget ind i Cellarius). Knappen *🍷 Vinforslag* på opskriften
  sender retten – titel, kategori og ingrediensernes navne – og viser de flasker
  i kælderen, der passer, med en kort begrundelse. Cellarius' egen madparring er
  endnu lukket for nøgler, så Kokkeri henter flaskelisten og lader sin egen AI
  vælge (AI skal være sat op); åbner Cellarius for det, bruges dens forslag af
  sig selv. Nøglen forlader aldrig serveren.
- **v50** (oktober 2026): **Præcise tilbudsmærker.** Hellere intet mærke end et
  forkert: alle varens ord skal nu ramme tilbuddet (soltørrede tomater er ikke
  hakkede tomater, madras karry ikke en foldemadras), og den brede gruppe-søgning,
  der gjorde bacon til flæskesteg og torsk til laks, er fjernet. Ental/flertal og
  kød-forled forstås (kyllingeinderfileter ~ »Kyllingebryst eller -inderfilet«).
  Pålæg (K-Salat, remoulade, karrysalat), slik, legetøj, køkkengrej og boligting
  sorteres fra.
- **v49** (oktober 2026): **Tilbud på indkøbslisten.** Har du valgt butikker under
  *Tilbud fra eTilbudsavis*, får hver vare, der er på tilbud, et 🏷️-mærke med
  butik og pris (billigst først, »+2« hvis flere butikker har den) – tryk på det for
  at se alle butikkers tilbud med navn, pris, førpris og sidste dag. Filteret
  *🏷️ Tilbud: Alle varer · På tilbud · Kvickly · Netto …* viser kun de varer, der
  skal købes i den butik, og Print følger filteret. Matchningen ser på varens
  hovedord og sorterer kakaomælk, kokosmælk, »tun i olie« og færdigvarer fra.
- **v48** (oktober 2026): **»Sortér med AI« virker på lange lister.** Claude tænker,
  før den svarer, og tænkningen tæller med i svarets loft – med 80+ varer blev
  svaret klippet over eller kom tomt tilbage (»AI-svaret kunne ikke læses«). Nu
  får alle AI-kald luft til tænkningen, sorteringen kører med lav tænke-indsats og
  40 varer ad gangen (med fremdrift på knappen), og et afklippet svar bruges for
  det, der nåede med, i stedet for at blive kasseret.
- **v47** (oktober 2026): **»Sortér med AI« tjekker hele listen.** Knappen
  gennemgår nu alle varer og flytter dem, der ligger i en forkert afdeling – ikke
  kun dem, Kokkeri ikke kunne placere – og fortæller, hvad den flyttede. Bedre gæt
  på sammensatte ord: flormelis og majsmel er Kolonial (ikke Frost/Frugt),
  æblecidereddike er Kolonial, kyllingebouillon Krydderier, vand ikke længere
  Kød & fisk, frosne ærter Frost og dåsevarer Kolonial. Home Assistant og Todoist
  har fået *Fjern forbindelsen* ligesom doda.
- **v46** (oktober 2026): **Indkøbslisten til doda.** Magen til Todoist-knappen:
  under Indstillinger → Integrationer angiver du dodas adresse, en nøgle (scopet
  *capture* er nok), et projekt (standard »Indkøb«) og evt. en kontekst. Knappen
  *☑️ Send til doda* på Indkøbslisten gør hver vare til en opgave under *Next* med
  butiksafdeling og opskrift som note. Forbindelsen prøves, når du gemmer.
- **v45** (oktober 2026): **Assistenten husker samtalerne.** Samtalen gemmes på
  serveren efter hvert spørgsmål og svar, så en genindlæsning ikke sletter den –
  panelet åbner med den seneste igen. *🕘* viser tidligere samtaler (åbn og skriv
  videre, eller slet dem). Samtaler er personlige: hver bruger ser kun sine egne,
  og de 100 nyeste gemmes.
- **v44** (oktober 2026): **Tilbud fra eTilbudsavis.** Under Indstillinger →
  Integrationer vælger du postnummer, afstand og de butikker, du handler i
  (Netto, REMA 1000, Lidl, føtex …). AI-assistenten – og Claude via MCP – kan så
  søge i ugens tilbud (`get_offers`) og finde dine egne opskrifter, hvis
  hovedråvarer er på tilbud (`recipes_on_offer`), fx *»lav en madplan for næste
  uge ud fra tilbuddene«*. Dyrefoder og færdigvarer sorteres fra. Data kommer fra
  eTilbudsavis' åbne, men uofficielle tjeneste og caches i nogle timer.
- **v43** (oktober 2026): **Originalen gemmes.** Første gang du retter i en
  opskrift, gemmer Kokkeri udgaven fra før – senere rettelser rører den ikke. Knappen
  *📜 Original* på opskriften viser **ændringerne** linje for linje (fjernet i rødt,
  nyt i grønt) eller hele **originalen**, og du kan gendanne den eller glemme den.
  Kun indholdet tæller (titel, portioner, tider, ingredienser, fremgangsmåde,
  noter) – ikke stjerner, favorit eller tags. Gælder også rettelser via MCP.
- **v42** (oktober 2026): **Assistenten kan tilføje.** Bed den om at lægge en ret
  på madplanen ("kylling i karry i morgen") eller sætte varer – eller alle
  ingredienserne fra en opskrift – på indkøbslisten. Den kan kun tilføje, ikke
  slette eller ændre; panelet viser med ✅ hvad der blev lagt ind, og madplan,
  indkøbsliste og tælleren i menuen opdateres med det samme.
- **v41** (oktober 2026): **AI-assistenten flytter op i toppen.** ✨ Spørg-knappen
  sidder i øverste højre hjørne af hver side og åbner assistenten i et panel i
  højre side (som i qlk og sagu) – genvej `⌘⌥A` / `Ctrl+Alt+A`. Assistenten har nu
  adgang til **hele** biblioteket via de samme læse-værktøjer som MCP-serveren:
  den søger i titler, tags og ingredienser, læser hele opskrifter og ser madplan
  og indkøbsliste – i stedet for en titelliste, der blev klippet ved 20.000 tegn.
  Den foreslår dine egne opskrifter med direkte links frem for at opfinde nye, og
  ved, hvilken opskrift du står på. Virker med både Claude og en egen AI-server.
- **v40** (oktober 2026): **Kogebøger.** En opskrift kan nu have en kogebog,
  en forfatter og et sidetal ved siden af kilde-linket. Bogen vælges fra en liste
  over dem, du allerede har brugt (eller skrives ind), og en kendt bog udfylder
  selv forfatteren. Opskrifter kan **sorteres** efter *📚 Kogebog A–Å* (og
  sidetal) eller *✍️ Forfatter A–Å* og **filtreres** på én bog eller forfatter.
  Søgefeltet finder også bog og forfatter. Klik på bogen på en opskrift viser
  resten af bogens opskrifter. Scan-dialogen har de samme felter, husker sidste
  bog og lader AI'en læse sidetallet. Bogen kommer med på print, kopi, delesiden
  og i MCP (`book`/`author`/`page` på søg, opret og ret).

- **v39** (oktober 2026): **Scan en opskrift fra et foto.** Knappen *📷 Scan* på
  Opskrifter (også i import-dialogen og paletten ⌘K) tager et billede med
  kameraet eller henter op til fire billeder. AI'en læser siden og udfylder
  opskriften — titel med undertitel, ingrediensgrupper (`## Tilbehør`),
  fremgangsmåde og noter som udstyr og sidetal. Et foto af den færdige ret kan
  markeres som opskriftens billede. `/api/ai` kan nu tage billeder med og sender
  dem i både Claudes og det OpenAI-kompatible format.

- **v38** (september 2026): »Vil prøve« hedder nu **»Skal prøves«** — på chippen,
  overblikket, knappen, paletten og i beskederne. Data er uændret (feltet hedder
  stadig `toTry`), så intet skal flyttes. **Oversigt over delte opskrifter:** chippen
  *🔗 Delte (n)* i filterpanelet viser alle opskrifter med et offentligt link, og
  kortene har 🔗 foran titlen. Delingen slås fra inde på opskriften som før.

- **v37** (september 2026): **»Vil prøve«-listen.** Bogmærket 🔖 ved siden af
  favoritstjernen på opskriften markerer den som en, du gerne vil prøve en dag,
  og chippen *🔖 Vil prøve (n)* i filterpanelet henter hele listen frem igen.
  Tallet står også på overblikket som en genvej, og paletten (⌘K) kan det samme.
  Afslutter du kogetilstanden, tages opskriften af listen. MCP-værktøjerne kender
  feltet: `search_recipes` har `want_to_try`, og `update_recipe` kan sætte det.

- **v36** (september 2026): **Hver side og hver opskrift har sin egen adresse**
  (`/opskrift/…`), så en opskrift kan bogmærkes og lægges på hjemmeskærmen. Tilbage/frem
  virker, et genindlæs lander samme sted — også offline — og kogetilstand og timere bliver
  stående. Indstillingernes fane står i adressen. **»📋 Kopiér opskriften«** lægger den på
  udklipsholderen med billede, ingrediensliste og nummererede trin, klar til en mail, Word,
  Pages eller OneNote (Apple Notes tager tekst og formatering; billedet må ind for sig).

- **v35** (september 2026): **Indstillingerne er delt i faner** — App, Integrationer,
  Data, Konto og Brugere (kun admin) — og appen husker den sidste. **Ingen tabte
  opskrifter:** et netværkshik lige efter opstart kunne før skrive fremgangsmåde og
  ingredienser væk; nu gemmer appen hellere intet og siger det. **Mere privat
  offline-tilstand:** kun opskrifter, billeder og appens egne filer gemmes i browserens
  cache — aldrig indstillinger, kalendertoken eller backup. **Backup** hentes nu direkte
  fra serveren som `kokkeri-backup-<dato>.json` og fylder ikke browserens hukommelse,
  heller ikke ved store biblioteker.

- **v34** (september 2026): **Udskrevne opskrifter uden browserens eget
  sidehoved.** Dato, adresse og sidetal, som browseren selv satte øverst og nederst
  på siden, er væk — papirmargenen ligger nu i opskriften i stedet. Farver kommer
  også med på papiret. Og en PDF af »Crème brûlée« hedder nu det, ikke noget
  halvt: filnavnet bevarer accenter og alle andre bogstaver.

- **v33** (september 2026): **Frokost er nu også en kategori.** Den fandtes kun
  som filter på tværs af kategorier – det giver stadig mening, for
  »Frokostsalat« er jo en salat – men man kunne ikke file en ret under Frokost,
  når dét var rettens natur. Nu kan man begge dele, og de to slås ikke:
  har du selv sat kategorien til Frokost, tæller retten som frokost uden at
  skulle hedde noget bestemt.
  - En ny standard-kategori når ikke frem til en installation, der allerede har
    gemt sin egen liste. Derfor lægger serveren den ind én gang ved opstart –
    og kun én gang: fjerner du den igen, bliver den væk.

- **v32** (september 2026): **Runen står stille, mens appen bevæger sig.**
  v30 gjorde Kokkeri selvhentende, men runens versionsnummer fulgte stadig
  appens – så panelet bad om en rune-opdatering ved hver eneste udgivelse, og
  det var netop de to trin, selvhentningen skulle fjerne. Nu er der to tal:
  `APP_VERSION` (koden, bumpes hver gang) og `RUNE_VERSION` (runen, bumpes kun
  når YAML'en selv ændrer sig). En udgivelse er igen: push kode + tag,
  **genstart**. Build'et siger ved hver kørsel, hvilket af de to tal der skal
  videre.
  - Madplanen: en dag med **»Rester«** eller anden fritekst fik en tom plads,
    hvor naboerne havde et billede, og rækken stod i stykker. Nu får den en
    pladsholder i samme størrelse.

- **v31** (september 2026): **Madplanen kan planlægges, ikke bare fyldes.**
  Ved du, at søndag skal være bønnegryde, kunne du hidtil kun finde retten ved
  at rulle gennem 12.000 titler i en dropdown.
  - **Find ret**: et søgefelt over ugen. Træk et træf ned på en dag – eller
    klik det og tryk »Læg her« på dagen. Den anden vej findes, fordi træk
    ikke virker på en iPhone overhovedet.
  - **Rester** med to klik: vælg knappen, peg på dagen. Valget bliver hængende,
    så flere dage kan få den samme linje.
  - **✕ på hvert måltid** fjerner det med ét klik – før skulle man ind i
    »Redigér« og ned i bunden.
  - **Skift ret** bytter retten på en dag ud med en anden uden at røre dato,
    måltid eller antal personer.
  - Rullelisten med alle opskrifter er væk overalt; den er erstattet af den
    samme søgning. Med 12.000 opskrifter var den både tung at tegne og
    umulig at finde noget i.

- **v30** (september 2026): **Kokkeri henter selv sin kode.** Indtil nu bar
  runen hele appen – 107 KB pakket ind i installations-scriptet – så hver
  eneste ændring krævede, at runen blev opdateret i panelet. Nu henter appen
  koden fra GitHub, og **en genstart er opdateringen**.
  - Runen er faldet fra **225 KB til 7 KB**, og installations-scriptet fra
    107.091 til 1.777 tegn. Der var kun 13.000 tegn tilbage til en hård grænse
    i Linux – den grænse er nu væk som problem.
  - Nyt felt **Kodeversion** i panelet: »seneste« henter nyeste udgivne
    udgave, et tal låser til præcis den. Det er vejen tilbage, hvis en
    udgivelse driller.
  - **En fejl kan aldrig forhindre serveren i at starte.** Kan GitHub ikke
    nås, kører den kode, der allerede ligger, og det skrives i loggen.
  - Repoet er gjort **offentligt** – det er forudsætningen for at kunne hente
    koden uden at lægge et adgangstoken i containeren.

- **v29** (september 2026): **»Opdatér Kokkeri« kan ikke længere gå galt i
  stilhed.** En søsterapp lå nede i ti timer på grund af tre fejl i den samme
  slags opdaterings-knap. Kokkeri havde to af dem – plus den vigtigste:
  - **Knappen siger nu tydeligt, at du skal genstarte.** Panelets opdatering
    skifter appens filer, men **genstarter ikke serveren** – den kører videre på
    den gamle kode, indtil du trykker genstart. Det stod der ikke noget om før.
  - **To tryk på knappen kan ikke længere støde sammen.** Trykker man to gange,
    får den anden kørsel en klar besked i stedet for at rode i den førstes
    filer.
  - **Appen slettes ikke længere, før den nye er pakket ud.** Den gamle udgave
    flyttes til side og ryddes først, når byttet er lykkedes – og går det galt
    undervejs, ruller Kokkeri selv tilbage til den forrige udgave ved næste
    start.
  - Nyt: `tests/opdatering.test.mjs` – ti prøver, der kører opdaterings-scriptet
    fra den udgivne rune, blandt andet to samtidige opdateringer og et
    afbrudt bytte.

- **v28** (august 2026): **Frokost – find de retter, du aldrig kunne finde.**
  - **Nyt 🥪 Frokost-filter** på Opskrifter. Kokkeri har ingen frokost-kategori,
    og det skal den heller ikke have: en opskrift kan kun have én kategori, og
    en frokostsalat er stadig en salat. Men **sidernes egne oplysninger vidste
    det godt** – ordet »frokost« står i 828 opskrifters kilde-kategori og i 708
    opskrifters tags. Filteret samler dem på tværs: **2.312 opskrifter**,
    fordelt over ni kategorier, som ellers var umulige at finde samlet.
  - **Madplanen kan udfylde frokosterne.** Under »Udfyld fra biblioteket« kan du
    sætte flueben ved frokost, så ugens frokoster fyldes fra frokost-retterne,
    mens aftensmaden kommer fra dine valgte kategorier. Valget huskes.
  - **Claude kan søge efter frokost** gennem connectoren – fx »hvad kan jeg lave
    til frokost af det, jeg har hjemme?«
  - **Rettet: »Æg« fandt kun en fjerdedel af opskrifterne.** Under »Hvad kan jeg
    lave?« viste råvaren Æg 953 opskrifter, hvor det rigtige tal er 3.864. En
    teknisk detalje gjorde, at mønstret aldrig kunne genkende ordet »æg«, når
    det stod alene i en ingrediens. Fejlen har været der siden v22.

- **v27** (august 2026): **Appen henter ny kode af sig selv.**
  - En åben fane kunne servere gammel kode i det uendelige, fordi den aldrig
    opdagede, at der lå en ny udgave. Nu tjekker den, hver gang du vender
    tilbage til den, og genindlæser når den nye udgave er hentet.
  - **Versionsnummeret nederst i menuen kan klikkes.** Det rydder cachen og
    henter den nyeste udgave — udvejen, hvis automatikken skulle svigte.
- **v26** (august 2026): **Claude kan nu læse og skrive i Kokkeri – og appen har
  fået sin egen »Opdatér«-knap i panelet.**
  - **Claude-adgang (MCP).** Under Indstillinger kan du forbinde **claude.ai**
    med adressen til din Kokkeri – du bliver sendt til appen for at godkende
    forbindelsen, præcis som med andre connectors. **Claude Code** og **Claude
    Desktop** bruger i stedet en nøgle, du laver samme sted. Claude kan søge i
    dine opskrifter, foreslå hvad du kan lave af det, du har hjemme, læse og
    lægge på madplanen, læse og tilføje til indkøbslisten samt oprette og rette
    opskrifter. En nøgle kan gives **kun læsning**, hvis den ikke skal kunne
    ændre noget, og du kan trække enhver forbindelse tilbage med det samme.
  - **»Opdatér Kokkeri«-knap** på serveren i panelet: skifter appens filer uden
    at geninstallere, og databasen røres ikke. Samtidig er Node-versionen blevet
    et felt i panelet, så den kan skiftes uden en ny udgave af appen.

- **v25** (august 2026): **Søgningen med ⌘K virker igen – og filtrene fylder
  ikke længere den halve skærm.**
  - **Opskrifter fundet med ⌘K kunne ikke vælges.** Listen blev tegnet helt om,
    hver gang musen kørte hen over et resultat, så elementet blev skiftet ud
    midt i klikket – og et klik, der begynder på ét element og slutter på et
    andet, tæller ikke. På en telefon eller tablet skete det hver gang, så dér
    har det aldrig virket. Nu flyttes kun markeringen.
  - **Filtrene ligger i et foldeligt panel.** Søgefeltet står stadig frit, mens
    sortering, vurdering, kilde, favoritter og kategorier er samlet ét sted.
    Den sammenfoldede linje viser, hvilke filtre der er slået til, så man ikke
    kan komme til at lede efter opskrifter, der er filtreret væk. Panelet
    starter åbent på en computer og lukket på en telefon – og husker dit valg.
  - **Nyt kildefilter:** vis kun opskrifter fra ét site, fx `valdemarsro.dk`.
    Vælgeren viser antallet fra hvert site og kan kombineres med søgning,
    kategori og stjerner.

- **v24** (august 2026): **En stoppet masse-import forsvinder ikke længere
  sporløst.** Afviser et site hentningen, stopper Kokkeri – men indtil nu blev
  statusfeltet kun vist, mens en import kørte, så beskeden om hvorfor forsvandt
  i samme øjeblik. Man fik »Importen er startet« og hørte aldrig mere.
  - Et stoppet job med en fejl vises nu som en tydelig besked med, hvor langt
    den nåede, og en OK-knap. Beskeden overlever en genindlæsning.
  - Teksten skelner nu mellem, at **din adgang** ikke virker længere, og at
    **sitet blokerer for automatisk hentning** – før stod der »cookien virker
    ikke«, også når man aldrig havde brugt en.
  - **Én afvist side stopper ikke længere hele importen.** Der skal tre
    afvisninger i træk til, så en enkelt beskyttet side ikke kan dræbe en
    import af tusindvis af opskrifter.

- **v23** (august 2026): **Overblik over de sites, du har hentet fra.** Øverst i
  masse-import-vinduet står nu hvert site med antal opskrifter og datoen for
  seneste hentning – og en **»Hent nye«**-knap, der starter søgningen med det
  samme. Sider, du allerede har hentet, springes over, så knappen henter kun
  det, der er kommet til siden sidst.
  - Metode og mønster **huskes pr. site**, så »Hent nye« rammer rigtigt – uden
    det skulle man selv huske, at fx arla.dk kræver mønsteret `/opskrifter/`.
    Mønsteret vises som en lille undertekst på linjen.
  - Listen udledes af opskrifternes egen kilde-adresse i stedet for en separat
    historik. Så viser den altid, hvad der faktisk ligger i biblioteket – også
    efter en oprydning eller en gendannet backup.

- **v22** (august 2026): **»Hvad kan jeg lave?« – find opskrifter ud fra de
  råvarer, du har.** Nyt panel på Opskrifter: vælg fx *Kylling* og *Svampe*, og
  de opskrifter der har begge, lægger sig øverst – resten følger efter, sorteret
  efter hvor mange af dine råvarer de rammer. En linje fortæller løbende, hvor
  mange der har dem alle, og hvor mange der har mindst én.
  - Råvarerne vises med antal fra **dit eget bibliotek**, så listen følger med,
    når det vokser, og tomme grupper skjules. Kød og fisk står først, derefter
    grønt og kulhydrater, og basisvarer til sidst – man vælger sjældent
    aftensmad ud fra, at man har mælk.
  - Fritekstfeltet dækker alt det, der ikke har sin egen knap – fx *porrer*.
  - Retter hvor råvaren kun optræder som **smagsgiver** tælles ikke med: en ret
    med en terning kyllingebouillon er ikke en kyllingeret.
  - Opslaget sker i dine egne opskrifter – ingen AI-nøgle, ingen ventetid, og
    tallene passer.

- **v21** (august 2026): **Masse-import virker nu på sites som arla.dk.**
  Nogle sites deler deres sitemap op i flere dele og giver delene adresser som
  `sitemap.xml?type=…`. Kokkeri afgjorde på filnavnet, om der var tale om et
  under-sitemap, og en adresse med `?` bagefter faldt igennem – så en søgning på
  arla.dk gav **nul** sider, selvom sitet har over 3.000 opskrifter liggende.
  Nu afgøres det på indholdet, som sitemap-standarden foreskriver.
  Samtidig blev det interne loft for fundne adresser hævet fra 3.000 til 20.000
  (arlas opskrifter ligger sidst og var tæt på at blive sprunget over i stilhed),
  og filtreringen af filer ser nu kun på selve stien, så en opskrift med fx
  `?ref=billede.jpg` i adressen ikke bliver sorteret fra.
  **Bemærk:** på arla.dk ligger der ca. 1.400 inspirations- og oversigtssider
  under samme `/opskrifter/`-adresse. De tælles som "fejlet" undervejs – det er
  meningen; de indeholder ingen opskrift.

- **v20** (august 2026): **Bedre på telefon og tablet.**
  - **iPad i portræt fik hele bredden.** Grænsen for, hvornår sidebaren bliver
    til en skjult menu, er hævet fra 760 til 900 px – før åd sidebaren 216 px
    af en i forvejen smal skærm på en iPad i højformat.
  - **Menuknappen lå oven i sidens overskrift** på telefon. Toppen har nu plads
    til den.
  - **Overblik**: nøgletallene står to og to i stedet for én kolonne pr. tal,
    mindre overskrifter, og under »De næste dage« får retten sin egen linje i
    stedet for at blive klemt sammen ved siden af dag og dato.
  - **Opskrifter**: kortene står to og to på en telefon i stedet for ét pr.
    skærm, søgefeltet fylder bredden, og sortering + stjernefilter deler en
    række.
  - **Menuen lukkes nu ved at trykke ved siden af den** – før skulle man ramme
    den lille knap igen.
  - Lange ubrudte ord (importerede titler, kilde-URL'er) brækker nu i stedet
    for at skubbe siden bredere, og på skærme under 900 px kan siden ikke
    længere scrolles sidelæns.

- **v19** (august 2026): **Biblioteket kan nu bære tusindvis af opskrifter – og
  du kan give stjerner direkte fra oversigten.**
  - **Login gik fra 248 MB til 1,3 MB.** Kokkeri hentede hele biblioteket med
    billeder og alt, hver gang du loggede ind. Nu ligger fotoet for sig selv og
    hentes kun til de opskriftskort, du faktisk ser – og browseren kan gemme det
    i sin cache. Serveren gik fra 3,7 GB hukommelse til under 150 MB.
    Ved første opstart flyttes de eksisterende billeder automatisk (tager et
    sekund eller to); du skal ikke gøre noget.
  - **Oversigten tegner 60 kort ad gangen** med en »Vis flere«-knap, der også
    henter automatisk, når du ruller ned. Søgningen var før nødt til at bygge
    hele biblioteket forfra ved hvert tastetryk.
  - **Stjerner på kortene**: klik direkte i oversigten uden at åbne opskriften
    (klik på samme stjerne igen fjerner vurderingen). Ny **sortering** – flest
    eller færrest stjerner, titel, korteste tid – og et filter, der kun viser
    opskrifter med mindst så og så mange stjerner. Valgene huskes.
  - **Madplanen kan kræve stjerner**: både »Udfyld fra biblioteket« og
    AI-forslaget kan nu bede om fx mindst 4 stjerner, så hverdagene fyldes med
    retter, du allerede ved er gode. Vælgeren viser løbende, hvor mange
    opskrifter der er tilbage at vælge imellem.
  - **Gendannelse af en stor backup virker igen.** En backup med billeder er
    flere hundrede megabyte og blev afvist af serveren; den sendes nu i
    portioner. Backup og database-download bygges ikke længere i hukommelsen.
  - Kalender-feedet og delings-links slår nu kun de opskrifter op, de skal
    bruge, i stedet for at læse hele biblioteket ved hvert opslag.

- **v18** (august 2026): **Installationen fylder en fjerdedel mindre.** Hele appen
  ligger inde i runens install-script, og Linux sætter en hård grænse for, hvor
  langt det må være – den var ved at være nået. App-filerne trimmes nu for
  kommentarer og indrykning, inden de pakkes (kilderne i repoet er urørte), og
  pakningen er skiftet fra gzip+base64 til brotli+base85. Tilsammen: install-
  scriptet gik fra 113.959 til 84.779 tegn, uden at en eneste linje app-kode blev
  ændret. Ingen synlige ændringer i appen – kun plads til at vokse videre.

- **v17** (august 2026):
  - **AI-svar fra lokale modeller kunne ikke læses.** Svaret blev klippet ud fra
    første `[` til sidste `]` – men lokale modeller (LM Studio/Ollama) skriver
    typisk en forklaring udenom, fx »Her er en madplan [baseret på dine
    opskrifter]:«, så klipningen ramte den forkerte parentes. Nu findes den
    første **komplette** JSON-struktur, med flere startpunkter som reserve.
    Klarer markdown-hegn, `<think>`-blokke, `{"plan": [...]}`-indpakning og et
    efterladt komma. Fejlbeskeden viser nu også, hvad modellen faktisk svarede.
    Rettet alle fem steder (madplan, ernæring, opskrift-udtræk, indkøbssortering
    og AI-import på serveren).
  - **Opskrifter uden kategori** kan nu findes med en egen chip, der viser
    antallet. I den visning har hvert kort en kategori-vælger, så det er ét klik
    pr. opskrift i stedet for at åbne og gemme hver enkelt.
  - **Ryd ugens madplan**: ny rød knap, der først viser dag for dag hvad der
    fjernes, og kræver et flueben før knappen låser op. Opskrifterne selv røres
    ikke – kun planlægningen.
  - **Billeder i madplanen** kan slås til og fra med en knap; valget huskes.

- **v16** (august 2026): **Store sites kan hentes helt.** Søgningen sendte kun de
  første 1000 fundne sider videre, så resten var uden for rækkevidde (madbanditten
  har 3169). Loftet er hævet til 5000. Samtidig **husker Kokkeri nu hver side, den
  har hentet** – også dem uden opskrift, som fylder mest i et sitemap. Søger man
  igen på samme site, står der fx »3169 sider · 3166 nye (3 hentet før, springes
  over)«, og importen fortsætter, hvor den slap, i stedet for at bruge køretiden
  om igen. Hukommelsen kan ryddes under Indstillinger → Ryd data → »Hentede sider«.

- **v15** (august 2026):
  - **Todoist virker igen.** Kun *hentning* af projekter fungerede; afsendelse
    fejlede med »tokenet virker ikke«. Årsagen var et fladt `Object.assign`,
    hvor POST-kaldets egne headers erstattede hele header-objektet og dermed
    fjernede `Authorization`. Tokenet var aldrig problemet.
  - **Quick view på madplanen.** Klik på en ret viser nu billede, kategori,
    tid, portioner og hele ingredienslisten – skaleret efter dagens antal
    personer – med knapper til Redigér, Til indkøbsliste og Åbn opskrift.
    Fritekst-linjer går som før direkte til redigering.
  - **Siden hopper ikke længere til toppen.** Gentegning scrollede altid op,
    og under en site-import sker det hvert 3. sekund – så man blev kastet op,
    uanset hvilken side man var på. Nu scroller kun reelle sideskift, og
    import-banneret opdateres alene i stedet for hele siden (så mister man
    heller ikke det, man skriver i søgefeltet).
  - Build-grænsen for install-scriptet hævet fra 110 K til 120 K tegn
    (systemgrænsen er ~131 K).

- **v12** (august 2026): **Indkøbslisten på mobil.** Opskriftsnavnet lå på samme
  linje som varen uden ombrydning og pressede varenavnet ned i en smal kolonne.
  Nu står opskriften under varen i lille skrift på små skærme, checkbokse og
  rækker er blevet større at ramme, og knapperne i toppen fylder mindre.
  Ny chip **»🏷️ Vis opskrift«** slår kolonnen helt fra (huskes) – rart, når man
  står i butikken. Vises kun under »Pr. afdeling«, hvor opskriften ikke i forvejen
  er overskrift.

- **v11** (august 2026): **Kategori-vælger til madplanens autofyld.** »Udfyld fra
  biblioteket« trak fra hele biblioteket, så saucer, smoothies og salater endte
  som aftensmad. Nu vælger man kategorier (med antal pr. kategori og genvejene
  »Markér alt« / »Kun hovedretter«); Hovedret er forvalgt, og valget huskes.
  AI-forslaget bruger samme filter, så de to knapper opfører sig ens.

- **v10** (august 2026): **Kategorier på importerede opskrifter.** Masse-importen
  satte dem aldrig (serveren kender ikke kategorilisten), og gætningen krævede,
  at sidens kategoritekst indeholdt ens eget kategorinavn – men sider bruger
  deres egne navne ("Aftensmad", "Bålmad", "Brød & Boller"). Nu gemmes sidens
  kategori råt, og Kokkeri kigger også på titlen: "Gullaschsuppe" → Suppe.
  Eksisterende opskrifter uden kategori udfyldes automatisk ved næste start
  (kun ét forsøg pr. opskrift, så et fravalg respekteres).
  Desuden **»Ryd data«** under Indstillinger (admin): vælg datatyper og skriv
  KOKKERI for at låse sletningen op – ordet tjekkes også server-side.
  Brugere og indstillinger bevares.

- **v9** (august 2026): Rettet de klikbare tider i fremgangsmåden. »1,5 time«
  blev læst som **5 timer**, fordi kun heltal blev genkendt. Nu forstås
  decimaler (1,5), brøker (1½), sammensatte tider (»1 time og 30 minutter«) og
  intervaller (»20-30 minutter« → den nedre, sikreste grænse), mens »5 tsk« og
  lignende ikke længere kan forveksles med en tid.

- **v8** (august 2026): **Masse-import fra et helt site.** Kokkeri finder
  opskrifterne via sitets sitemap (eller links på en oversigtsside) og henter
  dem som et **baggrundsjob på serveren** – browseren kan lukkes undervejs, og
  status vises som et banner på Opskrifter-siden. Sider uden opskrift springes
  automatisk over, dubletter ligeså. Offentlige sider (valdemarsro.dk,
  madbanditten.dk …) kræver ingenting; ligger opskrifterne bag et abonnement,
  indsættes ens egen session-cookie (eller en »Copy as cURL«), som **aldrig
  gemmes på disk**. Der ventes ~1,2 sek. mellem hver side. Billeder hentes
  bagefter ned lokalt, så biblioteket også virker offline.

- **v7** (august 2026): Hærdet efter den fælles rune-erfaringsfil:
  **cache-bust** (`?v=N` på app.js/style.css + `no-store` på HTML + versioneret
  service-worker-cache), så opdateringer slår igennem med det samme bag
  Cloudflare; **logo-upload gemmes som PNG**, så gennemsigtige logoer ikke
  bliver sorte; **print sætter PDF-filnavnet** (opskriftens titel + dato).

- **v6** (august 2026): **Egen AI-server** – under Indstillinger kan udbyderen
  nu skiftes fra Claude API til en OpenAI-kompatibel server på eget netværk
  (LM Studio, Ollama, llama.cpp …), så alle AI-funktioner kører lokalt og
  gratis. Angives ingen model, bruges den første på serveren; `<think>`-blokke
  fra ræsonnerende modeller (qwen3 m.fl.) filtreres fra.

- **v5** (august 2026): **Import fra indsat HTML/tekst** – til opskriftsider bag
  login (kopiér sidens kilde fra din egen indloggede browser og indsæt; Kokkeri
  parser HTML'en præcis som ved et link) og til opskrifter fra noter (indsæt
  ren tekst, AI'en strukturerer den). Findes som fold-ud-felt i
  import-dialogen og som handling i kommandopaletten.

- **v4** (august 2026): **Todoist**-integration – send indkøbslisten til et valgt
  Todoist-projekt med ét klik (butiksafdeling og opskrift følger med som note).
  Bruger Todoists unified API v1; det gamle `/rest/v2` blev pensioneret i 2026.
  Aktive **timere vises nu i kogetilstanden** som en stribe med live nedtælling;
  klik for at pause/fortsætte eller stoppe alarmen.

- **v3** (august 2026): **Paprika-import** (hele biblioteket fra en
  .paprikarecipes-eksport inkl. billeder, tider, kategorier og vurderinger).
  **Smart indkøbsliste**: ens varer lægges sammen, varerne grupperes pr.
  butiksafdeling (regelbaseret + AI for resten), og et **forråd** holder
  basisvarer ude af listen (med udløbsdatoer). **Madplan-skabeloner** (gem en
  uge, læg den ind i enhver anden uge) og **måltids-typer**
  (morgenmad/frokost/aftensmad/andet). Kogetilstand: **kryds ingredienser af**
  undervejs. **Ernærings-estimat** pr. portion via AI. **Offline-støtte**
  (service worker – appen og senest sete opskrifter virker uden net).
  **Del en opskrift** med et offentligt link (kan slås fra igen).
  **Home Assistant** og **Todoist**: send indkøbslisten videre med ét klik.
  **Enhedsomregning**: cups/oz/lbs/°F → dl/g/°C med én knap.

- **v2** (august 2026): Madplan kan auto-udfyldes fra biblioteket (uden AI) og
  retterne kan trækkes mellem dagene – ligger der allerede noget, bytter de
  plads. Aktive timere vises i venstremenuen med nedtælling. Timer-dialogen
  ligger nu foran kogetilstanden. Skærm-tændt-knappen viser tydeligt til/fra
  (📱 orange = tændt, 📴 grå = fra), og kogetilstanden har en klikbar indikator.
- **v1** (august 2026): Første udgave – opskrifter med URL-import
  (JSON-LD + microdata + AI-fallback), madplan med iCal-feed, indkøbsliste,
  timere, kogetilstand, skærmlås, AI-assistent, passkeys, backup.
