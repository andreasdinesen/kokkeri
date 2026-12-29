/* ---------------- Indstillinger ---------------- */
/* Fanerne (RUNE-ERFARINGER 9f): siden var vokset til ti afsnit i én stribe,
 * og man rullede forbi fire integrationer for at naa sin egen konto.
 *
 * ALT tegnes, ét vises. Fanerne skjuler med `hidden` - de udelader intet fra
 * dokumentet. Grunden er BINDINGERNE: settings_bind() binder knap fyrre
 * elementer op paa deres id. Tegnede vi kun den aabne fane, fandtes de
 * fleste ikke, og hver binding skulle laves om til noget, der koerer igen
 * ved hvert faneskift - den slags omskrivning taber en knap UDEN at noget
 * fejler.
 *
 * Gem-knapperne: hvert afsnit har sin egen, og den laeser kun sine egne
 * felter. Der er ingen samlet knap, der skal naa ind i en lukket fane.
 *
 * Tredje felt = kun for administratorer. */
const SETTINGS_FANER = [
  ['app', 'App'],
  ['integrationer', 'Integrationer'],
  ['data', 'Data'],
  ['konto', 'Konto'],
  ['brugere', 'Brugere', true]
];

RENDER.settings = () => {
  const A = app();
  return pageHead('Indstillinger', 'App, integrationer, backup, konto og brugere') + `

  <div class="faner" role="tablist">
    ${SETTINGS_FANER.filter(([, , admin]) => !admin || S.me.isAdmin)
      .map(([id, navn]) => `<button class="fanebtn" role="tab" data-fane="${id}">${navn}</button>`).join('')}
  </div>

  <div class="fane" data-fane="app">
  <div class="panelbox">
    <h2 style="margin-top:0">App</h2>
    <div class="formgrid">
      <label class="fld"><span>Appens navn</span><input id="setTitle" value="${esc(A.appTitle)}"></label>
      <label class="fld"><span>Standard-portioner</span><input id="setServ" type="number" min="1" value="${A.defaultServings}"></label>
      <label class="fld"><span>Timer-forvalg (minutter, komma-adskilt)</span>
        <input id="setPresets" value="${esc((A.timerPresets || []).join(', '))}"></label>
    </div>
    <label class="fld"><span>Kategorier (én pr. linje)</span>
      <textarea id="setCats" rows="5">${esc((A.categories || []).join('\n'))}</textarea></label>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn small" id="logoPick">${S.settings.logo ? 'Skift logo…' : 'Upload logo…'}</button>
      ${S.settings.logo ? '<button class="btn small danger" id="logoDel">Fjern logo</button>' : ''}
      <input id="logoFile" type="file" accept="image/*" hidden>
      <span style="flex:1"></span>
      <button class="btn primary" id="setSave">Gem indstillinger</button>
    </div>
  </div>
  </div>

  <div class="fane" data-fane="integrationer">
  <div class="panelbox">
    <h2 style="margin-top:0">✨ AI-assistent</h2>
    <p class="small muted">Nøgle og adresse gemmes kun på serveren og sendes aldrig til browseren.
      Status: ${S.settings.aiKeySet
        ? (S.settings.aiProvider === 'openai'
            ? '<span class="good">egen server ✓</span> <span class="muted">(' + esc(S.settings.aiUrl) + ')</span>'
            : '<span class="good">Claude-nøgle er sat ✓</span>')
        : '<span class="warn">ikke sat op</span>'}</p>
    <label class="fld" style="max-width:420px"><span>Udbyder</span>
      <select id="aiProv">
        <option value="claude"${S.settings.aiProvider !== 'openai' ? ' selected' : ''}>Claude API (Anthropic)</option>
        <option value="openai"${S.settings.aiProvider === 'openai' ? ' selected' : ''}>Egen server – OpenAI-kompatibel (LM Studio, Ollama …)</option>
      </select></label>
    <div id="aiClaudeFields" ${S.settings.aiProvider === 'openai' ? 'hidden' : ''}>
      <p class="small muted" style="margin:10px 0 0">Opret en API-nøgle på
        <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a>.</p>
      <div class="formgrid" style="grid-template-columns:2fr 1fr">
        <label class="fld"><span>API-nøgle ${S.settings.aiKeySet && S.settings.aiProvider !== 'openai' ? '(udfyld kun for at skifte)' : ''}</span>
          <input id="aiKey" type="password" placeholder="sk-ant-…" autocomplete="off"></label>
        <label class="fld"><span>Model (tom = standard)</span>
          <input id="aiModel" placeholder="claude-sonnet-5" value="${esc(S.settings.aiModel || '')}"></label>
      </div>
    </div>
    <div id="aiLocalFields" ${S.settings.aiProvider === 'openai' ? '' : 'hidden'}>
      <p class="small muted" style="margin:10px 0 0">Peg på en OpenAI-kompatibel server på dit netværk –
        fx LM Studio (<b>Developer → Start server</b>) eller Ollama. Alt kører så lokalt og gratis.</p>
      <div class="formgrid" style="grid-template-columns:2fr 1fr">
        <label class="fld"><span>Serverens adresse (inkl. /v1)</span>
          <input id="aiUrl" placeholder="http://din-server:1234/v1" value="${esc(S.settings.aiUrl || '')}"></label>
        <label class="fld"><span>Model (tom = første på serveren)</span>
          <input id="aiModelLocal" placeholder="fx qwen/qwen3-27b" value="${esc(S.settings.aiModel || '')}"></label>
      </div>
    </div>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn primary" id="aiSave">Gem AI</button>
      ${S.settings.aiKeySet && S.settings.aiProvider !== 'openai' ? '<button class="btn small danger" id="aiClearKey">Fjern nøglen</button>' : ''}
    </div>
  </div>

  <div class="panelbox" id="tilbudBox">
    <h2 style="margin-top:0">🏷️ Tilbud fra eTilbudsavis</h2>
    <p class="small muted">Vælg de butikker, du handler i, så kan AI-assistenten se ugens tilbud og lægge
      en madplan ud fra dem – fx <i>»lav en madplan for næste uge ud fra tilbuddene«</i>. Tilbuddene hentes fra
      eTilbudsavis' åbne data. Det er en uofficiel tjeneste, som kan ændre sig uden varsel; resten af Kokkeri
      påvirkes ikke, hvis den holder op med at svare.</p>
    <div class="formgrid" style="grid-template-columns:1fr 1fr">
      <label class="fld"><span>Postnummer <span id="tbBy" class="muted">${esc(S.settings.tilbud && S.settings.tilbud.by || '')}</span></span>
        <input id="tbPostnr" inputmode="numeric" maxlength="4" placeholder="fx 8000" value="${esc(S.settings.tilbud && S.settings.tilbud.postnr || '')}"></label>
      <label class="fld"><span>Afstand til butikkerne</span>
        <select id="tbRadius">${[5, 10, 20, 50].map(k => `<option value="${k}"${(S.settings.tilbud && S.settings.tilbud.radiusKm || 20) === k ? ' selected' : ''}>${k} km</option>`).join('')}</select></label>
    </div>
    <p class="small" style="margin:12px 0 6px"><b>Hvor handler du?</b> <span class="muted" id="tbAntal"></span></p>
    <div class="chathints" id="tbButikker"><span class="small muted">Henter butikkerne …</span></div>
    <label class="fld" style="max-width:420px"><span>Tilføj en anden butik</span>
      <input id="tbAndet" list="tbAlle" placeholder="Skriv navnet …" autocomplete="off"><datalist id="tbAlle"></datalist></label>
    <div class="rowflex" style="margin-top:10px">
      <button class="btn primary" id="tbSave">Gem tilbud</button>
      <button class="btn small" id="tbTest">Prøv: hvad er på tilbud med kylling?</button>
      <span class="small muted" id="tbTestSvar"></span>
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🏠 Home Assistant</h2>
    <p class="small muted">Send indkøbslisten til en todo-liste i Home Assistant med ét klik fra
      Indkøbsliste-siden. Opret en langtids-token under din HA-profil (Sikkerhed → Long-lived access tokens)
      og en todo-liste (Indstillinger → Enheder → Hjælpere → Indkøbsliste).
      Status: ${S.settings.haSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>HA-adresse (fx http://homeassistant.local:8123)</span>
        <input id="haUrl" value="${esc(S.settings.haUrl || '')}" placeholder="http://…"></label>
      <label class="fld"><span>Token ${S.settings.haSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="haToken" type="password" autocomplete="off"></label>
      <label class="fld"><span>Todo-enhed (fx todo.indkobsliste)</span>
        <input id="haEntity" value="${esc(S.settings.haEntity || '')}" placeholder="todo.…"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="haSave">Gem Home Assistant</button>
      ${S.settings.haSet ? '<button class="btn small danger" id="haClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">✅ Todoist</h2>
    <p class="small muted">Send indkøbslisten til Todoist med ét klik fra Indkøbsliste-siden.
      Hent dit API-token i Todoist under Indstillinger → Integrationer → Udvikler.
      Butiksafdeling og opskrift følger med som note på opgaven.
      Status: ${S.settings.todoistSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>API-token ${S.settings.todoistSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="tdToken" type="password" autocomplete="off" placeholder="fx 0123456789abcdef…"></label>
      <label class="fld"><span>Projekt</span>
        <span class="rowflex">
          <select id="tdProject" style="flex:1"><option value="${esc(S.settings.todoistProject || '')}">${S.settings.todoistProject ? 'Gemt projekt (hent listen for at skifte)' : 'Indbakke (standard)'}</option></select>
          <button class="btn small" id="tdLoad" ${S.settings.todoistSet ? '' : 'disabled'}>Hent</button>
        </span></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="tdSave">Gem Todoist</button>
      ${S.settings.todoistSet ? '<button class="btn small danger" id="tdClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">☑️ doda</h2>
    <p class="small muted">Send indkøbslisten til doda med ét klik fra Indkøbsliste-siden – hver vare bliver en
      opgave under <i>Next</i> i det projekt, du vælger, med butiksafdeling og opskrift som note.
      Lav en nøgle i doda under Settings → Keys; scopet <b>capture</b> er nok.
      Status: ${S.settings.dodaSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>dodas adresse (fx https://doda.dk)</span>
        <input id="dodaUrl" value="${esc(S.settings.dodaUrl || '')}" placeholder="https://…" inputmode="url" autocapitalize="none" spellcheck="false"></label>
      <label class="fld"><span>Nøgle ${S.settings.dodaSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="dodaKey" type="password" autocomplete="off"></label>
      <label class="fld"><span>Projekt</span>
        <span class="rowflex">
          <input id="dodaProject" list="dodaProjList" value="${esc(S.settings.dodaProject || '')}" placeholder="Indkøb" style="flex:1">
          <datalist id="dodaProjList"></datalist>
          <button class="btn small" id="dodaLoad" type="button" ${S.settings.dodaSet ? '' : 'disabled'}>Hent</button>
        </span></label>
      <label class="fld"><span>Kontekst (valgfri, fx indkøb)</span>
        <input id="dodaContext" value="${esc(S.settings.dodaContext || '')}" placeholder="fx indkøb" autocapitalize="none"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="dodaSave">Gem doda</button>
      ${S.settings.dodaSet ? '<button class="btn small danger" id="dodaClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🍷 Cellarius (vinforslag)</h2>
    <p class="small muted">Få vinforslag til en opskrift fra din egen vinkælder – knappen <b>🍷 Vinforslag</b> sidder på
      opskriften. Kun retten sendes til Cellarius, og den svarer med flasker, I faktisk har.
      Lav en nøgle i Cellarius under Indstillinger → Integrationer (den kan kun læse kælderen).
      Konto-id'et finder du ved at åbne <code>…/api/v1/auth/me</code> på Cellarius, mens du er logget ind – det er feltet <code>account_id</code>.
      Status: ${S.settings.cellariusSet ? '<span class="good">forbundet ✓</span>' : '<span class="warn">ikke sat op</span>'}</p>
    <div class="formgrid">
      <label class="fld"><span>Cellarius' adresse</span>
        <input id="celUrl" value="${esc(S.settings.cellariusUrl || '')}" placeholder="https://app.getcellarius.com" inputmode="url" autocapitalize="none" spellcheck="false"></label>
      <label class="fld"><span>Nøgle ${S.settings.cellariusSet ? '(udfyld kun for at skifte)' : ''}</span>
        <input id="celKey" type="password" autocomplete="off"></label>
      <label class="fld"><span>Konto-id (husstanden)</span>
        <input id="celAccount" value="${esc(S.settings.cellariusAccount || '')}" placeholder="account_id" autocapitalize="none" spellcheck="false"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="celSave">Gem Cellarius</button>
      ${S.settings.cellariusSet ? '<button class="btn small danger" id="celClear">Fjern forbindelsen</button>' : ''}
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🧊 huti (fryser, køleskab og spisekammer)</h2>
    <ul class="small muted hutipunkter">
      <li><b>Madplanen</b> kan bruge det, I har i fryseren, køleskabet og spisekammeret: <b>🧊 Brug det, vi har</b> og ✨ AI-madplanen
        (det, der skal spises snart, først), og indkøbslisten viser, hvad I allerede har.</li>
      <li><b>Indkøbslisten</b> kan hente hutis indkøbsliste: <b>🧊 Hent fra huti</b> kopierer posterne hertil – Kokkeri ændrer intet i huti.</li>
    </ul>
    <p class="small muted">En <b>læsenøgle</b> er nok. Lav en personlig læsenøgle i huti under
      <i>Indstillinger → Forbindelser (Adgangsnøgler)</i>. Kun en administrator kan forbinde, teste og afbryde.</p>
    <details class="small muted hutidetaljer"><summary>»Tag ud i huti« og skrivenøgler</summary>
      <p style="margin:6px 0">Knappen »Tag ud i huti« kræver en skrivenøgle (<i>Read and change</i>). Den giver Kokkeris server
        alle hutis skriveværktøjer, selv om Kokkeri kun bruger <code>take_stock</code> (kun madvarer, kun når nogen klikker) – vælg den kun,
        hvis I vil have den knap. Forbindelsen er fælles for alle Kokkeris brugere, og nøglen forlader aldrig Kokkeris server.</p>
    </details>
    <p class="small muted">Status: ${!S.settings.hutiSet ? '<span class="warn">ikke forbundet</span>'
        : S.settings.hutiStatus && S.settings.hutiStatus.ok
          ? `<span class="good">forbundet ✓</span> – ${+S.settings.hutiStatus.total || 0} madvarer, ${+S.settings.hutiStatus.eatSoon || 0} skal spises snart${S.settings.hutiStatus.canWrite ? ' · kan tage ud' : ' · kun læse'}`
          : S.settings.hutiStatus && S.settings.hutiStatus.kode ? '<span class="warn">forbundet, men sidste test fejlede</span>' : '<span class="good">forbundet</span>'}</p>
    ${S.me.isAdmin ? `<div class="formgrid">
      <label class="fld"><span>hutis adresse</span>
        <input id="hutiUrl" value="${esc(S.settings.hutiUrl || '')}" placeholder="https://huti.example.dk" inputmode="url" autocapitalize="none" spellcheck="false"></label>
      <label class="fld"><span>Nøgle (huti_…) ${S.settings.hutiKeySet ? '(udfyld kun for at skifte – en ny adresse kræver den igen)' : ''}</span>
        <input id="hutiKey" type="password" autocomplete="off" placeholder="huti_…"></label>
    </div>
    <div class="rowflex">
      <button class="btn primary" id="hutiSave">${S.settings.hutiSet ? 'Gem huti' : 'Forbind huti'}</button>
      ${S.settings.hutiSet ? '<button class="btn" id="hutiTest">Test</button><button class="btn small danger" id="hutiClear">Afbryd</button>' : ''}
      <span class="small" id="hutiMsg"></span>
    </div>` : `<div class="formgrid">
      <label class="fld"><span>hutis adresse</span>
        <input id="hutiUrl" value="${esc(S.settings.hutiUrl || '')}" placeholder="ikke forbundet" disabled></label>
    </div>
    <p class="small muted">Kun en administrator kan ændre forbindelsen til huti.</p>`}
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">📅 Madplan i din kalender</h2>
    <p class="small muted">Abonnér på madplanen i Apple/Google Kalender med dette link:</p>
    <div class="rowflex">
      <input id="icalUrl" readonly value="${esc(location.origin + '/api/madplan.ics?token=' + (S.settings.icalToken || ''))}" style="flex:1;min-width:260px">
      <button class="btn small" id="icalCopy">Kopiér</button>
    </div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">Claude-adgang (MCP)</h2>
    <p class="small muted">Lad Claude læse og skrive i dine opskrifter, din madplan og din
      indkøbsliste. <b>claude.ai</b> forbinder du med knappen »Add custom connector« og
      adressen herunder – du bliver sendt hertil for at godkende. <b>Claude Code</b> og
      <b>Claude Desktop</b> bruger i stedet en nøgle fra <b>Adgangsnøgler</b> herunder.</p>
    <div id="accessBox" class="muted small">Henter …</div>
  </div>

  <div class="panelbox">
    <h2 style="margin-top:0">🔑 Adgangsnøgler</h2>
    <p class="small muted">Nøgler til andre apps og scripts, der skal læse eller ændre Kokkeri – fx Claude Code, Claude Desktop,
      qlk (»Send til Kokkeri«) eller dit eget script. Giv hver app sin egen nøgle, så du kan tilbagekalde den alene.
      Vælg <i>Kun læsning</i>, når appen ikke skal ændre noget.</p>
    <div id="tokenBox" class="muted small">Henter …</div>
  </div>
  </div>

  <div class="fane" data-fane="data">
  <div class="panelbox">
    <h2 style="margin-top:0">Backup & import</h2>
    <div class="rowflex">
      <button class="btn" id="bakJson">⬇️ Download backup (JSON)</button>
      ${S.me.isAdmin ? '<button class="btn" id="bakDb">⬇️ Download database (.db)</button>' : ''}
      ${S.me.isAdmin ? '<button class="btn" id="bakRestore">⬆️ Gendan fra JSON…</button><input id="bakFile" type="file" accept=".json" hidden>' : ''}
    </div>
    <h3>🌶️ Flyt fra Paprika</h3>
    <p class="small muted">Eksportér hele dit bibliotek i Paprika (Indstillinger → Export → Paprika Recipe Format)
      og vælg <b>.paprikarecipes</b>-filen her. Opskrifter, billeder, tider, kategorier og vurderinger følger med;
      dubletter (samme titel) springes over.</p>
    <button class="btn" id="papImport">⬆️ Importér Paprika-eksport…</button>
    <input id="papFile" type="file" accept=".paprikarecipes,.paprikarecipe" hidden>
    <span class="small muted" id="papStatus"></span>
  </div>

  ${S.me.isAdmin ? `<div class="panelbox" style="border-color:var(--red)">
    <h2 style="margin-top:0">🗑️ Ryd data</h2>
    <p class="small muted">Sletter indhold permanent – brugere, kategorier, AI-nøgle og øvrige
      indstillinger bevares. Tag en backup først, hvis du er i tvivl.</p>
    <button class="btn danger" id="wipeOpen">Vælg hvad der skal slettes…</button>
  </div>` : ''}
  </div>

  <div class="fane" data-fane="konto">
  <div class="panelbox">
    <h2 style="margin-top:0">Min konto</h2>
    <p class="small muted">Logget ind som <b>${esc(S.me.username)}</b>${S.me.isAdmin ? ' (administrator)' : ''}</p>
    <h3>Passkeys</h3>
    ${(S.me.passkeys || []).length ? `<table class="data" style="max-width:480px"><tbody>
      ${S.me.passkeys.map(pk => `<tr><td>🔑 ${esc(pk.label)}</td><td class="small muted">${fmtDate(pk.created)}</td>
        <td class="right"><button class="iconbtn" data-pkdel="${esc(pk.id)}">✕</button></td></tr>`).join('')}
    </tbody></table>` : '<p class="small muted">Ingen passkeys endnu.</p>'}
    <button class="btn small" id="pkAdd">➕ Tilføj passkey til denne enhed</button>
    <h3>Skift kodeord</h3>
    <div class="formgrid" style="max-width:560px">
      <label class="fld"><span>Nuværende kodeord</span><input id="pwCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>Nyt kodeord</span><input id="pwNew" type="password" autocomplete="new-password"></label>
      <label class="fld"><span>&nbsp;</span><button class="btn" id="pwSave">Skift kodeord</button></label>
    </div>
    <h3>Genoprettelseskoder</h3>
    <p class="small muted">Glemmer du kodeordet, kan du sætte et nyt med en af koderne under »Glemt kodeord?«
      på login-siden. Hver kode virker én gang.</p>
    <p class="small ${S.me.recoveryLeft ? 'muted' : 'warn'}" id="recStatus">${S.me.recoveryLeft
      ? `Du har <b>${S.me.recoveryLeft}</b> ubrugt${S.me.recoveryLeft === 1 ? ' kode' : 'e koder'}. Laver du nye, holder de gamle op med at virke.`
      : '⚠️ Du har ingen koder.'}</p>
    <div class="formgrid" style="max-width:560px">
      <label class="fld"><span>Nuværende kodeord</span><input id="recCur" type="password" autocomplete="current-password"></label>
      <label class="fld"><span>&nbsp;</span><button class="btn" id="recNew">Lav ${S.me.recoveryLeft ? 'nye ' : ''}koder</button></label>
    </div>
  </div>
  </div>

  ${S.me.isAdmin ? `<div class="fane" data-fane="brugere">
  <div class="panelbox">
    <h2 style="margin-top:0">Brugere (admin)</h2>
    <div id="adminUsers" class="muted small">Henter …</div>
  </div>
  </div>` : ''}`;
};

