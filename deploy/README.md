# Produkcijska namestitev

Produkcijski checkout je `/opt/inforavi` na veji `dev`. Nginx streže
`https://inforavi.srednjasolaravne.si/`, Uvicorn pa posluša na `127.0.0.1:8011`.
Postopek zaženi na produkcijskem strežniku kot uporabnik z dostopom do Git checkouta
in s pravico `sudo`. Potrebuješ Bash, Python 3 z modulom `venv`, SQLite CLI,
Nginx in systemd. Med menjavo konfiguracije uporabi vzdrževalno okno.

## Baza in varnostna kopija

Servisni uporabnik mora imeti pravico prehoda do `/opt/inforavi/data`, pisanja
v ta imenik ter branja in pisanja baze in obstoječih spremljevalnih datotek
`-wal`, `-shm` ali `-journal`. Priporočena dovoljenja so `0700` za imenik
in `0600` za datoteke baze, z lastništvom servisnega uporabnika. `UMask=0077`
zaščiti novo ustvarjene datoteke. Če Nginx in API tečeta pod istim uporabnikom,
ju dovoljenja imenika na ravni datotečnega sistema ne ločijo. Javni dostop
prepreči spodnja Nginx allowlista. Za ločitev procesov uporabi namenski račun
za API v ločenem vzdrževalnem posegu.

```bash
set -euo pipefail
cd /opt/inforavi
UNIT=ravi-info-leaderboard.service
DB=/opt/inforavi/data/leaderboard.db
SERVICE_USER=$(systemctl show "$UNIT" -p User --value)
test -n "$SERVICE_USER" && test "$SERVICE_USER" != root
sudo test -s "$DB"
sudo stat -c '%A %U:%G %n' "$(dirname "$DB")" "$DB"
sudo -u "$SERVICE_USER" test -x "$(dirname "$DB")"
sudo -u "$SERVICE_USER" test -w "$(dirname "$DB")"
sudo -u "$SERVICE_USER" test -r "$DB"
sudo -u "$SERVICE_USER" test -w "$DB"

CHECKPOINT=$(sudo mktemp -d /var/backups/ravi-inforavi.XXXXXXXX)
sudo sh -c 'umask 077; exec sqlite3 -readonly "$1" ".timeout 5000" ".backup $2"' \
  sh "$DB" "$CHECKPOINT/leaderboard.db"
test "$(sudo sqlite3 -readonly "$CHECKPOINT/leaderboard.db" 'PRAGMA integrity_check;')" = ok
printf 'Checkpoint: %s\n' "$CHECKPOINT"
```

Če preverjanje dovoljenj odpove, pred namestitvijo preveri lastništvo imenika,
baze in spremljevalnih datotek. Ob morebitnem popravku pravic naj bo servis
ustavljen. Pri novi, prazni namestitvi ustvari imenik s
`sudo install -d -o "$SERVICE_USER" -g "$(id -gn "$SERVICE_USER")" -m 0700 /opt/inforavi/data`.
Na obstoječi namestitvi ne ustvarjaj nove baze. Za varnostno kopijo med obratovanjem
uporabi SQLite `.backup`, ki zajame tudi potrjene zapise v WAL. Kopiraj preverjeno
varnostno kopijo v zaščiteno shrambo in zanjo uporabi pravila hrambe organizacije.

## Posodobitev izdaje

Nadaljuj v isti Bash seji. V `VHOST` vnesi dejansko datoteko z aktivnim HTTPS
`server` blokom. Uporabi razrešeno pot, če je aktivna datoteka simbolna povezava.
Pred namestitvijo preveri, da drugi bloki ali vključene datoteke na nobenem
virtualnem strežniku ne objavljajo checkouta ali baze prek druge poti.

```bash
read -r -p 'Pot do aktivne datoteke HTTPS vhosta: ' VHOST
VHOST=$(readlink -f "$VHOST")
sudo test -f "$VHOST"
DROPIN=/etc/systemd/system/ravi-info-leaderboard.service.d/99-ravi-release.conf
sudo cp -p "$VHOST" "$CHECKPOINT/vhost.conf"
printf '%s\n' "$VHOST" | sudo tee "$CHECKPOINT/vhost-path" >/dev/null
if sudo test -f "$DROPIN"; then
  sudo cp -p "$DROPIN" "$CHECKPOINT/release.conf"
fi
systemctl show "$UNIT" -p FragmentPath -p DropInPaths

test "$(git branch --show-current)" = dev
git diff --quiet
git diff --cached --quiet
PREVIOUS=$(git rev-parse HEAD)
printf '%s\n' "$PREVIOUS" | sudo tee "$CHECKPOINT/previous-commit" >/dev/null
git fetch origin dev
git merge --ff-only --no-overwrite-ignore FETCH_HEAD
RELEASE=$(git rev-parse HEAD)
sudo install -m 0600 deploy/smoke_test.py "$CHECKPOINT/smoke_test.py"

sudo install -d -m 0755 /etc/nginx/snippets
sudo install -m 0644 deploy/nginx-leaderboard.conf "/etc/nginx/snippets/ravi-public-$RELEASE.conf"
printf 'include /etc/nginx/snippets/ravi-public-%s.conf;\n' "$RELEASE"
sudoedit "$VHOST"
```

