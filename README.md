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