/* Faneskiftet.
 *
 * Valget bor i localStorage, ikke i S: det afhaenger af, hvad man sidst var i
 * gang med paa DENNE maskine, ikke af kontoen - samme begrundelse som temaet.
 * Findes den oenskede fane ikke (»Brugere« for en, der ikke er admin), falder
 * vi tilbage til den foerste; ellers aabner man indstillingerne og ser en tom
 * side. Kaldes ogsaa udefra (kommandopaletten), naar et bestemt felt skal frem. */
function visSettingsFane(id) {
  const faner = $$('#app .fane').map(el => el.dataset.fane);
  if (!faner.length) return;
  const valgt = faner.includes(id) ? id : faner[0];
  $$('#app .fane').forEach(el => { el.hidden = el.dataset.fane !== valgt; });
  $$('#app .fanebtn').forEach(el => {
    const paa = el.dataset.fane === valgt;
    el.classList.toggle('on', paa);
    el.setAttribute('aria-selected', paa ? 'true' : 'false');
  });
  try { localStorage.setItem('kk_settings_fane', valgt); } catch (e) {}
  /* sideoversigten viser kun den synlige fanes kort */
  if (typeof byggToc === 'function') byggToc();
  /* Fanen staar ogsaa i adressen (/indstillinger/data), saa et genindlaes
   * lander paa den. Et faneskift RETTER adressen - det er ikke et sideskift,
   * og tilbage-knappen skal foere ud af indstillingerne, ikke gennem fanerne.
   * Staar adressen endnu ikke paa indstillingerne (vi er midt i goto), maa der
   * IKKE rettes: det ville skrive over den forrige sides post i historikken.
   * render() skriver selv den nye post lige bagefter. */
  if (S.view === 'settings' && S.viewArg !== valgt) {
    S.viewArg = valgt;
    const her = ruteForSti(location.pathname);
    if (her && her.side === 'settings') synkAdresse(true);
  }
}
function bindSettingsFaner() {
  let gemt = null;
  try { gemt = localStorage.getItem('kk_settings_fane'); } catch (e) {}
  // adressens fane vinder over den gemte - det er den, der blev bedt om
  visSettingsFane(S.viewArg || gemt);
  $$('#app .fanebtn').forEach(el => el.onclick = () => {
    visSettingsFane(el.dataset.fane);
    // en fane man skifter til, skal begynde ved sin foerste overskrift
    window.scrollTo(0, 0);
  });
}