V obstoječem HTTPS `server` bloku ohrani `listen`, `server_name`, TLS in nastavitve
certifikata. Odstrani prejšnje aplikacijske `location` bloke, `root` in morebitni
fallback za napake ali SPA. Na njihovo mesto vstavi izpisano vrstico `include`.
Preveri tudi podedovane preusmeritve napak. Fragment dovoljuje izrecno navedene
statične datoteke in dve API poti. Za novo javno datoteko posodobi fragment,
lokalni strežnik in smoke test. Nginx naj vidi MIME tabelo iz konfiguracije `http`.

```bash
sudo nginx -t
sudo systemctl reload nginx

# Nova izdaja dobi svoj venv. Prejšnji venv ostane na voljo za rollback.
mkdir -p /opt/inforavi/.venvs
VENV=$(mktemp -d "/opt/inforavi/.venvs/$RELEASE.XXXXXXXX")
chmod 0755 "$VENV"
python3 -m venv "$VENV"
"$VENV/bin/python" -m pip install -r backend/requirements.txt
"$VENV/bin/python" -m pip check
"$VENV/bin/python" -m py_compile backend/main.py
sudo -u "$SERVICE_USER" test -x "$VENV/bin/uvicorn"

sudo install -d -m 0755 "$(dirname "$DROPIN")"
sudo tee "$DROPIN" >/dev/null <<UNIT_CONFIG
[Service]
UMask=0077
ExecStart=
ExecStart=$VENV/bin/uvicorn backend.main:app --host 127.0.0.1 --port 8011 --proxy-headers --forwarded-allow-ips=127.0.0.1
UNIT_CONFIG
sudo systemctl daemon-reload
sudo systemctl restart "$UNIT"
sudo systemctl is-active --quiet "$UNIT"
curl --fail --silent --show-error --retry 5 --retry-connrefused http://127.0.0.1:8011/health
python3 deploy/smoke_test.py https://inforavi.srednjasolaravne.si
```

Osnovna enota v repozitoriju je primer za novo namestitev. Pri obstoječi
namestitvi zgornji drop-in spremeni le zagonski ukaz in umask. Ohrani obstoječe
SMTP in `RAVI_CERTIFICATE_*` nastavitve ter preveri vrstni red morebitnih drugih
drop-in datotek, ki določajo `ExecStart`. Za spremembe nastavitev uporabi
`sudo systemctl edit ravi-info-leaderboard.service`. Obstoječe skrivnosti naj
ostanejo v obstoječem varnem viru. Če se uporablja `EnvironmentFile=`, naj bo
datoteka zunaj checkouta, v lasti root in z dovoljenji `0600`. Po spremembi
enote ali drop-ina izvedi `sudo systemctl daemon-reload` in ponovno zaženi servis.
Smoke test uporablja samo GET in ne zapiše rezultata ali pošlje diplome.

## Povrnitev izdaje

Uporabi pot do kontrolne točke, izpisano med namestitvijo. Najprej umakni
promet, če je potrebno vzdrževalno okno.
Povrnitev preklopi kodo in zagonski ukaz. **Baza ostane na mestu**, da se ohranijo
tudi rezultati, vpisani po posodobitvi.

```bash
set -euo pipefail
cd /opt/inforavi
UNIT=ravi-info-leaderboard.service
DROPIN=/etc/systemd/system/ravi-info-leaderboard.service.d/99-ravi-release.conf
read -r -p 'Pot do kontrolne točke: ' CHECKPOINT
VHOST=$(sudo cat "$CHECKPOINT/vhost-path")
PREVIOUS=$(sudo cat "$CHECKPOINT/previous-commit")
git diff --quiet
git diff --cached --quiet
git switch --detach --no-overwrite-ignore "$PREVIOUS"
if sudo test -f "$CHECKPOINT/release.conf"; then
  sudo cp -p "$CHECKPOINT/release.conf" "$DROPIN"
else
  sudo rm -f "$DROPIN"
fi
sudo systemctl daemon-reload
sudo systemctl restart "$UNIT"
sudo systemctl is-active --quiet "$UNIT"
curl --fail --silent --show-error --retry 5 --retry-connrefused http://127.0.0.1:8011/health
```

Ohrani novo Nginx allowlisto, če je združljiva s prejšnjo izdajo. Če je vzrok
napake v Nginx konfiguraciji in moraš obnoviti prejšnji vhost, javni promet
najprej preusmeri v vzdrževalni način. Nato izvedi:

```bash
sudo cp -p "$CHECKPOINT/vhost.conf" "$VHOST"
sudo nginx -t
sudo systemctl reload nginx
```

Pred ponovnim odprtjem dostopa za druge uporabnike zaženi smoke test iz
kontrolne točke in omogoči dostop le preizkusnemu odjemalcu:

```bash
sudo cat "$CHECKPOINT/smoke_test.py" | python3 - https://inforavi.srednjasolaravne.si
```

Naslednjo namestitev začni s preklopom nazaj na `dev`
v vzdrževalnem oknu. Ob okvari baze naj skrbnik preveri kopijo na ločeni poti
in uskladi povrnitev podatkov. Običajen rollback ne obnavlja kopije v živo.
