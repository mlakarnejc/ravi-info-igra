# RAVI – INFO MISIJA

Interaktivna spletna igra za informativni dan Srednje šole Ravne z RAVI-jem kot vodnikom.

**Produkcija:** https://inforavi.srednjasolaravne.si/

## Kaj projekt vsebuje

Obiskovalec skozi 8 kratkih računalniških laboratorijev obnovi RAVI-ja:

1. Strojna in programska oprema
2. Osnove programiranja
3. Spletne aplikacije
4. Upravljanje s podatki
5. Računalniške komunikacije in omrežja
6. Varnost in zaščita v informatiki
7. Programiranje aplikacij
8. Umetna inteligenca

Po koncu se prikaže skupni čas in časi posameznih sob. Rezultat se lahko shrani na dnevno oziroma skupno lestvico. Obiskovalec lahko po želji vnese e-pošto in prejme PDF diplomo; e-poštni naslov se v leaderboard bazo ne shranjuje.

## Podprta okna in naprave

Za igranje potrebuješ tipkovnico, miško ali sledilno ploščico ter najmanj
1199 × 650 CSS pik razpoložljivega prostora v brskalniku. Na manjšem oknu
in napravah samo z zaslonom na dotik se prikažeta navodilo in javna lestvica
za ogled brez vzdevka. Pri spremembi velikosti okna se igra vrne, ko je
znova dovolj prostora. Med prikazom obvestila aktivni čas sobe še naprej
teče. Lovilec in tekač počakata na ponovno vidljivost. Običajna pravila
nedejavnosti veljajo tudi med prikazom obvestila.

## Arhitektura

Frontend je brez build koraka:

```text
index.html
css/style.css
js/app.js
assets/
```

Backend je FastAPI:

```text
backend/main.py
backend/requirements.txt
```

Produkcijsko:
- statični frontend: Nginx
- leaderboard/diploma API: Uvicorn na `127.0.0.1:8011`
- SQLite: `/opt/inforavi/data/leaderboard.db`
- systemd: `ravi-info-leaderboard.service`
- javni HTTPS naslov: `https://inforavi.srednjasolaravne.si/`

Frontend trenutno kliče API prek:
- `/inforavi/api/leaderboard`
- `/inforavi/api/leaderboard/certificate`

## Lokalni zagon

Iz korena repozitorija:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python devserver.py
```

Odpri `http://127.0.0.1:3000/`. Isti proces streže frontend in obe produkcijski API
poti. Ob zagonu ustvari začasno SQLite bazo in izklopi SMTP. Ob običajni ustavitvi
začasno bazo odstrani. Za druga lokalna vrata uporabi `--port 3030`.

## Zaščita pošiljanja diplom

Uspešen zapis rezultata vrne kratkoživ žeton za diplomo. Zahteva za diplomo pošlje
žeton in naslov prejemnika. Strežnik uporabi podatke iz shranjenega rezultata.
Za vsak žeton dovoli en poskus pošiljanja, tudi če SMTP vrne napako. Žetonov starejših
rezultatov ni mogoče obnoviti. SQLite hrani zgoščeno vrednost žetona, čas veljavnosti
in podatke o poskusu za omejevanje po naslovu IP. Naslova prejemnika ne shranjuje.

Nastavitve servisa sprejemajo pozitivna cela števila:

| Spremenljivka | Privzeto | Namen |
| --- | ---: | --- |
| `RAVI_CERTIFICATE_TOKEN_TTL_SECONDS` | 900 | Veljavnost žetona v sekundah |
| `RAVI_CERTIFICATE_RATE_WINDOW_SECONDS` | 600 | Časovno okno za omejevanje v sekundah |
| `RAVI_CERTIFICATE_IP_LIMIT` | 5 | Največ poskusov na naslov IP v oknu |
| `RAVI_CERTIFICATE_GLOBAL_LIMIT` | 30 | Največ poskusov skupaj v oknu |

Pri namestitvi posodobi frontend in API skupaj, ker novi API za diplomo zahteva žeton.
Za omejevanje po naslovu IP zaupaj posredovanim naslovom samo od dejanskega
povratnega posrednika. Uporabniki za istim javnim naslovom IP si delijo omejitev.

## Regresijski testi

V Python okolje za testiranje namesti `httpx` in zaženi
`python -m unittest discover -s tests -p 'test_*.py'`. Testi uporabijo začasno
SQLite bazo in nadomestek SMTP. Testi brskalnika zahtevajo Playwright in Chromium.
Python zbirka vključuje tudi smoke teste namestitve. Za test Nginxa mora biti
`nginx` v PATH ali pa nastavi `RAVI_NGINX` na njegovo izvršljivo datoteko.
Za sistemski Chromium zaženi
`CHROMIUM_PATH=/usr/bin/chromium node --test tests/room-lifecycle.test.cjs`.
Preverjanje prikaza za nepodprte naprave in javne lestvice zaženi z
`CHROMIUM_PATH=/usr/bin/chromium node --test tests/unsupported-viewport.test.cjs`.
Za posnetke zaslona testa nastavi `RAVI_MOBILE_SCREENSHOTS` na ciljno mapo.

Za celotno misijo v brskalniku z začasno bazo in nadomestkom SMTP zaženi:

```bash
RAVI_PYTHON=.venv/bin/python CHROMIUM_PATH=/usr/bin/chromium node --test tests/playthrough.test.cjs
```

## Git

- `main` — stabilna različica
- `dev` — razvojna osnova
- za večje spremembe uporabljaj ločene veje in PR-je

Navodila za coding agente in Codex so v [AGENTS.md](AGENTS.md).

## Deploy

Postopek za produkcijski `dev`, Nginx, systemd in SQLite je v
[navodilih za namestitev in povrnitev izdaje](deploy/README.md).

## Namen

Namen igre ni ocenjevanje znanja, ampak predstavitev računalništva skozi kratko interaktivno izkušnjo.

Osrednje sporočilo:

**AI je orodje, računalničar pa mora tehnologijo razumeti, preverjati in pravilno uporabiti.**