/* ---------------- Claude-adgang (forbundne apps) og Adgangsnoegler ----------------
 * v56: noeglerne har deres eget kort (#tokenBox) lige efter Claude-adgang (#accessBox).
 * Samme /api/access-kald fylder begge - logikken og ruterne er uaendrede. */
async function tegnAdgang() {
  const box = $('#accessBox');
  const tbox = $('#tokenBox');
  if (!box) return;
  let d;
  try { d = await api('/api/access'); } catch (e) {
    box.textContent = 'Kunne ikke hente adgangen.';
    if (tbox) tbox.textContent = 'Kunne ikke hente nøglerne.';
    return;
  }
  box.innerHTML = `
    <div class="fld" style="max-width:560px">
      <span class="small muted">Adresse til connector</span>
      <div class="rowflex"><input id="mcpUrl" readonly value="${esc(d.mcpUrl)}" style="flex:1;min-width:0">
        <button class="btn small" id="mcpCopy">Kopiér</button></div>
    </div>
    <h3>Forbundne apps</h3>
    ${d.connections.length ? `<div class="kilder">${d.connections.map(c => `<div class="kilde">
        <div class="kildenavn"><b>${esc(c.name)}</b></div>
        <div class="kildetal small muted">forbundet ${fmtDate(String(c.last_token || '').slice(0, 10))}</div>
        <button class="btn small danger" data-conndel="${esc(c.id)}">Fjern</button></div>`).join('')}</div>`
      : '<p class="small muted">Ingen apps er forbundet endnu.</p>'}`;
  if (tbox) tbox.innerHTML = `
    ${d.tokens.length ? `<div class="kilder">${d.tokens.map(t => `<div class="kilde">
        <div class="kildenavn"><b>${esc(t.label || 'Uden navn')}</b>
          <span class="muted small">${t.scope === 'read' ? 'kun læsning' : 'fuld adgang'}</span></div>
        <div class="kildetal small muted">${t.last_used ? 'brugt ' + fmtDate(t.last_used.slice(0, 10)) : 'aldrig brugt'}</div>
        <button class="btn small danger" data-tokdel="${esc(t.id)}">Slet</button></div>`).join('')}</div>`
      : '<p class="small muted">Ingen nøgler endnu.</p>'}
    <div class="rowflex" style="margin-top:10px">
      <input id="tokLabel" placeholder="Navn, fx »Claude på laptoppen« eller »qlk«" style="max-width:260px;flex:1 1 200px;min-width:0">
      <select id="tokScope">
        <option value="full">Fuld adgang</option>
        <option value="read">Kun læsning</option>
      </select>
      <button class="btn small" id="tokNew">Lav nøgle</button>
    </div>`;

  $('#mcpCopy').onclick = () => { $('#mcpUrl').select(); document.execCommand('copy'); toast('Adressen er kopieret'); };
  $$('[data-conndel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen? Appen mister adgangen med det samme.')) return;
    await api('/api/access/connection/revoke', { body: { clientId: b.dataset.conndel } });
    toast('Forbindelsen er fjernet');
    tegnAdgang();
  });
  $$('[data-tokdel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Slet nøglen? Det, der bruger den, mister adgangen.')) return;
    await api('/api/access/token/revoke', { body: { id: b.dataset.tokdel } });
    toast('Nøglen er slettet');
    tegnAdgang();
  });
  $('#tokNew').onclick = async () => {
    const r = await api('/api/access/token', { body: { label: $('#tokLabel').value, scope: $('#tokScope').value } });
    /* Klarteksten findes kun her og nu - serveren gemmer kun en hash. */
    openModal(`<h2>🔑 Nøglen er lavet</h2>
      <p class="small muted">Kopiér den nu – den kan ikke vises igen. Serveren gemmer kun et aftryk af den.</p>
      <textarea readonly rows="3" style="width:100%;font-family:ui-monospace,monospace">${esc(r.token)}</textarea>
      <p class="small muted">I Claude Code: <code>claude mcp add --transport http kokkeri ${esc(d.mcpUrl)} --header "Authorization: Bearer DIN_NØGLE"</code></p>
      <div class="actions"><button class="btn primary" id="tokOk">Færdig</button></div>`,
      m => { m.querySelector('#tokOk').onclick = () => { closeModal(); tegnAdgang(); }; }, true);
  };
}

