/**
 * PLAN B // EDITOR PRIVADO CMS & GERADOR AUTOMÁTICO DE DOCUMENTAÇÃO
 * Autenticação SHA-256 client-side, CRUD completo de secções/cartões,
 * pré-visualização imediata via localStorage, geração automática de PLANO_CYBERCAFE.md
 * e publicação atómica para o GitHub Pages via REST API.
 */

(function () {
    const CMS_STORAGE_KEY = 'planb_cms_override';
    const AUTH_SESSION_KEY = 'planb_editor_auth_ok';
    const GH_TOKEN_KEY = 'planb_editor_gh_token';
    const SHEET_URL_KEY = 'planb_editor_sheet_webapp_url';
    const FINANCE_STORAGE_KEY = 'planb_finance_override';
    const DEFAULT_FALLBACK_HASH = '7f87c36b4f69f4afb5bf4decabbd57e8a701628d286449db668c802fbcb6bab3';

    let workingData = null;
    let financeData = null;
    let financeDirty = false;
    let activeTab = 'hero';
    let isDirty = false;

    function clone(obj) {
        return JSON.parse(JSON.stringify(obj));
    }

    function esc(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatEuroInt(num) {
        const n = Number(num) || 0;
        return '€ ' + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }

    function parsePriceNum(priceStr) {
        const cleaned = String(priceStr || '').replace(/[^\d.,]/g, '').replace(',', '.');
        const val = parseFloat(cleaned);
        return Number.isFinite(val) ? val : 0;
    }

    function sanitizeMermaidLabel(str) {
        return String(str || '').replace(/"/g, "'").replace(/[<>]/g, '').trim();
    }

    async function sha256Hex(text) {
        const buf = new TextEncoder().encode(text);
        const hashBuf = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(hashBuf))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }

    function loadInitialData() {
        const base = clone(window.PLANB_DEFAULT_DATA || {});
        try {
            const override = localStorage.getItem(CMS_STORAGE_KEY);
            if (override) {
                const parsed = JSON.parse(override);
                if (parsed && typeof parsed === 'object') {
                    workingData = Object.assign({}, base, parsed);
                } else {
                    workingData = base;
                }
            } else {
                workingData = base;
            }
        } catch (e) { workingData = base; }

        try {
            const fov = localStorage.getItem(FINANCE_STORAGE_KEY);
            if (fov) {
                const p = JSON.parse(fov);
                if (p && typeof p === 'object') financeData = p;
            }
        } catch (e) { }
    }

    async function loadFinanceData() {
        if (financeData) return financeData;
        try {
            const res = await fetch('finance-data.json', { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            financeData = await res.json();
            return financeData;
        } catch (e) {
            console.warn('PLAN B editor: finance-data.json não carregado.', e);
            financeData = financeData || null;
            return financeData;
        }
    }

    function getActiveHash() {
        return (workingData && workingData.meta && workingData.meta.adminPasswordHash) ||
            (window.PLANB_DEFAULT_DATA && window.PLANB_DEFAULT_DATA.meta && window.PLANB_DEFAULT_DATA.meta.adminPasswordHash) ||
            DEFAULT_FALLBACK_HASH;
    }

    function showToast(msg, isError = false) {
        const toast = document.getElementById('editor-toast');
        if (!toast) return;
        toast.textContent = msg;
        toast.style.borderColor = isError ? '#ef4444' : 'var(--amber-glow)';
        toast.style.color = isError ? '#fca5a5' : 'var(--crema-foam)';
        toast.classList.add('show');
        clearTimeout(toast._timer);
        toast._timer = setTimeout(() => toast.classList.remove('show'), 3600);
    }

    function markDirty(state = true) {
        isDirty = state;
        const pill = document.getElementById('editor-status-pill');
        if (!pill) return;
        if (state) {
            pill.textContent = '● ALTERAÇÕES POR GUARDAR';
            pill.classList.add('dirty');
        } else {
            const hasOverride = Boolean(localStorage.getItem(CMS_STORAGE_KEY));
            pill.textContent = hasOverride ? '● PRÉ-VISUALIZAÇÃO ATIVA' : '● SINCRONIZADO';
            pill.classList.toggle('dirty', hasOverride);
        }
    }

    function saveLocalPreview() {
        try {
            localStorage.setItem(CMS_STORAGE_KEY, JSON.stringify(workingData));
            markDirty(false);
            updateCounts();
            showToast('✅ Guardado! Abre index.html para pré-visualizar os novos cartões e textos.');
        } catch (e) {
            showToast('❌ Erro ao guardar no browser: ' + e.message, true);
        }
    }

    function updateCounts() {
        const map = {
            spaces: (workingData.spaces || []).length,
            specialties: (workingData.specialties || []).length,
            menu: (workingData.menu || []).length,
            rigs: (workingData.rigs || []).length,
            events: (workingData.events || []).length,
            merch: (workingData.merch || []).length,
            locations: (workingData.locations || []).length
        };
        Object.keys(map).forEach(k => {
            const el = document.getElementById(`cnt-${k}`);
            if (el) el.textContent = map[k];
        });
    }

    function populateAssetsDatalist() {
        const dl = document.getElementById('planb-assets-list');
        if (!dl || !Array.isArray(workingData.availableAssets)) return;
        dl.innerHTML = workingData.availableAssets.map(a => `<option value="${esc(a)}">`).join('');
    }

    /* ======================================================================
       FINANCE MODEL (finance-data.json) — fonte do #orcamento
       ====================================================================== */
    const FINANCE_DEFAULTS = {
        tsu: 0.2375,
        extrasVarShare: 0.15,
        foundersOnlyMonths: 3,
    };

    function num(v) {
        if (v === null || v === undefined || v === '') return 0;
        const n = Number(String(v).replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.'));
        return Number.isFinite(n) ? n : 0;
    }
    function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

    function recalcFinanceScenarios() {
        if (!financeData) return;
        const a = (financeData.scenarios && financeData.scenarios.assumptions) || {};
        const tsu = a.tsu ?? FINANCE_DEFAULTS.tsu;
        const evs = a.extrasVarShare ?? FINANCE_DEFAULTS.extrasVarShare;
        const rampMonths = a.foundersOnlyMonths ?? FINANCE_DEFAULTS.foundersOnlyMonths;
        const ticket = num(a.ticketMedio) || 2.9;
        const days = num(a.diasOperacaoMes) || 26;
        const extras = num(a.extrasMes);
        const fixedNonStaff = num(a.fixedNonStaff);
        const insumos = num(a.insumosFixos);
        const cogs = num(a.cogsPerConsumo);
        const capexCovilha = num(a.capexCovilha) || 62400;
        const capexAlt = num(a.capexCafeOnly) || 50240;
        const staffNet = num(a.staffNet);
        const staffEmployer = num(a.staffEmployer);
        const foundersEmployer = num(a.foundersEmployer);
        const months = (financeData.model && financeData.model.projection && financeData.model.projection.months) || [];
        const altMonths = (financeData.alternative && financeData.alternative.projection && financeData.alternative.projection.months) || months;

        function calc(sid, label, ms, capex, fixed, cogsPer, staffFn) {
            let cumulative = -capex;
            let payback = null;
            const rows = ms.map((m, idx) => {
                const i = idx + 1;
                const cons = Number(m.consumosDay) || 0;
                const cafe = cons * ticket * days;
                const cogsVal = cogsPer * cons * days;
                const varExtras = extras * evs;
                const staff = staffFn(i);
                const margin = cafe + extras - cogsVal - varExtras - fixed - staff;
                cumulative += margin;
                if (payback === null && cumulative >= 0) payback = i;
                return { month: m.month, consumosDay: round2(cons), cafeRevenue: round2(cafe), extras: round2(extras), cogs: round2(cogsVal), varExtras: round2(varExtras), fixed: round2(fixed), staff: round2(staff), margin: round2(margin), cumulative: round2(cumulative) };
            });
            const staffLast = staffFn(ms.length || 12);
            const fixedRun = fixed + staffLast;
            const be = (ticket > cogsPer) ? fixedRun / ((ticket - cogsPer) * days) : null;
            const marginYear = round2(rows.reduce((s, r) => s + r.margin, 0));
            const avg = rows.length ? marginYear / rows.length : 0;
            let paybackExtended = null;
            if (payback === null && cumulative < 0 && rows.length) {
                const tail = rows.slice(-9).map(r => r.margin);
                const avgTail = tail.reduce((s, v) => s + v, 0) / tail.length;
                if (avgTail > 0) paybackExtended = rows.length + Math.ceil(-cumulative / avgTail);
            }
            return { id: sid, label, capex, opexRunRate: round2(fixedRun), breakEvenConsumosDay: be ? round2(be) : null, marginYear1: marginYear, avgMarginMonth: round2(avg), paybackMonth: payback, paybackMonthExtended: paybackExtended, simplePaybackMonths: avg > 0 ? round2(capex / avg) : null, endCumulative: round2(cumulative), months: rows };
        }

        const staffNetFn = () => staffNet;
        const staffEmpFn = () => staffEmployer;
        const staffRampFn = (i) => i <= rampMonths ? foundersEmployer : staffEmployer;
        const list = [
            calc('sheet', 'Sheet atual (líquidos, insumos fixos, 6 desde mês 1)', months, capexCovilha, fixedNonStaff + insumos, 0, staffNetFn),
            calc('break-even-coerente', 'Líquidos, mas insumos como custo variável (COGS da carta)', months, capexCovilha, fixedNonStaff, cogs, staffNetFn),
            calc('custo-empresa', 'Custo empresa (TSU 23,75% + 13.º/14.º), 6 desde mês 1', months, capexCovilha, fixedNonStaff, cogs, staffEmpFn),
            calc('custo-empresa-rampa', 'Custo empresa + rampa (só fundadores nos 3 primeiros meses)', months, capexCovilha, fixedNonStaff, cogs, staffRampFn),
            calc('alt-cafe-rampa', 'Apenas Café & Leitura + rampa (CapEx 50.240 €)', altMonths.length ? altMonths : months, capexAlt, fixedNonStaff, cogs, staffRampFn),
        ];
        financeData.scenarios = financeData.scenarios || {};
        financeData.scenarios.assumptions = Object.assign({}, a, { ticketMedio: ticket, diasOperacaoMes: days, extrasMes: extras, extrasVarShare: evs, fixedNonStaff, insumosFixos: insumos, cogsPerConsumo: cogs, tsu, foundersOnlyMonths: rampMonths, staffNet, staffEmployer, foundersEmployer, capexCovilha, capexCafeOnly: capexAlt });
        financeData.scenarios.default = financeData.scenarios.default || 'custo-empresa-rampa';
        financeData.scenarios.list = list;
        financeData.meta = financeData.meta || {};
        financeData.meta.generatedAt = new Date().toISOString();
        financeData.meta.source = 'editor.html';
    }

    function saveFinanceLocal() {
        if (!financeData) return;
        recalcFinanceScenarios();
        try {
            localStorage.setItem(FINANCE_STORAGE_KEY, JSON.stringify(financeData));
            financeDirty = false;
            showToast('✅ Financeiro guardado localmente. O site (index.html) vai usar esta versão neste browser.');
        } catch (e) {
            showToast('❌ Erro a guardar finance-data: ' + e.message, true);
        }
    }

    async function syncFinanceToSheet(webAppUrl) {
        if (!webAppUrl) throw new Error('URL do Apps Script (Google Sheet) não configurado.');
        if (!financeData) throw new Error('finance-data.json não carregado.');
        recalcFinanceScenarios();
        const payload = { type: 'planb_finance_sync', sentAt: new Date().toISOString(), finance: financeData };
        // Apps Script web apps work best with text/plain to avoid CORS preflight; also use no-cors tolerant mode.
        const res = await fetch(webAppUrl, {
            method: 'POST',
            mode: 'cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(payload)
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch (e) { }
        if (!res.ok) throw new Error((json && (json.error || json.message)) || text || ('HTTP ' + res.status));
        return json || { ok: true, raw: text };
    }

    /* ======================================================================
       GERAÇÃO DE FICHEIROS (site-data.js & PLANO_CYBERCAFE.md)
       ====================================================================== */
    function generateSiteDataFile(data) {
        const stamp = new Date().toISOString();
        return `/**\n * PLAN B // FONTE ÚNICA DE VERDADE (SITE + DOCUMENTAÇÃO)\n * Gerado automaticamente pelo Editor Privado (editor.html) em ${stamp}\n */\nwindow.PLANB_DEFAULT_DATA = ${JSON.stringify(data, null, 4)};\n`;
    }

    function generatePlanMarkdown(data) {
        const menu = data.menu || [];
        const merch = data.merch || [];
        const locs = data.locations || [];
        const rigs = data.rigs || [];
        const events = data.events || [];
        const spaces = data.spaces || [];
        const specs = data.specialties || [];
        const budget = data.budget || { kpis: {}, capexRows: [], opexLines: [] };
        const contacts = data.contacts || { hubs: [], hours: [], network: [], channels: [], policy: '' };

        const capexRows = budget.capexRows || [];
        const totalCapex = capexRows.reduce((s, r) => s + (Number(r.value) || 0), 0);

        const menuByCat = {
            coffee: menu.filter(m => m.category === 'coffee'),
            croissant: menu.filter(m => m.category === 'croissant'),
            pastry: menu.filter(m => m.category === 'pastry'),
            bites: menu.filter(m => m.category === 'bites'),
            tea: menu.filter(m => m.category === 'tea')
        };

        const renderMenuRows = (list) => list.map(m =>
            `| **${m.id}** | **${m.title}** | **${m.price}** | ${m.tech} | \`${m.img}\` |`
        ).join('\n');

        const merchPieLines = merch
            .filter(m => parsePriceNum(m.price) > 0)
            .map(m => `    "${sanitizeMermaidLabel(m.title)} (${m.price})" : ${parsePriceNum(m.price)}`)
            .join('\n');

        const merchTableRows = merch.map(m =>
            `| **${m.title}** | ${m.badge} | ${m.desc} | **${m.price}** |`
        ).join('\n');

        const locQuadrantLines = locs.map(l =>
            `    "${sanitizeMermaidLabel(l.quadrantLabel || l.title)}": [${Number(l.quadrantX ?? 0.5).toFixed(2)}, ${Number(l.quadrantY ?? 0.7).toFixed(2)}]`
        ).join('\n');

        const locTableRows = locs.map(l =>
            `| **${l.title}** | ${l.tipologia || l.subtitle} | ${l.area || l.cardArea} | **${l.rentRange || l.rentPrice}** | **${l.renovationCost}** | ${l.targetAudience || l.advantage} | [Maps](${l.mapsUrl}) |`
        ).join('\n');

        const capexPieLines = capexRows.map(r =>
            `    "${sanitizeMermaidLabel(r.category)} (${formatEuroInt(r.value)})" : ${Number(r.value) || 0}`
        ).join('\n');

        const capexSummaryTable = capexRows.map(r => {
            const val = Number(r.value) || 0;
            const pct = totalCapex > 0 ? ((val / totalCapex) * 100).toFixed(1) : '0.0';
            return `| **${r.category}** | ${r.specs} | **${formatEuroInt(val)}** | ${pct}% |`;
        }).join('\n');

        const rigDiagramNodes = rigs.map((rig, i) => `        Z${i + 1}["${sanitizeMermaidLabel(rig.badge)}: ${sanitizeMermaidLabel(rig.title)}"]`).join('\n');
        const rigTableRows = rigs.map(rig => {
            const specText = (rig.specs || []).map(s => `${s.k} ${s.v}`).join('; ');
            const accessText = `${rig.footerPrefix || ''}**${rig.footerStrong || ''}**${rig.footerSuffix || ''}`;
            return `| **${rig.badge}** | **${rig.title}** | ${specText} | ${accessText} |`;
        }).join('\n');

        const eventDiagramNodes = events.map((ev, i) =>
            `        E${i + 1}["${sanitizeMermaidLabel(ev.title)}<br/>(${sanitizeMermaidLabel(ev.periodicity)})"]`
        ).join('\n');

        const eventTableRows = events.map(ev =>
            `| **${ev.title}** | **${ev.partnerName || ev.partnerTag}** | ${ev.periodicity} | ${ev.desc} |`
        ).join('\n');

        const opexTableRows = (budget.opexLines || []).map(o =>
            `| **${o.label.replace(/:$/, '')}** | ${o.value} |`
        ).join('\n');

        const spacesTableRows = spaces.map(sp =>
            `| \`${sp.img}\` | ${sp.tag} | **${sp.title}** — ${sp.desc.slice(0, 120)}${sp.desc.length > 120 ? '...' : ''} |`
        ).join('\n');

        const specsTableRows = specs.map(sp =>
            `| \`${sp.img}\` | Especialidade | **${sp.title}** (${sp.price}) |`
        ).join('\n');

        return `# PLAN B // DOSSIER INTEGRAL DO PROJETO & PLANO DE NEGÓCIO EXECUTIVO
> **Master Document do Cybercafé & Hacker Lounge:** Conceito & Manifesto, Arquitetura de Espaços, Especificações Técnicas de Workstations, Identidade Visual & Branding, Carta & Menus Gastronómicos, Linha de Merchandising, Estudo Imobiliário & Localizações, Orçamento Detalhado (CapEx & OpEx), Modelo Financeiro, Academia & Bastidores, Telecomunicações e Desafio Criptográfico (CTF).
> *Documento atualizado automaticamente pelo Editor Privado em ${new Date().toISOString().split('T')[0]}.*

---

## Índice Temático
1. [Tema 1: Conceito, Filosofia & Pilares Fundamentais](#tema-1-conceito-filosofia--pilares-fundamentais)
2. [Tema 2: Arquitetura & Distribuição de Espaços (Piso Principal & Bastidores)](#tema-2-arquitetura--distribuição-de-espaços-piso-principal--bastidores)
3. [Tema 3: Estações de Trabalho, Hacker Rigs & Infraestrutura Maker](#tema-3-estações-de-trabalho-hacker-rigs--infraestrutura-maker)
4. [Tema 4: Identidade de Marca, Branding & Arte ASCII](#tema-4-identidade-de-marca-branding--arte-ascii)
5. [Tema 5: Gastronomia de Autor & Carta de Cafetaria de Especialidade](#tema-5-gastronomia-de-autor--carta-de-cafetaria-de-especialidade)
6. [Tema 6: Linha Oficial de Merchandising ("Hardware & Apparel")](#tema-6-linha-oficial-de-merchandising-hardware--apparel)
7. [Tema 7: Estudo Imobiliário & Levantamento de Localizações Reais](#tema-7-estudo-imobiliário--levantamento-de-localizações-reais)
8. [Tema 8: Orçamento Integral de Investimento (CapEx)](#tema-8-orçamento-integral-de-investimento-capex)
9. [Tema 9: Custos Operacionais (OpEx) & Modelo Financeiro de Break-Even](#tema-9-custos-operacionais-opex--modelo-financeiro-de-break-even)
10. [Tema 10: Academia Hacker, Eventos em Parceria & Especificações do Bunker](#tema-10-academia-hacker-eventos-em-parceria--especificações-do-bunker)
11. [Tema 11: Infraestrutura de Telecomunicações, Cibersegurança & Regras de Convivência](#tema-11-infraestrutura-de-telecomunicações-cibersegurança--regras-de-convivência)
12. [Tema 12: Terminal CLI Interativo, Comandos & Telemetria em Tempo Real](#tema-12-terminal-cli-interativo-comandos--telemetria-em-tempo-real)
13. [Tema 13: Desafio Criptográfico (CTF Captive Portal & Credencial Hacker)](#tema-13-desafio-criptográfico-ctf-captive-portal--credencial-hacker)
14. [Tema 14: Catálogo Visual & Galeria Fotográfica do Espaço](#tema-14-catálogo-visual--galeria-fotográfica-do-espaço)

---

## Tema 1: Conceito, Filosofia & Pilares Fundamentais

O **Plan B** é um cybercafé de terceira geração concebido para fundir a atmosfera acolhedora e analógica dos cibercafés dos anos 90/2000 com o rigor contemporâneo do café de especialidade, o foco produtivo da cultura hacker/open-source e a pastelaria tradicional portuguesa.

> **Manifesto:** ${data.hero?.motdIntro || ''}

\`\`\`mermaid
mindmap
  root((PLAN B))
    Atmosfera Lo-Fi
      Iluminação quente 2200K
      Batidas Lo-Fi contínuas
      Texturas vinil e teclas mecânicas
      Ecrãs CRT e arte ASCII
    Cultura Hacker
      Fibra simétrica 10Gbps redundante
      VLAN isolada e segura
      Bancada Maker e soldadura
      Meetups e privacidade digital
    Pastelaria Tradicional
      Pão de Ló sem recheio
      Mil-folhas de café especial
      Massa folhada com manteiga DOP
      Fornadas diárias 08h e 14h
    Cafetaria de Especialidade
      Extração La Marzocco
      Origem Única Arábica
      Cold Brew lenta 18 horas
      Preços amigos do estudante
\`\`\`

### Pilares Estruturais

| Pilar | Descrição Operacional | Implementação no Espaço |
| :--- | :--- | :--- |
| **Atmosfera Lo-Fi & Terminal** | Redução do ruído visual e sonoro para estado de fluxo mental (*deep work*). | Lâmpadas de filamento âmbar 2200K, paleta obsidiana/café torrado, acústica controlada (45–50 dB) com música lo-fi vinilada. |
| **Cultura Hacker & Geek** | Espaço aberto para entusiastas de hardware, programadores e especialistas de segurança. | 12 estações com monitores 4K, teclados mecânicos Keychron Q, portas USB-C PD 100W e bancada com Pinecil/Raspberry Pi. |
| **Pastelaria Pura de Autor** | Preservação da pureza gastronómica portuguesa aliada à doçaria de conforto. | Pão de Ló estritamente tradicional (sem recheio, gema cozida por inteiro) e Mil-Folhas de café de infusão a frio. |
| **Acessibilidade Académica** | Preços justos calibrados para polos universitários (UBI Covilhã, Porto, Lisboa). | Expresso da casa acessível, menus combinados competitivos e espaço aberto à comunidade. |

---

## Tema 2: Arquitetura & Distribuição de Espaços (Piso Principal & Bastidores)

O espaço físico divide-se em duas grandes zonas complementares: o **Piso Principal Aberto** (cafetaria, lounge de leitura e estações públicas) e a **Zona Técnica / Bastidores** (bunker maker, sala de segurança e homelab).

\`\`\`mermaid
flowchart TD
    Entrada["Entrada Principal<br/>ASCII Banner & Terminal de Boas-Vindas"] --> Balcao["Balcão Espresso & Pastelaria<br/>La Marzocco Linea PB + Vitrine Aquecida"]
    Balcao --> Lounge["Lo-Fi Lounge & Leitura<br/>Sofás couro conhaque, mangá, policiais, vinil"]
    Balcao --> HackerLab["Hacker Lab & Workstations<br/>12 Postos 4K Dell, cadeiras ergonómicas, Keychron"]
    HackerLab --> Cabines["2x Cabines Acústicas Privadas<br/>Chamadas de vídeo e foco isolado"]
    HackerLab --> Maker["Bancada Maker & Hardware<br/>Soldadura Pinecil, ESP32, osciloscópios"]
    
    subgraph Bastidores["Zona dos Bastidores (Subsolo / Bunker Restrito)"]
        WarRoom["Red Team War Room<br/>Dashboards de segurança e monitorização"]
        HardwareBench["Engenharia Reversa SMD<br/>Microscópio, HackRF One, ferramentas"]
        ServerVault["Server Vault & Homelab<br/>Mini-rack 12U, cluster de mini-PCs, Tor/Matrix node"]
        PrintLab["Estação 3D CoreXY<br/>Prototipagem rápida de caixas e peças"]
    end
    
    Maker -.->|"Acesso restrito / CTF Flag"| Bastidores
\`\`\`

### Zoneamento e Áreas Úteis (150 m²)

| Zona | Área Útil | Lotação | Equipamento & Acabamentos |
| :--- | :---: | :---: | :--- |
| **Balcão & Pastelaria** | 40 m² | 4 staff | Balcão em nogueira e latão, forno convector vapor Unox, máquina La Marzocco Linea PB. |
| **Lo-Fi Lounge** | 45 m² | 16 lugares | Sofás Chesterfield couro conhaque, biblioteca de mangá e policiais, gira-discos Pro-Ject, fones Sennheiser. |
| **Hacker Workstations** | 45 m² | 12 lugares | Bancadas longas de nogueira maciça, 8x monitores 4K Dell 32", 12x cadeiras ergonómicas. |
| **Cabines Acústicas** | 6 m² | 2 pessoas | Vidro duplo laminado acústico, ventilação ativa silenciosa, iluminação de vídeo. |
| **Bancada Maker** | 4 m² | 2 postos | Exaustor de fumos HEPA, estações digitais Pinecil, kits Raspberry Pi 5 e ESP32. |
| **Armazém & Sanitários** | 10 m² | Circulação | 2 WC (1 adaptado a mobilidade reduzida), calhas técnicas e armazenamento de insumos. |

---

## Tema 3: Estações de Trabalho, Hacker Rigs & Infraestrutura Maker

\`\`\`mermaid
flowchart LR
    subgraph Zonas["Zonas do Piso Principal (${rigs.length} Zonas)"]
${rigDiagramNodes}
    end
\`\`\`

### Especificações das ${rigs.length} Zonas de Trabalho no Piso Principal

| Zona | Designação | Especificação Técnica | Política de Acesso e Preço |
| :--- | :--- | :--- | :--- |
${rigTableRows}

---

## Tema 4: Identidade de Marca, Branding & Arte ASCII

### Paleta Cromática Oficial

\`\`\`mermaid
flowchart LR
    C1["Obsidian Kernel<br/>#080605"] --- C2["Dark Roast<br/>#120c09"]
    C2 --- C3["Roasted Walnut<br/>#382417"]
    C3 --- C4["Terminal Amber<br/>#e08b3e"]
    C4 --- C5["Warm Crema<br/>#faeedd"]
    C5 --- C6["Matrix Green<br/>#5cdb95"]
\`\`\`

| Token de Cor | Hex Code | Referência Pantone | Função no Sistema Visual |
| :--- | :--- | :--- | :--- |
| **Obsidian Kernel** | \`#080605\` | Pantone Black 6 C | Fundo primordial, profundidade de ecrã OLED e imersão total. |
| **Dark Roast Espresso** | \`#120c09\` | Pantone 440 C | Superfícies secundárias, cartões, fundos de secções e estofos. |
| **Roasted Walnut** | \`#382417\` | Pantone 469 C | Madeira de nogueira maciça, molduras, divisórias e bordas. |
| **Terminal Amber** | \`#e08b3e\` | Pantone 151 C | Destaques de ação, títulos principais, botões e fósforo CRT. |
| **Warm Crema** | \`#faeedd\` | Pantone 7527 C | Tipografia principal, espuma de café, conforto de leitura prolongada. |
| **Muted Coffee Ash** | \`#967d6a\` | Pantone 7531 C | Textos secundários, comentários de código e metadados. |
| **Matrix Green Accent**| \`#5cdb95\` | Pantone 7488 C | Acentos funcionais de status "OK", portas abertas e sucesso de rede. |

### Tipografia Oficial
* **Código, UI & Terminal:** \`JetBrains Mono\` / \`Fira Code\` (Monospace profissional com ligaduras).
* **Display / Títulos CRT:** \`VT323\` (Nostalgia 8-bit / fósforo âmbar anos 80).
* **Editorial & Kraft Físico:** \`Space Mono\` ou \`Courier Prime\`.

---

## Tema 5: Gastronomia de Autor & Carta de Cafetaria de Especialidade

\`\`\`mermaid
graph LR
    subgraph Cafetaria["1. Cafés & Extrações (${menuByCat.coffee.length})"]
${menuByCat.coffee.map((m, i) => `        C${i + 1}["${sanitizeMermaidLabel(m.title)} · ${m.price}"]`).join('\n')}
    end
    subgraph Croissants["2. Croissants Folhados (${menuByCat.croissant.length})"]
${menuByCat.croissant.map((m, i) => `        CR${i + 1}["${sanitizeMermaidLabel(m.title)} · ${m.price}"]`).join('\n')}
    end
    subgraph Pastelaria["3. Pastelaria & Doces (${menuByCat.pastry.length})"]
${menuByCat.pastry.map((m, i) => `        P${i + 1}["${sanitizeMermaidLabel(m.title)} · ${m.price}"]`).join('\n')}
    end
    subgraph Salgados["4. Tostas & Salgados (${menuByCat.bites.length})"]
${menuByCat.bites.map((m, i) => `        S${i + 1}["${sanitizeMermaidLabel(m.title)} · ${m.price}"]`).join('\n')}
    end
    subgraph Chas["5. Chás & Matcha (${menuByCat.tea.length})"]
${menuByCat.tea.map((m, i) => `        T${i + 1}["${sanitizeMermaidLabel(m.title)} · ${m.price}"]`).join('\n')}
    end
\`\`\`

### Menu Completo dos ${menu.length} Itens Estruturado por Categorias

#### ☕ Cafés & Extrações (Quentes e a Frio)
| ID | Item | Preço | Especificação de Preparação | Imagem no Catálogo |
| :---: | :--- | :---: | :--- | :--- |
${renderMenuRows(menuByCat.coffee)}

#### 🥐 Croissants Folhados Artesanais (Doces & Salgados)
| ID | Item | Preço | Especificação de Preparação | Imagem no Catálogo |
| :---: | :--- | :---: | :--- | :--- |
${renderMenuRows(menuByCat.croissant)}

#### 🍰 Pastelaria Tradicional & De Autor
| ID | Item | Preço | Especificação de Preparação | Imagem no Catálogo |
| :---: | :--- | :---: | :--- | :--- |
${renderMenuRows(menuByCat.pastry)}

#### 🥪 Tostas & Salgados (Pão de Fermentação Lenta)
| ID | Item | Preço | Especificação de Preparação | Imagem no Catálogo |
| :---: | :--- | :---: | :--- | :--- |
${renderMenuRows(menuByCat.bites)}

#### 🍵 Chás & Matcha Cerimonial
| ID | Item | Preço | Especificação de Preparação | Imagem no Catálogo |
| :---: | :--- | :---: | :--- | :--- |
${renderMenuRows(menuByCat.tea)}

---

## Tema 6: Linha Oficial de Merchandising ("Hardware & Apparel")

\`\`\`mermaid
pie title Distribuição de Preços do Merchandising (${merch.length} Artigos)
${merchPieLines}
\`\`\`

### Catálogo de Artigos Oficiais (${merch.length} Artigos)

| Artigo | Categoria / Tag | Descrição | PVP |
| :--- | :---: | :--- | :---: |
${merchTableRows}

---

## Tema 7: Estudo Imobiliário & Levantamento de Localizações Reais

\`\`\`mermaid
quadrantChart
    title Matriz de Atratividade Imobiliária (${locs.length} Espaços)
    x-axis "Custo por Mês (Mais Barato --> Mais Caro)"
    y-axis "Densidade de Público Tech & Estudantes (Baixa --> Alta)"
    quadrant-1 "Premium Alto Custo"
    quadrant-2 "Melhor Oportunidade / Sede"
    quadrant-3 "Baixa Densidade"
    quadrant-4 "Alto Risco / Sem Escala"
${locQuadrantLines}
\`\`\`

### Análise Comparativa de Imóveis

| Zona / Cidade | Tipologia | Área | Renda Estimada | Custo de Obras (Fit-Out) | Perfil de Público Alvo | Link Maps |
| :--- | :--- | :---: | :---: | :---: | :--- | :---: |
${locTableRows}

> **Nota de Orçamentação das Obras (Fit-Out):** Os valores incluem projetos/licenciamento, reforço elétrico trifásico (34.5 kVA), tratamento acústico em painéis de nogueira, iluminação regulável, AVAC/renovação de ar e adaptação de 2 instalações sanitárias.

---

## Tema 8: Orçamento Integral de Investimento (CapEx)

\`\`\`mermaid
pie title Composição do CapEx Total (${formatEuroInt(totalCapex)})
${capexPieLines}
\`\`\`

### Discriminação Consolidada do Investimento (Espaço 150 m²)

| Categoria | Especificações &amp; Marcas Selecionadas | Custo (€) | % Total |
| :--- | :--- | :---: | :---: |
${capexSummaryTable}
| **TOTAL GERAL DE MONTAGEM E ARRANQUE** | **Inclui contingência e reserva inicial** | **${formatEuroInt(totalCapex)}** | **100%** |

---

## Tema 9: Custos Operacionais (OpEx) & Modelo Financeiro de Break-Even

\`\`\`mermaid
flowchart TD
    Receitas["Faturação Estimada (${budget.kpis?.revenueMonth || '€ 16.200'} / mês)<br/>Cafetaria + Pastelaria + Merch + Postos"] --> OpEx["OpEx Mensal Base (${budget.kpis?.opexMonth || '€ 7.450'} / mês)"]
    OpEx --> Renda["Renda Comercial & Infraestrutura"]
    OpEx --> Equipa["Equipa Baristas & Pasteleiro"]
    OpEx --> Insumos["Matérias-Primas & Reposição"]
    Receitas --> Payback["Payback Period Estimado: ${budget.kpis?.payback || '12 - 16 M'}"]
\`\`\`

### Indicadores Chave & Detalhe do OpEx Mensal

* **Investimento Total (CapEx):** ${budget.kpis?.capexTotal || formatEuroInt(totalCapex)} *(${budget.kpis?.capexSub || ''})*
* **Custo Operacional / Mês (OpEx):** ${budget.kpis?.opexMonth || ''} *(${budget.kpis?.opexSub || ''})*
* **Faturação Estimada / Mês:** ${budget.kpis?.revenueMonth || ''} *(${budget.kpis?.revenueSub || ''})*
* **Payback Period:** ${budget.kpis?.payback || ''} *(${budget.kpis?.paybackSub || ''})*

| Rubrica Operacional Mensal | Valor / Detalhe |
| :--- | :--- |
${opexTableRows}

---

## Tema 10: Academia Hacker, Eventos em Parceria & Especificações do Bunker

\`\`\`mermaid
flowchart TD
    subgraph Eventos["Eventos da Comunidade & Parcerias (${events.length})"]
${eventDiagramNodes}
    end
    subgraph Formacoes["Academia dos Bastidores (100% Prática)"]
        M1["[MOD_01] Engenharia Reversa com Ghidra (8h)"]
        M2["[MOD_02] Hardware Hacking & Soldadura SMD (6h)"]
        M3["[MOD_03] Red Team Operations & Active Directory (12h)"]
        M4["[MOD_04] Rádio Definido por Software SDR (6h)"]
        M5["[MOD_05] Sobrevivência Tecnológica & Foco (4h)"]
    end
\`\`\`

### Eventos & Parcerias Estratégicas da Comunidade

| Evento | Parceiro Oficial | Periodicidade | Formato & Dinâmica |
| :--- | :--- | :---: | :--- |
${eventTableRows}

### Módulos Oficiais da Academia Prática dos Fundadores

| Código | Módulo / Formação | Carga Horária | Conteúdo Programático & Requisitos | Lotação Máxima |
| :---: | :--- | :---: | :--- | :---: |
| **MOD_01** | **Engenharia Reversa com Ghidra: Desmontar Binários do Zero** | 8h (Fim de semana) | Análise de ficheiros ELF/PE em C/C++, assembly x86_64 e ARM, buffer overflows. | 8 participantes |
| **MOD_02** | **Hardware Hacking Prático: Soldadura SMD, UART e Firmware Dump** | 6h | Pinos UART, shell root, flash SPI com CH341A e análise SquashFS (kit incluído). | 6 participantes |
| **MOD_03** | **Red Team Operations: Evasão de EDR e Active Directory** | 12h (2 Dias) | OSINT avançado, bypass de MFA, Active Directory (Kerberoasting, BloodHound). | 4 participantes / equipa |
| **MOD_04** | **Rádio Definido por Software (SDR) & Análise de Sinais RF** | 6h | RTL-SDR e HackRF One na banda ISM (433/868 MHz) e análise de sinais sem fios. | 8 participantes |
| **MOD_05** | **Sobrevivência Tecnológica & Foco** | 4h (Sessão Mensal) | Deep work, filtragem de ruído cognitivo e prevenção de burnout (inclui livro oficial). | Aberto a estudantes TI |

### Especificações de Engenharia do Bunker (Subsolo Técnico)

| Subsistema | Equipamento / Especificação | Função Operacional no Espaço |
| :--- | :--- | :--- |
| **Controlo de Acesso** | Leitor RFID 13.56 MHz (Mifare DESFire EV3) + Teclado mecânico TOTP rotativo a cada 30s. | Garante entrada restrita a fundadores e alunos credenciados. |
| **Gaiola de Faraday** | Caixa blindada RF com atenuação de blindagem superior a 70 dB de 100 kHz a 6 GHz. | Permite testes e emissão controlada de rádio sem vazar para a via pública. |
| **Bancada de Soldadura** | Estações JBC de alta precisão, microscópio estéreo contínuo e exaustor HEPA H13. | Soldadura e retrabalho seguro de micro-BGA, QFN e pistas microscópicas. |
| **Prototipagem 3D** | Impressora 3D CoreXY fechada com câmara aquecida e bicos de aço endurecido. | Fabrico rápido de carcaças, gabaritos de teste e ferramentas personalizadas. |
| **Energia Ininterrupta** | UPS APC Smart-UPS Online trifásica de 6000 VA ligada a banco de baterias LiFePO4. | Mantém servidores, impressoras 3D e estações operacionais em falhas de rede. |
| **Espresso do Bunker** | Máquina manual de alavanca Flair 58 com manómetro e moinho cónico de 71mm. | Extração personalizada com pré-infusão de 15s para as madrugadas de CTF. |

---

## Tema 11: Infraestrutura de Telecomunicações, Cibersegurança & Regras de Convivência

\`\`\`mermaid
flowchart TD
    WAN["Fibra Ótica Dedicada Simétrica 10 Gbps"] --> FW["Firewall pfSense / UniFi Dream Machine Pro SE"]
    FW --> VLAN1["VLAN 10: Visitantes / Guest<br/>WPA3 Enterprise + Client Isolation + DoH"]
    FW --> VLAN2["VLAN 20: Hacker Lab Workstations<br/>Portas Gigabit blindadas Cat6A"]
    FW --> VLAN99["VLAN 99: Bunker & Homelab<br/>Isolamento total, nós Tor e servidor Matrix"]
\`\`\`

### Rede, Contactos & Horários de Funcionamento

| Parâmetro | Informação / Configuração |
| :--- | :--- |
${(contacts.network || []).map(n => `| **${n.label.replace(/:$/, '')}** | \`${n.value}\` |`).join('\n')}
${(contacts.channels || []).map(c => `| **${c.label.replace(/:$/, '')}** | \`${c.value}\` |`).join('\n')}
${(contacts.hours || []).map(h => `| **Horário (${h.label.replace(/:$/, '')})** | ${h.value} |`).join('\n')}

* **Política de Respeito e Foco:** ${contacts.policy}

---

## Tema 12: Terminal CLI Interativo, Comandos & Telemetria em Tempo Real

\`\`\`mermaid
flowchart LR
    User["Comando Digitado / Botão de Atalho"] --> Parser["Parser de Comandos bash (script.js)"]
    Parser --> C1["help / ? --> Lista de comandos"]
    Parser --> C2["specials / menu --> Carta de pastelaria e cafés"]
    Parser --> C3["locations / covilha --> Matriz de localizações e rendas"]
    Parser --> C4["budget --> Resumo do orçamento CapEx"]
    Parser --> C5["events / eventos --> Parcerias Lab de Jogos & SinsLab"]
    Parser --> C6["wifi / ctf / flag --> Desafio criptográfico"]
\`\`\`

| Comando | Descrição da Resposta no Ecrã |
| :--- | :--- |
| \`help\` / \`?\` | Lista completa de comandos disponíveis. |
| \`covilha\` / \`locations\` | Imóveis, rendas e custos estimados de obras (${locs.length} localizações). |
| \`specials\` / \`menu\` | Especialidades da casa e carta de ${menu.length} itens atualizados. |
| \`events\` / \`eventos\` | Eventos em parceria (${events.map(e => e.partnerName || e.title).join(', ')}). |
| \`budget\` | Sumário financeiro CapEx (${formatEuroInt(totalCapex)}) e OpEx. |
| \`merch\` | Catálogo oficial de merchandising (${merch.length} artigos). |
| \`wifi\` / \`flag <FLAG>\` | Pistas do Captive Portal e validação instantânea da credencial. |

---

## Tema 13: Desafio Criptográfico (CTF Captive Portal & Credencial Hacker)

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor Dev as Utilizador / Hacker
    participant Web as Portal Web / Console
    participant Crypto as Web Crypto API (SHA-256)
    participant Modal as Credencial Aluno #PB-1337

    Dev->>Web: Inspeciona robots.txt, cookies ou executa 'wifi' no terminal
    Web-->>Dev: Retorna Token Cifrado: YzQwX3EzX3kwX2Zyel9lcnB1cnZiXzEzMzc=
    Note over Dev: Base64 + ROT13 -> FLAG{p40_d3_l0_sem_recheio_1337}
    Dev->>Web: Submete a flag
    Web->>Crypto: Valida hash SHA-256 (836c0b5cbf8b...400)
    Crypto-->>Web: Hash válido
    Web->>Modal: Desbloqueia Credencial com Voucher FLAG-BASTIDORES-1337 (-50%)
\`\`\`

---

## Tema 14: Catálogo Visual & Galeria Fotográfica do Espaço

| Ficheiro de Ativo | Âmbito | Descrição |
| :--- | :--- | :--- |
${spacesTableRows}
${specsTableRows}
| \`assets/bastidores_war_room.jpg\` | Bastidores | Red Team War Room subterrânea com dashboards de CTF. |
| \`assets/bastidores_hardware_lab.jpg\` | Bastidores | Bancada maker de engenharia reversa com osciloscópio Rigol e HackRF. |
| \`assets/bastidores_server_vault.jpg\` | Bastidores | Mini-rack 12U, switch 24p e cluster de nós Tor/Matrix. |
| \`assets/bastidores_impressora_3d.jpg\` | Bastidores | Estação de prototipagem rápida CoreXY fechada. |
| \`Loading.mp4\` | Vídeo | Vídeo cinematográfico de transição para os bastidores. |
`;
    }

    function downloadFile(filename, content, mimeType) {
        const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    /* ======================================================================
       GITHUB REST API — COMMIT ATÓMICO (site-data.js + PLANO_CYBERCAFE.md)
       ====================================================================== */
    async function publishToGitHub(token, commitMsg) {
        const owner = (workingData.meta && workingData.meta.githubOwner) || 'RKRomao';
        const repo = (workingData.meta && workingData.meta.githubRepo) || 'PlanB';
        const branch = (workingData.meta && workingData.meta.githubBranch) || 'main';
        const headers = {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'Content-Type': 'application/json'
        };

        const ghReq = async (path, method = 'GET', body = null) => {
            const res = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(json.message || `GitHub API HTTP ${res.status}`);
            }
            return json;
        };

        const siteDataContent = generateSiteDataFile(workingData);
        const markdownContent = generatePlanMarkdown(workingData);
        if (financeData) recalcFinanceScenarios();
        const financeContent = financeData ? (JSON.stringify(financeData, null, 2) + '\n') : null;

        const refData = await ghReq(`/git/ref/heads/${branch}`);
        const latestCommitSha = refData.object.sha;

        const commitData = await ghReq(`/git/commits/${latestCommitSha}`);
        const baseTreeSha = commitData.tree.sha;

        const blobs = await Promise.all([
            ghReq('/git/blobs', 'POST', { content: siteDataContent, encoding: 'utf-8' }),
            ghReq('/git/blobs', 'POST', { content: markdownContent, encoding: 'utf-8' }),
            financeContent ? ghReq('/git/blobs', 'POST', { content: financeContent, encoding: 'utf-8' }) : Promise.resolve(null)
        ]);
        const [blobSite, blobPlan, blobFinance] = blobs;

        const tree = [
            { path: 'site-data.js', mode: '100644', type: 'blob', sha: blobSite.sha },
            { path: 'PLANO_CYBERCAFE.md', mode: '100644', type: 'blob', sha: blobPlan.sha }
        ];
        if (blobFinance) tree.push({ path: 'finance-data.json', mode: '100644', type: 'blob', sha: blobFinance.sha });

        const newTree = await ghReq('/git/trees', 'POST', {
            base_tree: baseTreeSha,
            tree
        });

        const createdCommit = await ghReq('/git/commits', 'POST', {
            message: commitMsg || 'cms: update site content cards and auto-generated documentation',
            tree: newTree.sha,
            parents: [latestCommitSha]
        });

        await ghReq(`/git/refs/heads/${branch}`, 'PATCH', {
            sha: createdCommit.sha
        });

        // best-effort: dispara o workflow de sync (não falha a publicação se isto falhar)
        try {
            await fetch(`https://api.github.com/repos/${owner}/${repo}/dispatches`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ event_type: 'planb-editor-publish', client_payload: { branch, sha: createdCommit.sha, source: 'editor' } })
            });
        } catch (e) { console.warn('dispatch falhou (não crítico):', e); }

        return { sha: createdCommit.sha, files: tree.map(t => t.path) };
    }

    /* ======================================================================
       RENDERIZADORES DE SEPARADORES DO EDITOR
       ====================================================================== */
    function renderPanel() {
        const panel = document.getElementById('editor-main-panel');
        if (!panel) return;

        document.querySelectorAll('.nav-tab-item').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-tab') === activeTab);
        });

        switch (activeTab) {
            case 'hero': renderHeroTab(panel); break;
            case 'spaces': renderSpacesTab(panel); break;
            case 'specialties': renderSpecialtiesTab(panel); break;
            case 'menu': renderMenuTab(panel); break;
            case 'rigs': renderRigsTab(panel); break;
            case 'events': renderEventsTab(panel); break;
            case 'merch': renderMerchTab(panel); break;
            case 'locations': renderLocationsTab(panel); break;
            case 'budget': renderBudgetTab(panel); break;
            case 'contacts': renderContactsTab(panel); break;
            case 'docs': renderDocsTab(panel); break;
            case 'publish': renderPublishTab(panel); break;
        }
    }

    function renderHeroTab(panel) {
        const h = workingData.hero;
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>🏠 Hero, Subtítulo &amp; Manifesto</h2>
                    <p>Altera os textos principais do topo da página, perfil do café e mensagem de boas-vindas.</p>
                </div>
            </div>
            <div class="ed-card-block">
                <div class="ed-field">
                    <label>Tagline Principal (Banner ASCII):</label>
                    <input type="text" class="ed-input" data-bind="hero.tagline" value="${esc(h.tagline)}">
                </div>
                <div class="ed-field">
                    <label>Carimbo de Localização &amp; Horário:</label>
                    <input type="text" class="ed-input" data-bind="hero.locationStamp" value="${esc(h.locationStamp)}">
                </div>
                <div class="ed-grid-3">
                    <div class="ed-field">
                        <label>Origem do Café:</label>
                        <input type="text" class="ed-input" data-bind="hero.coffeeOrigin" value="${esc(h.coffeeOrigin)}">
                    </div>
                    <div class="ed-field">
                        <label>Torra:</label>
                        <input type="text" class="ed-input" data-bind="hero.coffeeRoast" value="${esc(h.coffeeRoast)}">
                    </div>
                    <div class="ed-field">
                        <label>Perfil Aromático:</label>
                        <input type="text" class="ed-input" data-bind="hero.coffeeProfile" value="${esc(h.coffeeProfile)}">
                    </div>
                </div>
            </div>
            <div class="ed-card-block">
                <div class="ed-field">
                    <label>Título do Manifesto (/etc/motd):</label>
                    <input type="text" class="ed-input" data-bind="hero.motdTitle" value="${esc(h.motdTitle)}">
                </div>
                <div class="ed-field">
                    <label>Texto Introdutório:</label>
                    <textarea class="ed-textarea" data-bind="hero.motdIntro">${esc(h.motdIntro)}</textarea>
                </div>
                <div class="ed-sublist-box">
                    <label style="font-size:0.74rem; color:var(--amber-bright); display:block; margin-bottom:0.5rem;">Pontos de Destaque do Manifesto:</label>
                    <div id="hero-bullets-list">
                        ${(h.motdBullets || []).map((b, idx) => `
                            <div class="ed-subrow">
                                <input type="text" class="ed-input" placeholder="Título curto" data-bullet-idx="${idx}" data-bullet-field="label" value="${esc(b.label)}">
                                <input type="text" class="ed-input" placeholder="Descrição" data-bullet-idx="${idx}" data-bullet-field="text" value="${esc(b.text)}">
                                <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-bullet="${idx}">✕</button>
                            </div>
                        `).join('')}
                    </div>
                    <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" id="btn-add-bullet">+ Adicionar Ponto</button>
                </div>
            </div>
        `;

        panel.querySelectorAll('[data-bind]').forEach(el => {
            el.addEventListener('input', () => {
                const key = el.getAttribute('data-bind').split('.')[1];
                workingData.hero[key] = el.value;
                markDirty(true);
            });
        });

        panel.querySelectorAll('[data-bullet-idx]').forEach(el => {
            el.addEventListener('input', () => {
                const idx = Number(el.getAttribute('data-bullet-idx'));
                const field = el.getAttribute('data-bullet-field');
                workingData.hero.motdBullets[idx][field] = el.value;
                markDirty(true);
            });
        });

        panel.querySelectorAll('[data-del-bullet]').forEach(btn => {
            btn.addEventListener('click', () => {
                workingData.hero.motdBullets.splice(Number(btn.getAttribute('data-del-bullet')), 1);
                markDirty(true);
                renderPanel();
            });
        });

        document.getElementById('btn-add-bullet')?.addEventListener('click', () => {
            workingData.hero.motdBullets.push({ label: 'Novo destaque:', text: 'Descrição do destaque.' });
            markDirty(true);
            renderPanel();
        });
    }

    function bindArrayReorderAndDelete(panel, arr, onChange) {
        panel.querySelectorAll('[data-move-up]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.getAttribute('data-move-up'));
                if (idx > 0) {
                    const tmp = arr[idx - 1];
                    arr[idx - 1] = arr[idx];
                    arr[idx] = tmp;
                    markDirty(true);
                    onChange();
                }
            });
        });
        panel.querySelectorAll('[data-move-down]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.getAttribute('data-move-down'));
                if (idx < arr.length - 1) {
                    const tmp = arr[idx + 1];
                    arr[idx + 1] = arr[idx];
                    arr[idx] = tmp;
                    markDirty(true);
                    onChange();
                }
            });
        });
        panel.querySelectorAll('[data-delete-idx]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.getAttribute('data-delete-idx'));
                if (confirm('Remover este cartão permanentemente?')) {
                    arr.splice(idx, 1);
                    markDirty(true);
                    updateCounts();
                    onChange();
                }
            });
        });
    }

    function renderSpacesTab(panel) {
        const list = workingData.spaces || [];
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>🏛️ Cartões de Arquitetura &amp; Espaços (#spaces-grid)</h2>
                    <p>Adiciona, edita ou reordena os cartões da secção "Arquitetura &amp; Identidade Visual".</p>
                </div>
                <button type="button" id="btn-add-space" class="ed-btn">+ Novo Espaço</button>
            </div>
            ${list.map((sp, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <img src="${esc(sp.img)}" class="ed-mini-thumb" alt="">
                            <div>
                                <strong>${esc(sp.title)}</strong><br>
                                <span>${esc(sp.tag)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Etiqueta Flutuante:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="tag" value="${esc(sp.tag)}">
                        </div>
                        <div class="ed-field">
                            <label>Título do Cartão:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(sp.title)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Imagem (caminho assets/... ou URL):</label>
                        <input type="text" class="ed-input" list="planb-assets-list" data-idx="${idx}" data-field="img" value="${esc(sp.img)}">
                    </div>
                    <div class="ed-field">
                        <label>Descrição:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="desc">${esc(sp.desc)}</textarea>
                    </div>
                    <div class="ed-sublist-box">
                        <label style="font-size:0.72rem; color:var(--amber-glow); display:block; margin-bottom:0.4rem;">Especificações em Lista:</label>
                        ${(sp.specs || []).map((s, si) => `
                            <div class="ed-subrow">
                                <input type="text" class="ed-input" data-idx="${idx}" data-spec-idx="${si}" data-spec-key="label" value="${esc(s.label)}">
                                <input type="text" class="ed-input" data-idx="${idx}" data-spec-idx="${si}" data-spec-key="value" value="${esc(s.value)}">
                                <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-spec="${idx}:${si}">✕</button>
                            </div>
                        `).join('')}
                        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-add-spec="${idx}">+ Especificação</button>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                const idx = Number(el.getAttribute('data-idx'));
                list[idx][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-spec-key]').forEach(el => {
            el.addEventListener('input', () => {
                const idx = Number(el.getAttribute('data-idx'));
                const si = Number(el.getAttribute('data-spec-idx'));
                list[idx].specs[si][el.getAttribute('data-spec-key')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-del-spec]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [i, si] = btn.getAttribute('data-del-spec').split(':').map(Number);
                list[i].specs.splice(si, 1);
                markDirty(true);
                renderPanel();
            });
        });
        panel.querySelectorAll('[data-add-spec]').forEach(btn => {
            btn.addEventListener('click', () => {
                const i = Number(btn.getAttribute('data-add-spec'));
                list[i].specs = list[i].specs || [];
                list[i].specs.push({ label: 'Detalhe:', value: 'Informação...' });
                markDirty(true);
                renderPanel();
            });
        });

        document.getElementById('btn-add-space')?.addEventListener('click', () => {
            list.push({
                id: 'sp_' + Date.now(),
                tag: `[0${list.length + 1}] NOVO ESPAÇO`,
                title: '✨ Novo Ambiente Plan B',
                desc: 'Descrição detalhada deste espaço no cybercafé.',
                img: 'assets/ambiente_cybercafe.jpg',
                alt: 'Novo espaço Plan B',
                specs: [{ label: 'Destaque:', value: 'Ambiente Lo-Fi 2200K' }]
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderSpecialtiesTab(panel) {
        const list = workingData.specialties || [];
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>🍰 Especialidades da Casa (#specialties-grid)</h2>
                    <p>Gere os cartões principais em destaque acima da carta completa.</p>
                </div>
                <button type="button" id="btn-add-spec" class="ed-btn">+ Nova Especialidade</button>
            </div>
            ${list.map((sp, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <img src="${esc(sp.img)}" class="ed-mini-thumb" alt="">
                            <div>
                                <strong>${esc(sp.title)}</strong><br>
                                <span>${esc(sp.specId)} · ${esc(sp.price)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Código ([SPEC_01]):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="specId" value="${esc(sp.specId)}">
                        </div>
                        <div class="ed-field">
                            <label>Selo Superior:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="flag" value="${esc(sp.flag)}">
                        </div>
                        <div class="ed-field">
                            <label>Destaque Dourado:</label>
                            <select class="ed-select" data-idx="${idx}" data-field="highlight">
                                <option value="false"${!sp.highlight ? ' selected' : ''}>Normal</option>
                                <option value="true"${sp.highlight ? ' selected' : ''}>Destacado (Borda Âmbar)</option>
                            </select>
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Título:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(sp.title)}">
                        </div>
                        <div class="ed-field">
                            <label>Preço:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="price" value="${esc(sp.price)}">
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Imagem (assets/...):</label>
                            <input type="text" class="ed-input" list="planb-assets-list" data-idx="${idx}" data-field="img" value="${esc(sp.img)}">
                        </div>
                        <div class="ed-field">
                            <label>Badge na Imagem:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="imgBadge" value="${esc(sp.imgBadge)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Descrição:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="desc">${esc(sp.desc)}</textarea>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Emparelhamento Recomendado:</label>
                            <textarea class="ed-textarea" data-idx="${idx}" data-field="pairing">${esc(sp.pairing)}</textarea>
                        </div>
                        <div class="ed-field">
                            <label>Nota de Lote / Fornada:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="batch" value="${esc(sp.batch)}">
                        </div>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                const idx = Number(el.getAttribute('data-idx'));
                const f = el.getAttribute('data-field');
                list[idx][f] = f === 'highlight' ? (el.value === 'true') : el.value;
                markDirty(true);
            });
        });

        document.getElementById('btn-add-spec')?.addEventListener('click', () => {
            list.push({
                id: 'spec_' + Date.now(),
                specId: `[SPEC_0${list.length + 1}]`,
                flag: 'NOVA ESPECIALIDADE',
                highlight: false,
                img: 'assets/especialidades_doces.jpg',
                imgAlt: 'Nova especialidade',
                imgBadge: '// FORNADA DIÁRIA',
                title: 'Nova Especialidade Plan B',
                desc: 'Descrição da especialidade artesanal.',
                pairing: 'Expresso Origem Única ou Cold Brew.',
                price: '€ 2.00 / porção',
                batch: 'Produção diária'
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderMenuTab(panel) {
        const list = workingData.menu || [];
        const mh = workingData.menuHeader || {};
        const cats = [
            { val: 'coffee', label: '☕ Cafés & Extrações' },
            { val: 'croissant', label: '🥐 Croissants Folhados' },
            { val: 'pastry', label: '🍰 Pastelaria & Doces' },
            { val: 'bites', label: '🥪 Tostas & Salgados' },
            { val: 'tea', label: '🍵 Chás & Matcha' }
        ];

        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>☕ Carta de Bebidas, Pastelaria &amp; Tostas (#menu-items-grid)</h2>
                    <p>Qualquer cartão criado aqui entra automaticamente na aba da sua categoria no site E nas tabelas/diagramas Mermaid de PLANO_CYBERCAFE.md.</p>
                </div>
                <button type="button" id="btn-add-menu" class="ed-btn">+ Novo Item no Menu</button>
            </div>
            <div class="ed-card-block">
                <div class="ed-grid-3">
                    <div class="ed-field">
                        <label>Etiqueta da Secção:</label>
                        <input type="text" class="ed-input" data-mh="label" value="${esc(mh.label || '')}">
                    </div>
                    <div class="ed-field">
                        <label>Título da Secção:</label>
                        <input type="text" class="ed-input" data-mh="title" value="${esc(mh.title || '')}">
                    </div>
                    <div class="ed-field">
                        <label>Subtítulo:</label>
                        <input type="text" class="ed-input" data-mh="subtitle" value="${esc(mh.subtitle || '')}">
                    </div>
                </div>
            </div>
            ${list.map((item, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <img src="${esc(item.img)}" class="ed-mini-thumb" alt="">
                            <div>
                                <strong>${esc(item.title)}</strong> (${esc(item.price)})<br>
                                <span>ID: ${esc(item.id)} · Categoria: ${esc(item.category)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Nome do Item:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(item.title)}">
                        </div>
                        <div class="ed-field">
                            <label>Categoria (Aba no Site):</label>
                            <select class="ed-select" data-idx="${idx}" data-field="category">
                                ${cats.map(c => `<option value="${c.val}"${item.category === c.val ? ' selected' : ''}>${c.label}</option>`).join('')}
                            </select>
                        </div>
                        <div class="ed-field">
                            <label>Preço:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="price" value="${esc(item.price)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Badge:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="badge" value="${esc(item.badge)}">
                        </div>
                        <div class="ed-field">
                            <label>Nota de Preparação:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="tech" value="${esc(item.tech)}">
                        </div>
                        <div class="ed-field">
                            <label>Imagem (assets/...):</label>
                            <input type="text" class="ed-input" list="planb-assets-list" data-idx="${idx}" data-field="img" value="${esc(item.img)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Descrição:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="desc">${esc(item.desc)}</textarea>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-mh]').forEach(el => {
            el.addEventListener('input', () => {
                workingData.menuHeader = workingData.menuHeader || {};
                workingData.menuHeader[el.getAttribute('data-mh')] = el.value;
                markDirty(true);
            });
        });

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                const idx = Number(el.getAttribute('data-idx'));
                list[idx][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });

        document.getElementById('btn-add-menu')?.addEventListener('click', () => {
            list.unshift({
                id: 'm' + (list.length + 1),
                category: 'coffee',
                title: 'Novo Item Plan B',
                price: '€ 1.50',
                desc: 'Descrição apetecível do novo item.',
                badge: 'NOVIDADE',
                tech: 'Preparação artesanal',
                img: 'assets/menu_espresso.jpg'
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderRigsTab(panel) {
        const list = workingData.rigs || [];
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>💻 Estações de Trabalho &amp; Lounge (#rigs-grid)</h2>
                    <p>Edita os cartões das zonas de trabalho, leitura (mangá e policiais) e bancada maker.</p>
                </div>
                <button type="button" id="btn-add-rig" class="ed-btn">+ Nova Zona</button>
            </div>
            ${list.map((rig, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <div>
                                <strong>${esc(rig.title)}</strong><br>
                                <span>${esc(rig.badge)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Badge da Zona:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="badge" value="${esc(rig.badge)}">
                        </div>
                        <div class="ed-field">
                            <label>Título da Zona:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(rig.title)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Prefixo Rodapé:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="footerPrefix" value="${esc(rig.footerPrefix)}">
                        </div>
                        <div class="ed-field">
                            <label>Destaque Rodapé:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="footerStrong" value="${esc(rig.footerStrong)}">
                        </div>
                        <div class="ed-field">
                            <label>Sufixo Rodapé:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="footerSuffix" value="${esc(rig.footerSuffix)}">
                        </div>
                    </div>
                    <div class="ed-sublist-box">
                        <label style="font-size:0.72rem; color:var(--amber-glow); display:block; margin-bottom:0.4rem;">Linhas de Especificação:</label>
                        ${(rig.specs || []).map((s, si) => `
                            <div class="ed-subrow">
                                <input type="text" class="ed-input" data-idx="${idx}" data-spec-idx="${si}" data-spec-key="k" value="${esc(s.k)}">
                                <input type="text" class="ed-input" data-idx="${idx}" data-spec-idx="${si}" data-spec-key="v" value="${esc(s.v)}">
                                <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-spec="${idx}:${si}">✕</button>
                            </div>
                        `).join('')}
                        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-add-spec="${idx}">+ Linha</button>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                list[Number(el.getAttribute('data-idx'))][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-spec-key]').forEach(el => {
            el.addEventListener('input', () => {
                const i = Number(el.getAttribute('data-idx'));
                const si = Number(el.getAttribute('data-spec-idx'));
                list[i].specs[si][el.getAttribute('data-spec-key')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-del-spec]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [i, si] = btn.getAttribute('data-del-spec').split(':').map(Number);
                list[i].specs.splice(si, 1);
                markDirty(true);
                renderPanel();
            });
        });
        panel.querySelectorAll('[data-add-spec]').forEach(btn => {
            btn.addEventListener('click', () => {
                const i = Number(btn.getAttribute('data-add-spec'));
                list[i].specs.push({ k: 'Recurso:', v: 'Especificação' });
                markDirty(true);
                renderPanel();
            });
        });

        document.getElementById('btn-add-rig')?.addEventListener('click', () => {
            list.push({
                id: 'r_' + Date.now(),
                badge: `ZONA 0${list.length + 1}`,
                title: 'Nova Zona de Trabalho',
                specs: [{ k: 'Equipamento:', v: 'Detalhes técnicos' }],
                footerPrefix: 'Preço: ',
                footerStrong: 'Acesso livre',
                footerSuffix: ''
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderEventsTab(panel) {
        const list = workingData.events || [];
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>🎮 Eventos &amp; Parcerias (#events-grid)</h2>
                    <p>Gere os cartões de eventos (Game Jam com Lab de Jogos, Hackathon com SinsLab, Clube de Leitura, etc.).</p>
                </div>
                <button type="button" id="btn-add-event" class="ed-btn">+ Novo Evento</button>
            </div>
            ${list.map((ev, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <div>
                                <strong>${esc(ev.title)}</strong><br>
                                <span>${esc(ev.badge)} · ${esc(ev.partnerTag)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Título do Evento:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(ev.title)}">
                        </div>
                        <div class="ed-field">
                            <label>Parceiro Oficial (Doc):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="partnerName" value="${esc(ev.partnerName || '')}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Badge Tipo:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="badge" value="${esc(ev.badge)}">
                        </div>
                        <div class="ed-field">
                            <label>Badge Parceria:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="partnerTag" value="${esc(ev.partnerTag)}">
                        </div>
                        <div class="ed-field">
                            <label>Periodicidade:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="periodicity" value="${esc(ev.periodicity)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Cor da Badge:</label>
                            <select class="ed-select" data-idx="${idx}" data-field="badgeStyle">
                                <option value="default"${ev.badgeStyle !== 'sec' ? ' selected' : ''}>Âmbar Padrão</option>
                                <option value="sec"${ev.badgeStyle === 'sec' ? ' selected' : ''}>Vermelho Cibersegurança</option>
                            </select>
                        </div>
                        <div class="ed-field">
                            <label>Cor Parceria:</label>
                            <select class="ed-select" data-idx="${idx}" data-field="partnerStyle">
                                <option value="green"${ev.partnerStyle !== 'amber' ? ' selected' : ''}>Verde Terminal</option>
                                <option value="amber"${ev.partnerStyle === 'amber' ? ' selected' : ''}>Âmbar Destaque</option>
                            </select>
                        </div>
                        <div class="ed-field">
                            <label>Nota Rodapé:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="footerSuffix" value="${esc(ev.footerSuffix)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Descrição:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="desc">${esc(ev.desc)}</textarea>
                    </div>
                    <div class="ed-sublist-box">
                        <label style="font-size:0.72rem; color:var(--amber-glow); display:block; margin-bottom:0.4rem;">Metadados do Cartão:</label>
                        ${(ev.meta || []).map((m, mi) => `
                            <div class="ed-subrow">
                                <input type="text" class="ed-input" data-idx="${idx}" data-meta-idx="${mi}" data-meta-key="k" value="${esc(m.k)}">
                                <input type="text" class="ed-input" data-idx="${idx}" data-meta-idx="${mi}" data-meta-key="v" value="${esc(m.v)}">
                                <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-meta="${idx}:${mi}">✕</button>
                            </div>
                        `).join('')}
                        <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-add-meta="${idx}">+ Metadado</button>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                list[Number(el.getAttribute('data-idx'))][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-meta-key]').forEach(el => {
            el.addEventListener('input', () => {
                const i = Number(el.getAttribute('data-idx'));
                const mi = Number(el.getAttribute('data-meta-idx'));
                list[i].meta[mi][el.getAttribute('data-meta-key')] = el.value;
                markDirty(true);
            });
        });
        panel.querySelectorAll('[data-del-meta]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [i, mi] = btn.getAttribute('data-del-meta').split(':').map(Number);
                list[i].meta.splice(mi, 1);
                markDirty(true);
                renderPanel();
            });
        });
        panel.querySelectorAll('[data-add-meta]').forEach(btn => {
            btn.addEventListener('click', () => {
                const i = Number(btn.getAttribute('data-add-meta'));
                list[i].meta.push({ k: 'Formato:', v: 'Presencial no Plan B' });
                markDirty(true);
                renderPanel();
            });
        });

        document.getElementById('btn-add-event')?.addEventListener('click', () => {
            list.push({
                id: 'ev_' + Date.now(),
                badge: '[NOVO EVENTO]',
                badgeStyle: 'default',
                partnerTag: '🤝 PARCERIA COMUNIDADE',
                partnerStyle: 'green',
                title: 'Novo Evento Plan B',
                desc: 'Descrição do novo evento ou parceria.',
                meta: [
                    { k: 'Formato:', v: 'Sessão aberta' },
                    { k: 'Local:', v: 'Plan B Cybercafé' }
                ],
                partnerName: 'Comunidade Plan B',
                periodicity: 'Mensal',
                footerSuffix: ' · Inscrições abertas'
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderMerchTab(panel) {
        const list = workingData.merch || [];
        const cats = [
            { val: 'vestuario', label: '👕 Vestuário' },
            { val: 'gear', label: '⌨️ Gear & Desk' },
            { val: 'pins-stickers', label: '📌 Pins & Autocolantes' },
            { val: 'papelaria', label: '📓 Papelaria & Livros' },
            { val: 'ceramica', label: '☕ Cerâmica' }
        ];

        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>👕 Merchandising Oficial (#merch-container)</h2>
                    <p>Adiciona ou edita peças de merch. As abas e contadores do site atualizam automaticamente.</p>
                </div>
                <button type="button" id="btn-add-merch" class="ed-btn">+ Novo Artigo</button>
            </div>
            ${list.map((m, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <img src="${esc(m.img)}" class="ed-mini-thumb" alt="">
                            <div>
                                <strong>${esc(m.title)}</strong> (${esc(m.price)})<br>
                                <span>Categoria: ${esc(m.category)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem;">
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️ Apagar</button>
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Título:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(m.title)}">
                        </div>
                        <div class="ed-field">
                            <label>Categoria (Filtro no Site):</label>
                            <select class="ed-select" data-idx="${idx}" data-field="category">
                                ${cats.map(c => `<option value="${c.val}"${m.category === c.val ? ' selected' : ''}>${c.label}</option>`).join('')}
                            </select>
                        </div>
                        <div class="ed-field">
                            <label>Preço:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="price" value="${esc(m.price)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Badge:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="badge" value="${esc(m.badge)}">
                        </div>
                        <div class="ed-field">
                            <label>Imagem Principal:</label>
                            <input type="text" class="ed-input" list="planb-assets-list" data-idx="${idx}" data-field="img" value="${esc(m.img)}">
                        </div>
                        <div class="ed-field">
                            <label>Tag Disponibilidade:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="stockTag" value="${esc(m.stockTag)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Descrição:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="desc">${esc(m.desc)}</textarea>
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                list[Number(el.getAttribute('data-idx'))][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });

        document.getElementById('btn-add-merch')?.addEventListener('click', () => {
            list.unshift({
                id: 'mc_' + Date.now(),
                category: 'vestuario',
                badge: '[EDIÇÃO PLAN B]',
                title: 'Novo Artigo Merchandising',
                desc: 'Descrição de material, gramagem e detalhes estéticos.',
                price: '€ 15.00',
                stockTag: '> DISPONÍVEL NO BALCÃO',
                img: 'assets/merch/merch_tshirt_1.png',
                alt: 'Novo artigo Plan B'
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderLocationsTab(panel) {
        const list = workingData.locations || [];
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>📍 Localizações &amp; Custos de Obras (#locations-grid)</h2>
                    <p>Gere os imóveis em estudo, rendas, custos de obras (Fit-Out) e escolhe quais aparecem como cartões na página principal.</p>
                </div>
                <button type="button" id="btn-add-loc" class="ed-btn">+ Novo Imóvel</button>
            </div>
            ${list.map((loc, idx) => `
                <div class="ed-card-block">
                    <div class="ed-card-head">
                        <div class="ed-card-title-row">
                            <div>
                                <strong>[${esc(loc.city)}] ${esc(loc.title)}</strong><br>
                                <span>Renda: ${esc(loc.rentPrice)}/mês · Obras: ${esc(loc.renovationCost)}</span>
                            </div>
                        </div>
                        <div style="display:flex; gap:0.4rem; align-items:center;">
                            <label style="font-size:0.72rem; color:var(--crema-muted); display:flex; align-items:center; gap:0.3rem;">
                                <input type="checkbox" data-idx="${idx}" data-check="featured"${loc.featured !== false ? ' checked' : ''}>
                                Cartão no Site
                            </label>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-up="${idx}">↑</button>
                            <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-move-down="${idx}">↓</button>
                            <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-delete-idx="${idx}">🗑️</button>
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Cidade:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="city" value="${esc(loc.city)}">
                        </div>
                        <div class="ed-field">
                            <label>Título da Localização:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="title" value="${esc(loc.title)}">
                        </div>
                        <div class="ed-field">
                            <label>Etiqueta Destaque:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="flag" value="${esc(loc.flag)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Renda Cartão (€):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="rentPrice" value="${esc(loc.rentPrice)}">
                        </div>
                        <div class="ed-field">
                            <label>Intervalo Renda (Doc .MD):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="rentRange" value="${esc(loc.rentRange || loc.rentPrice)}">
                        </div>
                        <div class="ed-field">
                            <label>Custo de Obras (Fit-Out):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="renovationCost" value="${esc(loc.renovationCost)}">
                        </div>
                    </div>
                    <div class="ed-grid-3">
                        <div class="ed-field">
                            <label>Subtítulo / Morada:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="subtitle" value="${esc(loc.subtitle)}">
                        </div>
                        <div class="ed-field">
                            <label>Área (Doc):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="area" value="${esc(loc.area)}">
                        </div>
                        <div class="ed-field">
                            <label>Link Google Maps:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="mapsUrl" value="${esc(loc.mapsUrl)}">
                        </div>
                    </div>
                    <div class="ed-grid-2">
                        <div class="ed-field">
                            <label>Detalhe €/m² (Cartão):</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="rentSqm" value="${esc(loc.rentSqm)}">
                        </div>
                        <div class="ed-field">
                            <label>Nota Obras:</label>
                            <input type="text" class="ed-input" data-idx="${idx}" data-field="renovationNote" value="${esc(loc.renovationNote)}">
                        </div>
                    </div>
                    <div class="ed-field">
                        <label>Descrição / Resumo do Espaço:</label>
                        <textarea class="ed-textarea" data-idx="${idx}" data-field="summary">${esc(loc.summary)}</textarea>
                    </div>
                    <div class="ed-field">
                        <label>Vantagem Competitiva:</label>
                        <input type="text" class="ed-input" data-idx="${idx}" data-field="advantage" value="${esc(loc.advantage)}">
                    </div>
                </div>
            `).join('')}
        `;

        panel.querySelectorAll('[data-field]').forEach(el => {
            el.addEventListener('input', () => {
                list[Number(el.getAttribute('data-idx'))][el.getAttribute('data-field')] = el.value;
                markDirty(true);
            });
        });

        panel.querySelectorAll('[data-check="featured"]').forEach(el => {
            el.addEventListener('change', () => {
                list[Number(el.getAttribute('data-idx'))].featured = el.checked;
                markDirty(true);
            });
        });

        document.getElementById('btn-add-loc')?.addEventListener('click', () => {
            list.push({
                id: 'loc_' + Date.now(),
                featured: true,
                highlight: false,
                city: 'COVILHÃ',
                flag: 'NOVA OPORTUNIDADE',
                title: 'Novo Espaço Comercial',
                subtitle: 'Rua Exemplo · Zona Centro',
                tipologia: 'Loja comercial térrea',
                area: '150 m²',
                cardArea: '150 m²',
                rentRange: '€ 800 – € 1.000',
                rentPrice: '€ 900',
                rentSqm: '€ 6.00 / m² · Área: 150 m²',
                renovationCost: '€ 18.000 – € 24.000',
                renovationNote: '(adaptação elétrica e acústica)',
                mapsUrl: 'https://maps.google.com/?q=Covilha',
                targetAudience: 'Estudantes e comunidade tecnológica.',
                summary: 'Descrição das condições arquitetónicas deste imóvel.',
                leaseConditions: [{ k: 'Contrato mínimo:', v: '3 anos' }],
                infraConditions: [{ k: 'Eletricidade:', v: 'Ramal trifásico disponível' }],
                advantage: 'Localização estratégica e boa exposição solar.',
                quadrantX: 0.35,
                quadrantY: 0.80,
                quadrantLabel: 'Nova Localização'
            });
            markDirty(true);
            updateCounts();
            renderPanel();
        });

        bindArrayReorderAndDelete(panel, list, renderPanel);
    }

    function renderBudgetTab(panel) {
        if (!financeData) {
            panel.innerHTML = `
                <div class="panel-header"><div>
                    <h2>💶 Orçamento &amp; Financeiro</h2>
                    <p>A carregar <code>finance-data.json</code>…</p>
                </div></div>
                <div class="ed-card-block"><p style="color:var(--crema-muted);">Se isto não desaparecer, abre o editor via <code>python3 -m http.server</code> (não por <code>file://</code>) para permitir ler o JSON.</p></div>`;
            loadFinanceData().then(() => { if (activeTab === 'budget') renderBudgetTab(panel); });
            return;
        }

        recalcFinanceScenarios();
        const a = financeData.scenarios.assumptions || {};
        const lots = (financeData.capex && financeData.capex.lots) || [];
        const cont = (financeData.capex && financeData.capex.contingency) || { covilha: 0, porto: 0, notes: '' };
        const opex = ((financeData.opex && financeData.opex.blocks && financeData.opex.blocks[0] && financeData.opex.blocks[0].lines) || []);
        const base = (financeData.scenarios.list || []).find(x => x.id === (financeData.scenarios.default || 'custo-empresa-rampa')) || (financeData.scenarios.list || [])[0] || {};
        const totalCovilha = round2(lots.reduce((sum, l) => sum + num(l.covilha), 0) + num(cont.covilha));

        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>💶 Orçamento &amp; Financeiro (#orcamento)</h2>
                    <p>Fonte real do site: <code>finance-data.json</code>. Guardar = pré-visualização local; <strong>Publicar</strong> = commit no GitHub + sincroniza a Google Sheet (se o Web App estiver configurado).</p>
                </div>
                <button type="button" id="btn-save-finance" class="ed-btn ed-btn-green">💾 Guardar financeiro (local)</button>
            </div>

            <div class="ed-card-block" style="border-color:rgba(224,139,62,.35);">
                <h4 style="color:var(--amber-bright); margin-bottom:0.35rem;">Resultado (calculado) — cenário base: ${esc(base.label || 'rampa')}</h4>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.6rem;font-size:.78rem;color:var(--crema-muted);">
                    <div><span style="color:var(--amber-glow)">CapEx</span><br><strong style="color:var(--crema-foam)">${formatEuroInt(base.capex || totalCovilha)}</strong></div>
                    <div><span style="color:var(--amber-glow)">OpEx/mês (estab.)</span><br><strong style="color:var(--crema-foam)">${formatEuroInt(Math.round(base.opexRunRate || 0))}</strong></div>
                    <div><span style="color:var(--amber-glow)">Break-even</span><br><strong style="color:var(--crema-foam)">${base.breakEvenConsumosDay ? Math.round(base.breakEvenConsumosDay) + ' /dia' : '—'}</strong></div>
                    <div><span style="color:var(--amber-glow)">Payback</span><br><strong style="color:var(--crema-foam)">${base.paybackMonth ? base.paybackMonth + ' meses' : (base.paybackMonthExtended ? '~' + base.paybackMonthExtended + ' meses' : '—')}</strong></div>
                    <div><span style="color:var(--amber-glow)">Margem ano 1</span><br><strong style="color:var(--crema-foam)">${formatEuroInt(Math.round(base.marginYear1 || 0))}</strong></div>
                    <div><span style="color:var(--amber-glow)">Caixa fim ano 1</span><br><strong style="color:var(--crema-foam)">${formatEuroInt(Math.round(base.endCumulative || 0))}</strong></div>
                </div>
                <p style="margin-top:.6rem;font-size:.7rem;color:var(--text-muted);">Cálculo automático (JS) = mesmo modelo do <code>build_finance_data.py</code>. O cenário mostrado no site pode ser trocado pelo visitante; aqui defines os pressupostos.</p>
            </div>

            <div class="ed-card-block">
                <h4 style="color:var(--amber-bright); margin-bottom:0.85rem;">Pressupostos (alimentam os cenários)</h4>
                <div class="ed-grid-3">
                    <div class="ed-field"><label>Ticket médio (€):</label><input type="number" step="0.1" class="ed-input" data-fa="ticketMedio" value="${esc(a.ticketMedio)}"></div>
                    <div class="ed-field"><label>Dias operação / mês:</label><input type="number" class="ed-input" data-fa="diasOperacaoMes" value="${esc(a.diasOperacaoMes)}"></div>
                    <div class="ed-field"><label>Consumos / dia (média):</label><input type="number" step="0.1" class="ed-input" data-fa="consumosDia" value="${esc((financeData.model?.premises||[]).find(p=>/Consumos \/ Dia/.test(p.label))?.value ?? '')}"></div>
                    <div class="ed-field"><label>Receitas extras / mês (€):</label><input type="number" class="ed-input" data-fa="extrasMes" value="${esc(a.extrasMes)}"></div>
                    <div class="ed-field"><label>COGS / consumo (€):</label><input type="number" step="0.01" class="ed-input" data-fa="cogsPerConsumo" value="${esc(a.cogsPerConsumo)}"></div>
                    <div class="ed-field"><label>Fixo não-pessoal / mês (€):</label><input type="number" class="ed-input" data-fa="fixedNonStaff" value="${esc(a.fixedNonStaff)}"></div>
                    <div class="ed-field"><label>Insumos (fixo, modelo sheet) (€):</label><input type="number" class="ed-input" data-fa="insumosFixos" value="${esc(a.insumosFixos)}"></div>
                    <div class="ed-field"><label>Equipa — custo empresa / mês (€):</label><input type="number" class="ed-input" data-fa="staffEmployer" value="${esc(a.staffEmployer)}"></div>
                    <div class="ed-field"><label>Fundadores — custo empresa / mês (€):</label><input type="number" class="ed-input" data-fa="foundersEmployer" value="${esc(a.foundersEmployer)}"></div>
                    <div class="ed-field"><label>Equipa — líquido (sheet) / mês (€):</label><input type="number" class="ed-input" data-fa="staffNet" value="${esc(a.staffNet)}"></div>
                    <div class="ed-field"><label>Meses só com fundadores:</label><input type="number" class="ed-input" data-fa="foundersOnlyMonths" value="${esc(a.foundersOnlyMonths ?? 3)}"></div>
                    <div class="ed-field"><label>TSU entidade (%):</label><input type="number" step="0.25" class="ed-input" data-fa="tsuPct" value="${esc((((a.tsu ?? 0.2375)*100)).toFixed(2))}"></div>
                </div>
            </div>

            <div class="ed-card-block">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.85rem;">
                    <h4 style="color:var(--amber-bright);">CapEx — lotes (Covilhã / Porto-Lisboa)</h4>
                    <span style="font-size:.72rem;color:var(--crema-muted);">Total Covilhã: <strong style="color:var(--crema-foam)">${formatEuroInt(totalCovilha)}</strong></span>
                </div>
                ${lots.map((l, idx) => `
                    <div style="border-bottom:1px dashed var(--border-brown-dim); padding-bottom:0.75rem; margin-bottom:0.75rem;">
                        <div class="ed-grid-3">
                            <div class="ed-field"><label>Lote:</label><input type="text" class="ed-input" data-capex-i="${idx}" data-capex-f="name" value="${esc(l.name)}"></div>
                            <div class="ed-field"><label>Covilhã (€):</label><input type="number" class="ed-input" data-capex-i="${idx}" data-capex-f="covilha" value="${Number(l.covilha)||0}"></div>
                            <div class="ed-field"><label>Porto/Lisboa (€):</label><input type="number" class="ed-input" data-capex-i="${idx}" data-capex-f="porto" value="${Number(l.porto)||0}"></div>
                        </div>
                        <div class="ed-field"><label>Notas:</label><input type="text" class="ed-input" data-capex-i="${idx}" data-capex-f="notes" value="${esc(l.notes || '')}"></div>
                    </div>`).join('')}
                <div class="ed-grid-3">
                    <div class="ed-field"><label>Contingência — nome:</label><input type="text" class="ed-input" id="cont-name" value="${esc(cont.name || 'Fundo de Contingência / Reserva (8%)')}"></div>
                    <div class="ed-field"><label>Contingência Covilhã (€):</label><input type="number" class="ed-input" id="cont-covilha" value="${Number(cont.covilha)||0}"></div>
                    <div class="ed-field"><label>Contingência Porto/Lisboa (€):</label><input type="number" class="ed-input" id="cont-porto" value="${Number(cont.porto)||0}"></div>
                </div>
            </div>

            <div class="ed-card-block">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.85rem;">
                    <h4 style="color:var(--amber-bright);">OpEx — rubricas fixas (base, sem equipa)</h4>
                    <button type="button" id="btn-add-opex2" class="ed-btn ed-btn-outline ed-btn-sm">+ Rubrica</button>
                </div>
                ${opex.map((o, idx) => `
                    <div class="ed-subrow">
                        <input type="text" class="ed-input" data-opex2-i="${idx}" data-opex2-f="label" value="${esc(o.label)}">
                        <input type="number" class="ed-input" data-opex2-i="${idx}" data-opex2-f="value" value="${Number(o.value)||0}">
                        <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-opex2="${idx}">🗑️</button>
                    </div>`).join('')}
            </div>
        `;

        panel.querySelector('#btn-save-finance')?.addEventListener('click', saveFinanceLocal);

        panel.querySelectorAll('[data-fa]').forEach(el => {
            el.addEventListener('input', () => {
                const k = el.getAttribute('data-fa');
                const v = el.value;
                financeData.scenarios.assumptions = financeData.scenarios.assumptions || {};
                const A = financeData.scenarios.assumptions;
                if (k === 'tsuPct') A.tsu = (Number(v) || 0) / 100;
                else if (k === 'consumosDia') {
                    const prem = (financeData.model && financeData.model.premises || []).find(p => /Consumos \/ Dia/.test(p.label));
                    if (prem) { prem.value = Number(v) || 0; prem.raw = String(v); }
                } else {
                    A[k] = (k === 'foundersOnlyMonths') ? (parseInt(v, 10) || 0) : (Number(v) || 0);
                }
                financeData.scenarios.assumptions.capexCovilha = round2(lots.reduce((sum, l) => sum + num(l.covilha), 0) + num((financeData.capex.contingency||{}).covilha));
                financeDirty = true; markDirty(true);
                recalcFinanceScenarios();
                clearTimeout(panel._finTimer);
                panel._finTimer = setTimeout(() => {
                    if (activeTab !== 'budget') return;
                    const focused = document.activeElement;
                    const key = focused && focused.getAttribute('data-fa');
                    const pos = focused && focused.selectionStart;
                    renderBudgetTab(panel);
                    const next = key ? panel.querySelector(`[data-fa="${key}"]`) : null;
                    if (next) { next.focus(); if (pos != null) try { next.selectionStart = next.selectionEnd = pos; } catch(e) {} }
                }, 700);
            });
        });

        panel.querySelectorAll('[data-capex-f]').forEach(el => {
            el.addEventListener('input', () => {
                const i = Number(el.getAttribute('data-capex-i'));
                const f = el.getAttribute('data-capex-f');
                lots[i][f] = (f === 'covilha' || f === 'porto') ? (Number(el.value) || 0) : el.value;
                financeData.capex.total = financeData.capex.total || {};
                financeData.capex.total.covilha = round2(lots.reduce((sum, l) => sum + num(l.covilha), 0) + num((financeData.capex.contingency||{}).covilha));
                financeData.capex.total.porto = round2(lots.reduce((sum, l) => sum + num(l.porto), 0) + num((financeData.capex.contingency||{}).porto));
                financeData.scenarios.assumptions.capexCovilha = financeData.capex.total.covilha;
                financeDirty = true; markDirty(true); recalcFinanceScenarios();
            });
        });

        const syncCont = () => {
            financeData.capex.contingency = financeData.capex.contingency || {};
            financeData.capex.contingency.name = panel.querySelector('#cont-name').value;
            financeData.capex.contingency.covilha = Number(panel.querySelector('#cont-covilha').value) || 0;
            financeData.capex.contingency.porto = Number(panel.querySelector('#cont-porto').value) || 0;
            financeData.capex.total = financeData.capex.total || {};
            financeData.capex.total.covilha = round2(lots.reduce((sum, l) => sum + num(l.covilha), 0) + num(financeData.capex.contingency.covilha));
            financeData.capex.total.porto = round2(lots.reduce((sum, l) => sum + num(l.porto), 0) + num(financeData.capex.contingency.porto));
            financeData.scenarios.assumptions.capexCovilha = financeData.capex.total.covilha;
            financeDirty = true; markDirty(true); recalcFinanceScenarios();
        };
        panel.querySelector('#cont-name')?.addEventListener('input', syncCont);
        panel.querySelector('#cont-covilha')?.addEventListener('input', syncCont);
        panel.querySelector('#cont-porto')?.addEventListener('input', syncCont);

        panel.querySelectorAll('[data-opex2-f]').forEach(el => {
            el.addEventListener('input', () => {
                const i = Number(el.getAttribute('data-opex2-i'));
                const f = el.getAttribute('data-opex2-f');
                opex[i][f] = (f === 'value') ? (Number(el.value) || 0) : el.value;
                financeDirty = true; markDirty(true);
            });
        });
        panel.querySelectorAll('[data-del-opex2]').forEach(btn => {
            btn.addEventListener('click', () => { opex.splice(Number(btn.getAttribute('data-del-opex2')), 1); financeDirty = true; markDirty(true); renderBudgetTab(panel); });
        });
        panel.querySelector('#btn-add-opex2')?.addEventListener('click', () => {
            opex.push({ label: 'Nova rubrica:', value: 0 });
            financeDirty = true; markDirty(true); renderBudgetTab(panel);
        });
    }

    function renderContactsTab(panel) {
        const c = workingData.contacts;
        const renderGroup = (title, key, arr) => `
            <div class="ed-card-block">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
                    <h4 style="color:var(--amber-bright);">${title}</h4>
                    <button type="button" class="ed-btn ed-btn-outline ed-btn-sm" data-add-contact="${key}">+ Adicionar</button>
                </div>
                ${arr.map((item, idx) => `
                    <div class="ed-subrow">
                        <input type="text" class="ed-input" data-contact-group="${key}" data-cidx="${idx}" data-ckey="label" value="${esc(item.label)}">
                        <input type="text" class="ed-input" data-contact-group="${key}" data-cidx="${idx}" data-ckey="value" value="${esc(item.value)}">
                        <button type="button" class="ed-btn ed-btn-danger ed-btn-sm" data-del-contact="${key}:${idx}">✕</button>
                    </div>
                `).join('')}
            </div>
        `;

        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>📡 Contactos, Horários &amp; Rede (#contactos)</h2>
                    <p>Altera os polos de atendimento, horários de funcionamento, rede Wi-Fi e canais oficiais.</p>
                </div>
            </div>
            ${renderGroup('Polos Principais', 'hubs', c.hubs || [])}
            ${renderGroup('Horário de Funcionamento', 'hours', c.hours || [])}
            ${renderGroup('Rede e Conexão', 'network', c.network || [])}
            ${renderGroup('Canais da Comunidade & Contacto', 'channels', c.channels || [])}
            <div class="ed-card-block">
                <div class="ed-field">
                    <label>Política de Respeito e Foco:</label>
                    <textarea class="ed-textarea" id="ed-contact-policy">${esc(c.policy || '')}</textarea>
                </div>
            </div>
        `;

        panel.querySelectorAll('[data-contact-group]').forEach(el => {
            el.addEventListener('input', () => {
                const g = el.getAttribute('data-contact-group');
                const i = Number(el.getAttribute('data-cidx'));
                c[g][i][el.getAttribute('data-ckey')] = el.value;
                markDirty(true);
            });
        });

        panel.querySelectorAll('[data-del-contact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const [g, idx] = btn.getAttribute('data-del-contact').split(':');
                c[g].splice(Number(idx), 1);
                markDirty(true);
                renderPanel();
            });
        });

        panel.querySelectorAll('[data-add-contact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const g = btn.getAttribute('data-add-contact');
                c[g].push({ label: 'Novo Campo:', value: 'Valor' });
                markDirty(true);
                renderPanel();
            });
        });

        document.getElementById('ed-contact-policy')?.addEventListener('input', (e) => {
            c.policy = e.target.value;
            markDirty(true);
        });
    }

    function renderDocsTab(panel) {
        const md = generatePlanMarkdown(workingData);
        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>📄 Documentação Gerada Automaticamente (PLANO_CYBERCAFE.md)</h2>
                    <p>Sincronizada em tempo real com todos os teus cartões, preços, custos de obras, eventos e diagramas Mermaid.</p>
                </div>
                <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                    <button type="button" id="btn-copy-md" class="ed-btn ed-btn-outline">📋 Copiar Markdown</button>
                    <button type="button" id="btn-dl-md" class="ed-btn">⬇️ Descarregar PLANO_CYBERCAFE.md</button>
                </div>
            </div>
            <div class="ed-hint-box">
                <strong>Automação Completa:</strong> Este Markdown contém os 14 temas completos, diagramas Mermaid atualizados (<code>graph LR</code> da carta, <code>pie</code> do merch e CapEx, <code>quadrantChart</code> dos imóveis) e todas as tabelas recalculadas automaticamente.
            </div>
            <pre class="md-preview-pre">${esc(md)}</pre>
        `;

        document.getElementById('btn-copy-md')?.addEventListener('click', () => {
            navigator.clipboard.writeText(md)
                .then(() => showToast('📋 Documentação PLANO_CYBERCAFE.md copiada!'))
                .catch(() => showToast('⚠️ Não foi possível copiar automaticamente.', true));
        });

        document.getElementById('btn-dl-md')?.addEventListener('click', () => {
            downloadFile('PLANO_CYBERCAFE.md', md, 'text/markdown;charset=utf-8');
            showToast('⬇️ Ficheiro PLANO_CYBERCAFE.md descarregado!');
        });
    }

    function renderPublishTab(panel) {
        const savedToken = localStorage.getItem(GH_TOKEN_KEY) || '';
        const savedSheetUrl = localStorage.getItem(SHEET_URL_KEY) || '';
        const owner = (workingData.meta && workingData.meta.githubOwner) || 'RKRomao';
        const repo = (workingData.meta && workingData.meta.githubRepo) || 'PlanB';
        const branch = (workingData.meta && workingData.meta.githubBranch) || 'main';

        panel.innerHTML = `
            <div class="panel-header">
                <div>
                    <h2>🚀 Publicar Alterações &amp; Segurança</h2>
                    <p>Publica as tuas alterações diretamente no GitHub Pages (site + documentação) ou exporta os ficheiros manualmente.</p>
                </div>
            </div>

            <div class="ed-card-block">
                <h4 style="color:var(--amber-bright); margin-bottom:0.6rem;">1. Publicação Direta no GitHub Pages (${esc(owner)}/${esc(repo)} · branch ${esc(branch)})</h4>
                <div class="ed-hint-box">
                    Como o site é alojado no GitHub Pages, podes publicar diretamente a partir desta página usando um <strong>GitHub Personal Access Token</strong> (com permissão <code>Contents: Read &amp; Write</code> no repositório <code>${esc(owner)}/${esc(repo)}</code>). O token fica guardado apenas no teu browser. Ao clicar em Publicar, o editor faz um único commit com <code>site-data.js</code>, <code>PLANO_CYBERCAFE.md</code> e <code>finance-data.json</code>, disparando o deploy automático do site.
                </div>
                <div class="ed-grid-3">
                    <div class="ed-field">
                        <label>Dono (Owner):</label>
                        <input type="text" class="ed-input" id="gh-owner" value="${esc(owner)}">
                    </div>
                    <div class="ed-field">
                        <label>Repositório:</label>
                        <input type="text" class="ed-input" id="gh-repo" value="${esc(repo)}">
                    </div>
                    <div class="ed-field">
                        <label>Branch:</label>
                        <input type="text" class="ed-input" id="gh-branch" value="${esc(branch)}">
                    </div>
                </div>
                <div class="ed-field">
                    <label>GitHub Personal Access Token (nunca gravado no código):</label>
                    <input type="password" class="ed-input" id="gh-token-input" value="${esc(savedToken)}" placeholder="github_pat_... ou ghp_...">
                </div>
                <div class="ed-field">
                    <label>Mensagem do Commit:</label>
                    <input type="text" class="ed-input" id="gh-commit-msg" value="cms: atualiza site + financeiro">
                </div>
                <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.5rem;">
                    <button type="button" id="btn-publish-github" class="ed-btn">🚀 Publicar Site + Financeiro (GitHub)</button>
                    <button type="button" id="btn-clear-token" class="ed-btn ed-btn-outline">🧹 Limpar Token do Browser</button>
                </div>
                <div id="gh-publish-status" style="margin-top:0.8rem; font-size:0.78rem; color:var(--crema-muted);"></div>
            </div>

            <div class="ed-card-block">
                <h4 style="color:var(--amber-bright); margin-bottom:0.6rem;">1b. Sincronizar com a Google Sheet (Apps Script)</h4>
                <div class="ed-hint-box">
                    Para a Sheet ser atualizada quando editas aqui: cola o ficheiro <code>scripts/planb_sheet_sync.gs</code> na tua Google Sheet (Extensões → Apps Script), faz <strong>Implementar → Nova implementação → Aplicação Web</strong> (Executar como: eu, Quem tem acesso: qualquer pessoa) e cola aqui o URL <code>.../exec</code>. O editor envia o <code>finance-data.json</code> para esse Web App ao publicar.
                </div>
                <div class="ed-field">
                    <label>URL do Web App (Google Apps Script):</label>
                    <input type="url" class="ed-input" id="sheet-webapp-url" value="${esc(savedSheetUrl)}" placeholder="https://script.google.com/macros/s/.../exec">
                </div>
                <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.5rem;">
                    <button type="button" id="btn-sync-sheet" class="ed-btn ed-btn-outline">🔄 Sincronizar só a Google Sheet</button>
                    <button type="button" id="btn-save-sheeturl" class="ed-btn ed-btn-outline">💾 Guardar URL</button>
                </div>
                <div id="sheet-sync-status" style="margin-top:0.8rem; font-size:0.78rem; color:var(--crema-muted);"></div>
            </div>

            <div class="ed-card-block">
                <h4 style="color:var(--amber-bright); margin-bottom:0.6rem;">2. Exportação Local / Manual (Sem Token)</h4>
                <p style="font-size:0.78rem; color:var(--crema-muted); margin-bottom:0.85rem;">
                    Descarrega ambos os ficheiros gerados e substitui-os na pasta do projeto antes de fazer <code>git push</code>:
                </p>
                <div style="display:flex; gap:0.6rem; flex-wrap:wrap;">
                    <button type="button" id="btn-dl-sitedata" class="ed-btn ed-btn-green">⬇️ Descarregar site-data.js</button>
                    <button type="button" id="btn-dl-finance" class="ed-btn ed-btn-green">⬇️ Descarregar finance-data.json</button>
                    <button type="button" id="btn-dl-planmd2" class="ed-btn ed-btn-green">⬇️ Descarregar PLANO_CYBERCAFE.md</button>
                    <button type="button" id="btn-reset-override" class="ed-btn ed-btn-danger">↺ Repor Dados Originais do Repositório</button>
                </div>
            </div>

            <div class="ed-card-block">
                <h4 style="color:var(--amber-bright); margin-bottom:0.6rem;">3. Alterar Password do Editor</h4>
                <p style="font-size:0.78rem; color:var(--crema-muted); margin-bottom:0.85rem;">
                    Define uma nova password pessoal. O editor calcula o hash criptográfico SHA-256 e atualiza <code>site-data.js</code>.
                </p>
                <div class="ed-grid-2">
                    <div class="ed-field">
                        <label>Nova Password:</label>
                        <input type="password" class="ed-input" id="new-admin-pass" placeholder="Mínimo 8 caracteres">
                    </div>
                    <div class="ed-field">
                        <label>Confirmar Nova Password:</label>
                        <input type="password" class="ed-input" id="confirm-admin-pass" placeholder="Repete a nova password">
                    </div>
                </div>
                <button type="button" id="btn-change-pass" class="ed-btn ed-btn-outline">🔑 Atualizar Password &amp; Hash SHA-256</button>
            </div>
        `;

        document.getElementById('gh-owner')?.addEventListener('input', (e) => {
            workingData.meta.githubOwner = e.target.value.trim();
        });
        document.getElementById('gh-repo')?.addEventListener('input', (e) => {
            workingData.meta.githubRepo = e.target.value.trim();
        });
        document.getElementById('gh-branch')?.addEventListener('input', (e) => {
            workingData.meta.githubBranch = e.target.value.trim();
        });

        document.getElementById('btn-clear-token')?.addEventListener('click', () => {
            localStorage.removeItem(GH_TOKEN_KEY);
            document.getElementById('gh-token-input').value = '';
            showToast('🧹 Token removido deste browser.');
        });

        document.getElementById('btn-save-sheeturl')?.addEventListener('click', () => {
            const url = document.getElementById('sheet-webapp-url').value.trim();
            localStorage.setItem(SHEET_URL_KEY, url);
            showToast(url ? '💾 URL do Apps Script guardado neste browser.' : '💾 URL limpo.');
        });

        document.getElementById('btn-sync-sheet')?.addEventListener('click', async () => {
            const url = document.getElementById('sheet-webapp-url').value.trim();
            const statusEl = document.getElementById('sheet-sync-status');
            if (!url) { showToast('⚠️ Cola primeiro o URL do Web App (Apps Script).', true); return; }
            localStorage.setItem(SHEET_URL_KEY, url);
            statusEl.style.color = 'var(--amber-bright)';
            statusEl.textContent = '⏳ A sincronizar finance-data.json com a Google Sheet...';
            try {
                if (!financeData) await loadFinanceData();
                const out = await syncFinanceToSheet(url);
                statusEl.style.color = '#6ee7b7';
                statusEl.innerHTML = `✅ Google Sheet atualizada. <code>${esc(String((out && (out.updated || out.message)) || 'ok'))}</code>`;
                showToast('🔄 Google Sheet sincronizada!');
            } catch (err) {
                statusEl.style.color = '#f87171';
                statusEl.textContent = `❌ Falha na sincronização: ${err.message}`;
                showToast('❌ Erro a sincronizar a Sheet.', true);
            }
        });

        document.getElementById('btn-publish-github')?.addEventListener('click', async () => {
            const token = document.getElementById('gh-token-input').value.trim();
            const msg = document.getElementById('gh-commit-msg').value.trim();
            const sheetUrl = (document.getElementById('sheet-webapp-url')?.value || '').trim();
            const statusEl = document.getElementById('gh-publish-status');
            const sheetStatus = document.getElementById('sheet-sync-status');
            if (!token) {
                showToast('⚠️ Insere o teu GitHub Personal Access Token primeiro.', true);
                return;
            }
            localStorage.setItem(GH_TOKEN_KEY, token);
            if (sheetUrl) localStorage.setItem(SHEET_URL_KEY, sheetUrl);
            statusEl.style.color = 'var(--amber-bright)';
            statusEl.textContent = '⏳ A criar commit atómico (site-data.js + PLANO_CYBERCAFE.md + finance-data.json)...';
            try {
                const result = await publishToGitHub(token, msg);
                saveLocalPreview();
                if (financeData) { localStorage.setItem(FINANCE_STORAGE_KEY, JSON.stringify(financeData)); financeDirty = false; }
                statusEl.style.color = '#6ee7b7';
                statusEl.innerHTML = `✅ Publicado! Commit <code>${esc(result.sha.slice(0, 7))}</code> em <code>${esc(workingData.meta.githubBranch)}</code>. Ficheiros: ${result.files.map(f=>`<code>${esc(f)}</code>`).join(', ')}. O GitHub Pages atualiza em ~1 min.`;
                showToast('🚀 Publicado no GitHub Pages!');

                if (sheetUrl) {
                    sheetStatus.style.color = 'var(--amber-bright)';
                    sheetStatus.textContent = '⏳ A sincronizar a Google Sheet...';
                    try {
                        const out = await syncFinanceToSheet(sheetUrl);
                        sheetStatus.style.color = '#6ee7b7';
                        sheetStatus.innerHTML = `✅ Google Sheet atualizada. <code>${esc(String((out && (out.updated || out.message)) || 'ok'))}</code>`;
                        showToast('🔄 Site publicado + Google Sheet atualizada!');
                    } catch (sheetErr) {
                        sheetStatus.style.color = '#f87171';
                        sheetStatus.textContent = `⚠️ Site publicado, mas falhou a sincronização da Sheet: ${sheetErr.message}`;
                        showToast('⚠️ Site publicado, mas a Sheet não sincronizou.', true);
                    }
                } else if (sheetStatus) {
                    sheetStatus.style.color = 'var(--crema-muted)';
                    sheetStatus.textContent = 'ℹ️ Sheet não sincronizada (URL do Apps Script não configurado). O site/finance-data.json já foi publicado.';
                }
            } catch (err) {
                statusEl.style.color = '#f87171';
                statusEl.textContent = `❌ Falha ao publicar: ${err.message}`;
                showToast('❌ Erro ao publicar no GitHub.', true);
            }
        });

        document.getElementById('btn-dl-sitedata')?.addEventListener('click', () => {
            downloadFile('site-data.js', generateSiteDataFile(workingData), 'application/javascript;charset=utf-8');
            showToast('⬇️ Ficheiro site-data.js descarregado!');
        });

        document.getElementById('btn-dl-planmd2')?.addEventListener('click', () => {
            downloadFile('PLANO_CYBERCAFE.md', generatePlanMarkdown(workingData), 'text/markdown;charset=utf-8');
            showToast('⬇️ Ficheiro PLANO_CYBERCAFE.md descarregado!');
        });

        document.getElementById('btn-dl-finance')?.addEventListener('click', async () => {
            if (!financeData) await loadFinanceData();
            if (!financeData) { showToast('finance-data.json não carregado.', true); return; }
            recalcFinanceScenarios();
            downloadFile('finance-data.json', JSON.stringify(financeData, null, 2) + '\n', 'application/json;charset=utf-8');
            showToast('⬇️ finance-data.json descarregado.');
        });

        document.getElementById('btn-reset-override')?.addEventListener('click', () => {
            if (confirm('Descartar todas as alterações locais não publicadas e voltar aos dados originais (site + financeiro)?')) {
                localStorage.removeItem(CMS_STORAGE_KEY);
                localStorage.removeItem(FINANCE_STORAGE_KEY);
                financeData = null;
                loadInitialData();
                markDirty(false);
                financeDirty = false;
                updateCounts();
                renderPanel();
                showToast('↺ Dados originais restaurados.');
            }
        });

        document.getElementById('btn-change-pass')?.addEventListener('click', async () => {
            const p1 = document.getElementById('new-admin-pass').value;
            const p2 = document.getElementById('confirm-admin-pass').value;
            if (!p1 || p1.length < 8) {
                showToast('⚠️ A password deve ter pelo menos 8 caracteres.', true);
                return;
            }
            if (p1 !== p2) {
                showToast('⚠️ As passwords não coincidem.', true);
                return;
            }
            const newHash = await sha256Hex(p1);
            workingData.meta = workingData.meta || {};
            workingData.meta.adminPasswordHash = newHash;
            saveLocalPreview();
            document.getElementById('new-admin-pass').value = '';
            document.getElementById('confirm-admin-pass').value = '';
            showToast('🔑 Password atualizada! Publica ou descarrega site-data.js para tornar permanente.');
        });
    }

    /* ======================================================================
       INICIALIZAÇÃO & AUTENTICAÇÃO
       ====================================================================== */
    function unlockEditor() {
        document.getElementById('editor-auth-gate').style.display = 'none';
        document.getElementById('editor-shell').classList.add('unlocked');
        populateAssetsDatalist();
        updateCounts();
        markDirty(false);
        renderPanel();
    }

    document.addEventListener('DOMContentLoaded', () => {
        loadInitialData();

        const loginForm = document.getElementById('editor-login-form');
        const passInput = document.getElementById('editor-password-input');
        const toggleVis = document.getElementById('toggle-pass-vis');
        const errMsg = document.getElementById('auth-error-msg');

        if (sessionStorage.getItem(AUTH_SESSION_KEY) === '1') {
            unlockEditor();
        }

        if (toggleVis && passInput) {
            toggleVis.addEventListener('click', () => {
                passInput.type = passInput.type === 'password' ? 'text' : 'password';
            });
        }

        if (loginForm) {
            loginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const val = passInput.value;
                const hash = await sha256Hex(val);
                if (hash === getActiveHash()) {
                    sessionStorage.setItem(AUTH_SESSION_KEY, '1');
                    errMsg.textContent = '';
                    unlockEditor();
                } else {
                    errMsg.textContent = '[x] Password incorreta. Acesso negado.';
                    passInput.value = '';
                    passInput.focus();
                }
            });
        }

        document.querySelectorAll('#editor-sidebar .nav-tab-item').forEach(btn => {
            btn.addEventListener('click', () => {
                activeTab = btn.getAttribute('data-tab');
                renderPanel();
            });
        });

        document.getElementById('btn-save-preview')?.addEventListener('click', saveLocalPreview);
        document.getElementById('btn-jump-docs')?.addEventListener('click', () => {
            activeTab = 'docs';
            renderPanel();
        });
        document.getElementById('btn-jump-publish')?.addEventListener('click', () => {
            activeTab = 'publish';
            renderPanel();
        });
        document.getElementById('btn-logout-editor')?.addEventListener('click', () => {
            sessionStorage.removeItem(AUTH_SESSION_KEY);
            window.location.reload();
        });
    });
})();
