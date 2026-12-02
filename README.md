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

Frontend:

```bash
python -m http.server 8080
```

Backend:

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt

LEADERBOARD_DB=/tmp/ravi-info-leaderboard.db \
  uvicorn backend.main:app --host 127.0.0.1 --port 8011
```

SMTP nastavitve so produkcijske skrivnosti in niso del repozitorija.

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
Za sistemski Chromium zaženi
`CHROMIUM_PATH=/usr/bin/chromium node --test tests/room-lifecycle.test.cjs`.

## Git

- `main` — stabilna različica
- `dev` — razvojna osnova
- za večje spremembe uporabljaj ločene veje in PR-je

Navodila za coding agente in Codex so v [AGENTS.md](AGENTS.md).

## Deploy

Produkcijski checkout je:

```bash
/opt/inforavi
```

Po frontend spremembah praviloma zadostuje:

```bash
cd /opt/inforavi
sudo git pull
```

Po backend spremembah:

```bash
cd /opt/inforavi
sudo git pull
sudo systemctl restart ravi-info-leaderboard
```

Pred deployem preveri:

```bash
python -m py_compile backend/main.py
```

## Namen

Namen igre ni ocenjevanje znanja, ampak predstavitev računalništva skozi kratko interaktivno izkušnjo.

Osrednje sporočilo:

**AI je orodje, računalničar pa mora tehnologijo razumeti, preverjati in pravilno uporabiti.**