RENDER.settings_bind = () => {
  bindSettingsFaner();
  let logoData = undefined; // undefined = uaendret, '' = fjern
  $('#logoPick').onclick = () => $('#logoFile').click();
  $('#logoFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    logoData = await blobToScaledDataUrl(f, 400, { png: true }); // PNG bevarer transparens
    $('#logoPick').textContent = 'Logo valgt ✓';
  };
  const ld = $('#logoDel');
  if (ld) ld.onclick = () => { logoData = ''; ld.disabled = true; };

  $('#setSave').onclick = async () => {
    const patch = Object.assign({}, S.settings.app || {}, {
      appTitle: $('#setTitle').value.trim() || 'Kokkeri',
      defaultServings: parseInt($('#setServ').value, 10) || 4,
      timerPresets: $('#setPresets').value.split(',').map(s => parseInt(s, 10)).filter(n => n > 0),
      categories: $('#setCats').value.split('\n').map(s => s.trim()).filter(Boolean)
    });
    const settings = { app: patch };
    if (logoData !== undefined) settings.logo = logoData;
    await saveSettings(settings);
    render();
  };

  $('#aiProv').onchange = () => {
    const local = $('#aiProv').value === 'openai';
    $('#aiClaudeFields').hidden = local;
    $('#aiLocalFields').hidden = !local;
  };
  $('#aiSave').onclick = async () => {
    const local = $('#aiProv').value === 'openai';
    const settings = { ai_provider: local ? 'openai' : 'claude' };
    if (local) {
      settings.ai_url = $('#aiUrl').value.trim().replace(/\/+$/, '');
      settings.ai_model = $('#aiModelLocal').value.trim();
    } else {
      const key = $('#aiKey').value.trim();
      if (key) settings.ai_key = key;
      settings.ai_model = $('#aiModel').value.trim();
    }
    await saveSettings(settings);
    render();
  };
  const clearKey = $('#aiClearKey');
  if (clearKey) clearKey.onclick = async () => {
    if (!await confirmBox('Fjern AI-nøglen fra serveren?', 'Fjern')) return;
    await saveSettings({ ai_key: '' });
    render();
  };

  bindTilbud();

  $('#haSave').onclick = async () => {
    const settings = {
      ha_url: $('#haUrl').value.trim().replace(/\/+$/, ''),
      ha_entity: $('#haEntity').value.trim()
    };
    const token = $('#haToken').value.trim();
    if (token) settings.ha_token = token;
    await saveSettings(settings);
    render();
  };

  $('#tdLoad').onclick = async () => {
    const btn = $('#tdLoad');
    btn.disabled = true;
    btn.textContent = 'Henter …';
    try {
      const r = await api('/api/todoist/projects');
      const sel = $('#tdProject');
      const cur = S.settings.todoistProject || '';
      sel.innerHTML = '<option value="">Indbakke (standard)</option>' +
        r.projects.map(p2 => `<option value="${esc(p2.id)}"${p2.id === cur ? ' selected' : ''}>${esc(p2.name)}</option>`).join('');
      toast('Hentede ' + r.projects.length + ' projekter – vælg ét og tryk Gem');
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
    btn.textContent = 'Hent';
  };
  $('#tdSave').onclick = async () => {
    const settings = { todoist_project: $('#tdProject').value };
    const token = $('#tdToken').value.trim();
    if (token) settings.todoist_token = token;
    await saveSettings(settings);
    render();
  };

  $('#dodaLoad').onclick = async () => {
    const btn = $('#dodaLoad');
    btn.disabled = true;
    btn.textContent = 'Henter …';
    try {
      const r = await api('/api/doda/projects');
      $('#dodaProjList').innerHTML = r.projects.map(n => `<option value="${esc(n)}">`).join('');
      toast(r.projects.length ? `Hentede ${r.projects.length} projekter – vælg ét i feltet` : 'doda har ingen projekter endnu – skriv et navn, så oprettes det');
    } catch (e) { toast(e.message, true); }
    btn.disabled = false;
    btn.textContent = 'Hent';
  };
  $('#dodaSave').onclick = async () => {
    const settings = {
      doda_url: $('#dodaUrl').value.trim().replace(/\/+$/, ''),
      doda_project: $('#dodaProject').value.trim().replace(/"/g, ''),
      doda_context: $('#dodaContext').value.trim()
    };
    const key = $('#dodaKey').value.trim();
    if (key) settings.doda_key = key;
    await saveSettings(settings);
    if (S.settings.dodaSet) {
      /* Proev forbindelsen med det samme - ellers opdages en forkert noegle
       * foerst ved koekkenbordet. */
      try {
        await api('/api/doda/test', { body: {} });
        toast('doda er forbundet ✓');
      } catch (e) { toast('doda: ' + e.message, true); }
    }
    render();
  };
  /* Fjern forbindelsen (v47): tokenet slettes paa serveren, og knappen
   * forsvinder fra Indkoebslisten. Adresse/projekt ryger med, saa en senere
   * forbindelse starter forfra. */
  const haClear = $('#haClear');
  if (haClear) haClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til Home Assistant?', 'Fjern')) return;
    await saveSettings({ ha_token: '', ha_url: '', ha_entity: '' });
    render();
  };
  const tdClear = $('#tdClear');
  if (tdClear) tdClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til Todoist? Knappen forsvinder fra Indkøbslisten.', 'Fjern')) return;
    await saveSettings({ todoist_token: '', todoist_project: '' });
    render();
  };
  const dodaClear = $('#dodaClear');
  if (dodaClear) dodaClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til doda?', 'Fjern')) return;
    await saveSettings({ doda_key: '', doda_url: '' });
    render();
  };

  $('#celSave').onclick = async () => {
    const settings = {
      cellarius_url: $('#celUrl').value.trim().replace(/\/+$/, ''),
      cellarius_account: $('#celAccount').value.trim()
    };
    const key = $('#celKey').value.trim();
    if (key) settings.cellarius_key = key;
    await saveSettings(settings);
    if (S.settings.cellariusSet) {
      try {
        const r = await api('/api/cellarius/test', { body: {} });
        S.settings.cellariusAccount = r.konto || S.settings.cellariusAccount;
        toast(r.mode === 'ai' ? 'Cellarius er forbundet ✓ – forslagene laves af Kokkeris AI ud fra kælderen' : 'Cellarius er forbundet ✓');
      } catch (e) { toast('Cellarius: ' + e.message, true); }
    }
    render();
  };
  const celClear = $('#celClear');
  if (celClear) celClear.onclick = async () => {
    if (!await confirmBox('Fjern forbindelsen til Cellarius? Knappen Vinforslag forsvinder fra opskrifterne.', 'Fjern')) return;
    await saveSettings({ cellarius_key: '', cellarius_url: '', cellarius_account: '' });
    render();
  };

  if ($('#hutiUrl')) hutiIndstillingerBind();

  const wipeBtn = $('#wipeOpen');
  if (wipeBtn) wipeBtn.onclick = wipeModal;

  $('#papImport').onclick = () => $('#papFile').click();
  $('#papFile').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    const status = $('#papStatus');
    const btn = $('#papImport');
    btn.disabled = true;
    status.textContent = 'Læser filen …';
    try {
      const res = await importPaprikaFile(f, (i, total) => {
        status.textContent = `Importerer ${i} af ${total} …`;
      });
      toast(`Paprika-import: ${res.imported} nye opskrifter` +
        (res.skipped ? `, ${res.skipped} dubletter sprunget over` : '') +
        (res.failed ? `, ${res.failed} fejlede` : ''));
      status.textContent = '';
      render();
    } catch (err2) {
      status.textContent = '';
      btn.disabled = false;
      toast('Import fejlede: ' + err2.message, true);
    }
  };

  $('#icalCopy').onclick = () => {
    $('#icalUrl').select();
    navigator.clipboard.writeText($('#icalUrl').value).then(() => toast('Link kopieret'));
  };

  /* Serveren streamer backuppen og saetter selv filnavnet (Content-Disposition).
   * Hentet med api() + JSON.stringify laa den i hukommelsen tre gange. */
  $('#bakJson').onclick = () => { location.href = '/api/backup'; };
  const bdb = $('#bakDb');
  if (bdb) bdb.onclick = () => { location.href = '/api/backup.db'; };
  const brs = $('#bakRestore');
  if (brs) {
    brs.onclick = () => $('#bakFile').click();
    $('#bakFile').onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      let data;
      try { data = JSON.parse(await f.text()); } catch (err) { return toast('Filen er ikke gyldig JSON', true); }
      if (!Array.isArray(data.items)) return toast('Ligner ikke en Kokkeri-backup', true);
      const replace = await confirmBox(`Gendan ${data.items.length} elementer fra backup? Vælg "Erstat alt" for at overskrive alt eksisterende.`, 'Erstat alt');
      /* I portioner: en backup med billeder fylder hundredvis af megabyte, og
       * ét POST ville baade ramme serverens graense og fylde hukommelsen.
       * Foerste kald rydder (hvis "erstat alt") og saetter indstillingerne. */
      let gendannet = 0;
      try {
        await api('/api/restore', { body: { begin: true, settings: data.settings || null, replace } });
        for (let i = 0; i < data.items.length; i += 50) {
          const del = data.items.slice(i, i + 50);
          const r = await api('/api/restore', { body: { items: del } });
          gendannet += r.restored || 0;
          toast(`Gendanner … ${Math.min(i + 50, data.items.length)} af ${data.items.length}`);
        }
      } catch (err) { return toast('Gendannelsen stoppede: ' + err.message, true); }
      toast('Gendannede ' + gendannet + ' elementer');
      const items = await api('/api/items?fields=card');
      S.items = items.items || [];
      S.hydrated = false;
      reindex();
      hydrateItems();
      render();
    };
  }

  $('#pkAdd').onclick = passkeyRegister;
  $$('[data-pkdel]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Fjern denne passkey?', 'Fjern')) return;
    const r = await api('/api/webauthn/credentials/' + encodeURIComponent(b.dataset.pkdel), { method: 'DELETE', body: {} });
    S.me = r.me;
    render();
  });

  $('#pwSave').onclick = async () => {
    try {
      await api('/api/password', { body: { current: $('#pwCur').value, password: $('#pwNew').value } });
      toast('Kodeordet er skiftet');
      $('#pwCur').value = $('#pwNew').value = '';
    } catch (e) { toast(e.message, true); }
  };

  $('#recNew').onclick = async () => {
    try {
      const r = await api('/api/recovery-codes', { body: { current: $('#recCur').value } });
      S.me = r.me;
      render();
      visGenoprettelseskoder(r.codes);
    } catch (e) { toast(e.message, true); }
  };

  tegnAdgang();
  if (S.me.isAdmin) loadAdminUsers();
};

