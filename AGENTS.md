# AGENTS.md — RAVI INFO MISIJA

## Namen projekta

RAVI INFO MISIJA je interaktivna spletna igra za informativni dan Srednje šole Ravne.
Obiskovalec skozi 8 računalniških laboratorijev obnovi RAVI-ja. Projekt je produkcijska aplikacija,
ne več prototip.

Javni naslov:
- https://inforavi.srednjasolaravne.si/

Produkcijska pot na strežniku:
- /opt/inforavi

## Git potek dela

- `main` je stabilna veja.
- `dev` je razvojna osnova.
- Za večje spremembe ustvari svojo vejo iz `dev`, npr. `codex/<kratek-opis>`.
- Ne potiskaj večjih funkcionalnih sprememb neposredno v `main`.
- Pred zaključkom naloge pokaži, kaj si spremenil, kaj si preveril in morebitna tveganja.
- Ne spreminjaj nepovezanih delov projekta samo zaradi refaktoriranja.

## Struktura

- `index.html` — vsi glavni zasloni in markup igre.
- `css/style.css` — celoten vizualni sistem in postavitve.
- `js/app.js` — logika vseh 8 sob, timerji, reset, rezultat, leaderboard in testna orodja.
- `assets/` — slike, RAVI grafika, zvoki in favicon.
- `backend/main.py` — FastAPI API za leaderboard in pošiljanje PDF diplome.
- `backend/requirements.txt` — Python odvisnosti.
- `deploy/` — referenčne systemd/Nginx konfiguracije.

## Pomembna funkcionalna pravila

### Igra

Igra ima 8 sob:
1. Strojna in programska oprema
2. Osnove programiranja
3. Spletne aplikacije
4. Upravljanje s podatki
5. Računalniške komunikacije in omrežja
6. Varnost in zaščita v informatiki
7. Programiranje aplikacij
8. Umetna inteligenca

Ne spreminjaj vsebinske logike nalog brez izrecne zahteve.

### Timerji

- Čas sobe začne teči šele po pritisku ZAČNI.
- Med restart overlayem mora biti timer ustavljen.
- Restart sobe ne sme izničiti že porabljenega časa.
- Končni čas je vsota 8 časov sob.

### Reset

Nova igra mora vse sobe vrniti v natančno začetno stanje:
- start overlay viden,
- restart gumbi skriti,
- lokalni poskusi in namigi resetirani,
- timerji resetirani,
- komentarji RAVI-ja resetirani,
- stanje 8. sobe resetirano.

### Soba 2

Samodejna pomoč:
- 1. napaka: opozorilo
- 2. napaka: prvi namig
- 3. napaka: močnejši namig
- 4. napaka: dodatni namig
- 5. napaka: priprava rešitve

### Soba 6

- Prvih 5 varnostnih sporočil se naključno premeša.
- Sporočilo Microsoft z domeno `mikrosoft.com` mora biti VEDNO šesto/zadnje.

### Testna orodja

Testna vrstica je namenoma prisotna v produkcijski kodi, vendar privzeto skrita.
Odpre/skrije se s 5 hitrimi kliki v zgornji levi kot.
Ne odstrani tega mehanizma brez izrecne zahteve.

## Leaderboard in diploma

Frontend uporablja poti:
- `/inforavi/api/leaderboard`
- `/inforavi/api/leaderboard/certificate`

Backend:
- FastAPI na `127.0.0.1:8011`
- SQLite produkcijska baza: `/opt/inforavi/data/leaderboard.db`
- systemd servis: `ravi-info-leaderboard.service`

E-pošta se uporablja samo za pošiljanje diplome in se NE shranjuje v SQLite.

Validacija rezultata:
- točno 8 časov sob,
- vsak čas najmanj 100 ms,
- posamezna soba največ 30 min,
- skupni čas se od vsote sob lahko razlikuje največ za 25 ms,
- skupni čas mora biti od 8 sekund do 2 ur, vključno z mejama.

Nikoli ne zapisuj SMTP gesel, tokenov ali drugih skrivnosti v repozitorij.
SMTP nastavitve pridejo iz environment spremenljivk systemd servisa.

## Diploma

Diploma je landscape A4 PDF.
Uporablja:
- uradni logo: `assets/images/Logo.png`
- končni RAVI: `assets/ravi/ravi-9.webp`
- ReportLab + Pillow

Vizualno je diploma že potrjena. Ne spreminjaj njenega dizajna brez izrecne zahteve.

## Lokalno preverjanje

Namesti backend odvisnosti:

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt
```

Osnovno preverjanje Python backenda:

```bash
python -m py_compile backend/main.py
```

Za lokalni backend uporabi začasno bazo, nikoli produkcijske:

```bash
LEADERBOARD_DB=/tmp/ravi-info-leaderboard.db uvicorn backend.main:app --host 127.0.0.1 --port 8011
```

Za lokalni frontend z enakima javnima API potema uporabi `python devserver.py`.
Strežnik posluša na `127.0.0.1:3000`, uporabi začasno bazo in onemogoči SMTP.

Pri preverjanju UI upoštevaj predvsem:
- 1366×768
- 1920×1080
- 100 % browser zoom

## Pred zaključkom spremembe

Vedno preveri vsaj:
1. da ni JavaScript sintaktičnih napak,
2. `python -m py_compile backend/main.py`, če je bil backend spremenjen,
3. da leaderboard poti ostanejo združljive s frontend klici,
4. da nova igra/reset ne pušča stanja prejšnje igre,
5. da sprememba ne razbije neposrednega produkcijskega naslova na `/`.

Če avtomatiziranega testa za funkcijo ni, to jasno napiši v zaključku.