/* Koderne findes kun her og nu - serveren har kun deres hash. */
function visGenoprettelseskoder(koder) {
  const tekst = `Kokkeri – genoprettelseskoder for ${S.me.username}\n${location.origin}\n\n${koder.join('\n')}\n\nHver kode virker én gang.\n`;
  openModal(`<h2>🛟 Dine genoprettelseskoder</h2>
    <p>Gem dem et sikkert sted uden for Kokkeri, fx i din kodeordshusker. <b>De vises kun denne ene gang.</b></p>
    <pre id="recKoder" style="font-size:16px;line-height:1.7;columns:2;user-select:all">${koder.map(esc).join('\n')}</pre>
    <div class="actions">
      <button class="btn" id="recHent">⬇️ Hent som fil</button>
      <button class="btn" id="recKopi">📋 Kopiér</button>
      <button class="btn primary" id="recLuk">Jeg har gemt dem</button>
    </div>`, m => {
    m.querySelector('#recLuk').onclick = closeModal;
    m.querySelector('#recKopi').onclick = async () => {
      /* clipboard findes ikke over http */
      try { await navigator.clipboard.writeText(tekst); toast('Koderne er kopieret'); }
      catch (e) { toast('Kunne ikke kopiere – markér koderne, eller hent dem som fil', true); }
    };
    m.querySelector('#recHent').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([tekst], { type: 'text/plain;charset=utf-8' }));
      a.download = 'kokkeri-genoprettelseskoder.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
  });
}

async function loadAdminUsers() {
  const host = $('#adminUsers');
  if (!host) return;
  try {
    const r = await api('/api/admin/users');
    host.className = '';
    host.innerHTML = `
      <label class="chk" style="margin-bottom:10px"><input type="checkbox" id="admAllowReg" ${r.allowRegistration ? 'checked' : ''}>
        Tillad registrering af nye brugere</label>
      ${r.allowRegistration ? `<p class="small warn" id="admRegAdvarsel">⚠️ Registreringen er åben: enhver kan oprette en konto og se/bruge huti-forbindelsen
        (og de andre fælles integrationer). Slå den fra, når husstanden er oprettet.</p>` : ''}
      <div class="tablewrap"><table class="data"><thead>
        <tr><th>Bruger</th><th>Oprettet</th><th>Passkeys</th><th>Rolle</th><th></th></tr></thead><tbody>
        ${r.users.map(u => `<tr>
          <td>${esc(u.username)}${u.id === S.me.id ? ' <span class="muted small">(dig)</span>' : ''}</td>
          <td class="small muted">${fmtDate(u.created)}</td>
          <td>${u.passkeys}</td>
          <td>${u.isAdmin ? '<span class="chip on">admin</span>' : '<span class="chip">bruger</span>'}</td>
          <td class="right nowrap">
            <button class="btn small" data-admpw="${u.id}">Nyt kodeord</button>
            <button class="btn small" data-admrole="${u.id}" data-isadmin="${u.isAdmin ? 1 : 0}">${u.isAdmin ? 'Fjern admin' : 'Gør til admin'}</button>
            ${u.id !== S.me.id ? `<button class="btn small danger" data-admdel="${u.id}" data-name="${esc(u.username)}">Slet</button>` : ''}
          </td></tr>`).join('')}
      </tbody></table></div>`;
    $('#admAllowReg').onchange = async e => {
      await api('/api/admin/settings', { body: { allowRegistration: e.target.checked } });
      toast('Gemt');
      loadAdminUsers();                 // advarslen foelger med
    };
    $$('[data-admpw]').forEach(b => b.onclick = async () => {
      const pw = prompt('Nyt kodeord (mindst 8 tegn):');
      if (!pw) return;
      try { await api(`/api/admin/users/${b.dataset.admpw}/password`, { body: { password: pw } }); toast('Kodeord sat'); }
      catch (e) { toast(e.message, true); }
    });
    $$('[data-admrole]').forEach(b => b.onclick = async () => {
      try {
        await api(`/api/admin/users/${b.dataset.admrole}/role`, { body: { isAdmin: b.dataset.isadmin !== '1' } });
        loadAdminUsers();
      } catch (e) { toast(e.message, true); }
    });
    $$('[data-admdel]').forEach(b => b.onclick = async () => {
      if (!await confirmBox(`Slet brugeren "${b.dataset.name}"?`)) return;
      try { await api('/api/admin/users/' + b.dataset.admdel, { method: 'DELETE', body: {} }); loadAdminUsers(); }
      catch (e) { toast(e.message, true); }
    });
  } catch (e) {
    host.textContent = 'Kunne ikke hente brugere: ' + e.message;
  }
}

/* ---------------- ryd data (admin) ----------------
 * To spaerringer mod uheld: man skal vaelge datatyperne aktivt, OG skrive
 * KOKKERI. Ordet tjekkes ogsaa server-side. */
const WIPE_KINDS = [
  { kind: 'recipe', navn: 'Opskrifter', ico: '📖' },
  { kind: 'planEntry', navn: 'Madplan', ico: '📅' },
  { kind: 'menu', navn: 'Madplan-skabeloner', ico: '📋' },
  { kind: 'festmenu', navn: 'Menuer', ico: '🥂' },
  { kind: 'shopItem', navn: 'Indkøbsliste', ico: '🛒' },
  { kind: 'pantryItem', navn: 'Forråd', ico: '🏺' },
  { kind: 'crawlSeen', navn: 'Hentede sider (huskes ved masse-import)', ico: '📚' }
];
function wipeModal() {
  const antal = k => K(k).length;
  openModal(`<h2>🗑️ Ryd data</h2>
    <p class="small muted">Vælg hvad der skal slettes. Det kan <b>ikke</b> fortrydes –
      hverken brugere, kategorier eller andre indstillinger røres.</p>
    <div style="margin:12px 0">
      ${WIPE_KINDS.map(w => `<label class="chk" style="padding:5px 0">
        <input type="checkbox" data-wk="${w.kind}">
        <span>${w.ico} ${w.navn} <span class="muted small">(${antal(w.kind)})</span></span></label>`).join('')}
    </div>
    <div class="rowflex" style="margin-bottom:12px">
      <button class="btn small" id="wipeAll">Markér alt</button>
      <button class="btn small" id="wipeNone">Fjern markering</button>
      <span style="flex:1"></span>
      <button class="btn small" id="wipeBackup">⬇️ Tag backup først</button>
    </div>
    <label class="fld"><span>Skriv <b>KOKKERI</b> for at bekræfte</span>
      <input id="wipeWord" autocomplete="off" placeholder="KOKKERI"></label>
    <p class="small warn" id="wipeMsg" style="min-height:18px"></p>
    <div class="actions">
      <button class="btn" id="wipeCancel">Annullér</button>
      <button class="btn danger" id="wipeGo" disabled>Slet permanent</button>
    </div>`, m => {
    const word = m.querySelector('#wipeWord');
    const go = m.querySelector('#wipeGo');
    const bokse = () => [...m.querySelectorAll('[data-wk]')];
    const valgte = () => bokse().filter(b => b.checked).map(b => b.dataset.wk);
    const opdater = () => {
      const n = valgte().length;
      const ordOk = word.value.trim().toUpperCase() === 'KOKKERI';
      go.disabled = !n || !ordOk;
      go.textContent = n ? `Slet ${valgte().reduce((a, k) => a + K(k).length, 0)} elementer permanent` : 'Slet permanent';
      m.querySelector('#wipeMsg').textContent = !n ? 'Vælg mindst én datatype'
        : (!ordOk ? 'Skriv KOKKERI for at låse op' : '');
    };
    bokse().forEach(b => b.onchange = opdater);
    word.oninput = opdater;
    m.querySelector('#wipeAll').onclick = () => { bokse().forEach(b => b.checked = true); opdater(); };
    m.querySelector('#wipeNone').onclick = () => { bokse().forEach(b => b.checked = false); opdater(); };
    m.querySelector('#wipeBackup').onclick = () => { location.href = '/api/backup'; };
    m.querySelector('#wipeCancel').onclick = closeModal;
    go.onclick = async () => {
      const kinds = valgte();
      go.disabled = true;
      try {
        const r = await api('/api/wipe', { body: { kinds, confirm: word.value.trim() } });
        S.items = S.items.filter(it => !kinds.includes(it.kind));
        reindex();
        closeModal();
        toast(`${r.deleted} elementer slettet`);
        render();
      } catch (e) {
        m.querySelector('#wipeMsg').textContent = e.message;
        go.disabled = false;
      }
    };
    opdater();
    word.focus();
  });
}

/* start appen */

/* ---------------- tilbud fra eTilbudsavis (v44) ----------------
 * Butikslisten hentes fra serveren (der cacher den et doegn). Dagligvarekaederne
 * vises som knapper; alt andet (ca. 300 kaeder - ogsaa byggemarkeder) kan
 * tilfoejes ved navn. Valget gemmes som settings `tilbud` (JSON). */
const DAGLIGVARE_RE = /^(netto|rema 1000|føtex|bilka|lidl|365discount|brugsen|superbrugsen|kvickly|meny|spar|løvbjerg|min købmand|abc lavpris|let-køb|salling|irma|nemlig|coop\.dk mad)$/i;

function bindTilbud() {
  const box = $('#tilbudBox');
  if (!box) return;
  const gemt = S.settings.tilbud || {};
  const tb = {
    postnr: gemt.postnr || '', by: gemt.by || '', lat: gemt.lat, lng: gemt.lng,
    radiusKm: gemt.radiusKm || 20, butikker: (gemt.butikker || []).slice()
  };
  let alle = [];
  const valgt = id => tb.butikker.some(b => b.id === id);
  const tegn = () => {
    const vis = alle.filter(b => DAGLIGVARE_RE.test(b.navn));
    for (const b of tb.butikker) if (!vis.some(v => v.id === b.id)) vis.push({ id: b.id, navn: b.navn });
    $('#tbButikker').innerHTML = vis.length ? vis.map(b =>
      `<button type="button" class="chip chipbtn${valgt(b.id) ? ' sel' : ''}" data-tbid="${esc(b.id)}" data-tbnavn="${esc(b.navn)}">${valgt(b.id) ? '✓ ' : ''}${esc(b.navn)}</button>`).join('')
      : '<span class="small muted">Kunne ikke hente butikkerne.</span>';
    $('#tbAntal').textContent = tb.butikker.length ? '(' + tb.butikker.length + ' valgt)' : '(ingen valgt endnu)';
    $$('#tbButikker [data-tbid]').forEach(c => c.onclick = () => {
      const id = c.dataset.tbid;
      tb.butikker = valgt(id) ? tb.butikker.filter(b => b.id !== id) : tb.butikker.concat({ id, navn: c.dataset.tbnavn });
      tegn();
    });
  };
  api('/api/tilbud/butikker').then(r => {
    alle = r.butikker || [];
    $('#tbAlle').innerHTML = alle.map(b => `<option value="${esc(b.navn)}">`).join('');
    tegn();
  }).catch(e => { tegn(); toast('Butikkerne: ' + e.message, true); });

  const andet = $('#tbAndet');
  andet.onchange = () => {
    const b = alle.find(x => x.navn.toLowerCase() === andet.value.trim().toLowerCase());
    if (!b) return toast('Kender ikke en butik ved det navn', true);
    if (!valgt(b.id)) tb.butikker.push({ id: b.id, navn: b.navn });
    andet.value = '';
    tegn();
  };
  const postnr = $('#tbPostnr');
  postnr.oninput = async () => {
    const v = postnr.value.trim();
    if (!/^\d{4}$/.test(v)) { if (!v) { tb.postnr = ''; tb.by = ''; tb.lat = tb.lng = null; $('#tbBy').textContent = ''; } return; }
    $('#tbBy').textContent = '…';
    try {
      const r = await api('/api/tilbud/postnr?nr=' + v);
      Object.assign(tb, { postnr: r.postnr, by: r.by, lat: r.lat, lng: r.lng });
      $('#tbBy').textContent = r.by;
    } catch (e) { $('#tbBy').textContent = ''; toast(e.message, true); }
  };
  $('#tbRadius').onchange = e => { tb.radiusKm = +e.target.value; };
  $('#tbSave').onclick = async () => {
    await saveSettings({ tilbud: JSON.stringify(tb) });
    tegn();
  };
  $('#tbTest').onclick = async () => {
    const svar = $('#tbTestSvar');
    if (JSON.stringify(tb.butikker) !== JSON.stringify((S.settings.tilbud || {}).butikker || [])) {
      svar.textContent = 'Gem først dine butikker.';
      return;
    }
    svar.textContent = 'Henter …';
    try {
      const r = await api('/api/tilbud/soeg?q=kylling');
      const t = (r.tilbud || []).sort((a, b) => (a.pris ?? 1e9) - (b.pris ?? 1e9));
      svar.textContent = t.length
        ? `${t.length} tilbud. Billigst: ${t[0].butik} – ${t[0].titel} ${String(t[0].pris).replace('.', ',')} kr`
        : 'Ingen kylling på tilbud i dine butikker lige nu.';
    } catch (e) { svar.textContent = '⚠️ ' + e.message; }
  };
}


boot();
