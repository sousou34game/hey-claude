# Hey Claude

Claude Code au clavier **et à la voix**, sur Windows, en un raccourci.

Adresse officielle : **https://github.com/sousou34game/hey-claude** (d'autres projets GitHub portent le même nom, sans lien avec celui-ci).

- **Ctrl + Espace** : une petite barre apparaît en bas de l'écran. Écris, ou clique sur « Parler ».
- **Modèle Claude** — le menu de la barre propose Auto, Haiku, Sonnet et Opus. Par défaut, Auto choisit localement selon la demande et les pièces jointes. Par exemple, il privilégie Haiku pour une question courte, Sonnet pour une action et Opus pour du code. Un choix manuel reste enregistré sur ce PC pour le profil actif. Si tu changes de modèle pendant une réponse, le choix prend effet à la prochaine demande indépendante.
- **Plein écran** : tout le reste devient flou, la conversation est à gauche, et à droite tu vois ce que Claude regarde, où il en est et les fichiers qu'il a créés.
- **Tout ce qu'il fait, en direct** : les commandes qu'il lance et ce qu'elles répondent, le code qui s'écrit, les recherches. Chaque ligne se rouvre d'un clic, même après.
- **Ses essais en vidéo** : quand Claude teste un jeu, un mod, un site ou une appli, tu regardes l'essai en direct, puis le film dans sa réponse, avec les touches, les clics et ce qu'il en disait. Les temps morts sont coupés. Rien ne quitte ton PC, et ça se coupe dans les réglages.
- **Plusieurs conversations en même temps** (Ctrl + T, quatre au plus) : côte à côte en plein écran, en onglets sinon. Chacune a son Claude et avance de son côté.
- **Uniquement à la voix, si tu veux** : dis « Hey Claude » (à activer dans les réglages), parle normalement, Claude répond **à voix haute** avec une voix naturelle (le son est fabriqué par le serveur de Hey Claude : le texte lu y passe, il n’y est pas enregistré). Tu peux lui couper la parole.
- Quand Claude utilise la souris, la barre se fait toute petite et **Mini**, un petit soleil, montre où il clique et dit ce qu'il fait. Une seule conversation tient la souris à la fois, et **Échap arrête tout**.
- Une **icône presque invisible** (10 % d'opacité, réglable) peut rester à l'écran ; elle s'éclaire quand Claude travaille.
- Glisse un fichier dans la barre, ou colle une image (Ctrl + V) : il est joint à ta demande.
- Depuis le téléphone : la web app mobile pilote Hey Claude à distance.
- Livrée avec deux plugins Claude Code :
  - **Économe** est désactivé par défaut. Les profils qui l’ont activé explicitement conservent leur choix. Vérifie son état avec `/eco`, active-le avec `/eco on` ou coupe-le avec `/eco off`. Ouvre une nouvelle conversation pour repartir sans le contexte déjà envoyé.
  - **Pilote** peut voir le bureau et utiliser la souris et le clavier. Dans la barre, six de ses sept outils se chargent à la demande. Appuie sur Échap pour interrompre une tâche. Utilise `/pilote off` pour arrêter Pilote et `/pilote on` pour le réactiver.
- Le bouton **Compte** change de profil dans la barre et laisse la connexion de VS Code intacte. Les historiques sont séparés au départ.
- Avec **Compte → Réunir mes conversations**, tu regroupes les fils existants dans un historique commun à tous les profils de Hey Claude sur ce PC, y compris les futurs comptes. Les anciens fichiers restent en place. Les conversations sont aussi accessibles depuis le téléphone associé. Active ce partage uniquement pour des comptes dont tu veux réunir le contenu.
- Tu peux alors changer de profil pendant une réponse sans perdre tes onglets, tes pièces jointes ou ton brouillon. Le premier compte termine son travail. Pour préparer le prochain message sur le nouveau compte, clique sur **À suivre**. Tu peux annuler cet envoi avant son départ.
- Un changement de compte ne transfère aucun identifiant de connexion. Lors de la première demande dans le fil repris sur un autre compte, Hey Claude y joint un extrait des derniers échanges visibles, limité à huit échanges et environ 10 000 caractères. Ce contexte peut consommer des tokens. Les captures et les journaux d’outils ne sont pas joints automatiquement.

## Installation

Télécharge le fichier **.exe** de la [dernière version](https://github.com/sousou34game/hey-claude/releases/latest) et lance-le. C'est tout.

Ou, dans PowerShell (sert aussi à forcer une mise à jour) :

```powershell
$r = irm https://api.github.com/repos/sousou34game/hey-claude/releases/latest
$f = "$env:TEMP\hey-claude-setup.exe"
iwr ($r.assets | ? name -like *.exe | select -First 1).browser_download_url -OutFile $f -UseBasicParsing
Start-Process $f
```

Au premier démarrage :

1. si Claude Code n'est pas sur le PC, Hey Claude l'installe tout seul (installeur officiel, **pas besoin de VS Code**) ;
2. une carte « Connecte ton compte Claude » apparaît : un clic, la page de connexion Claude s'ouvre dans ton navigateur (Chrome…), tu te connectes, tu cliques sur « Autoriser », et c'est prêt ;
3. les plugins **Économe** et **Pilote** sont intégrés à la barre, et Hey Claude se lance avec Windows.

La version 2 remplace l'ancienne version Electron : ses réglages, son historique et le code du téléphone sont gardés.

## Mises à jour

Hey Claude se met à jour tout seul : il cherche au démarrage puis toutes les 30 minutes, et installe quand il n'est pas utilisé. Les deux plugins intégrés suivent la version de Hey Claude. La barre évite de les charger deux fois si Claude Code les connaît déjà. Les installations existantes des catalogues de Hey Claude restent prises en charge.

En cas de doute, le journal est dans `%APPDATA%\claude-barre\barre.log`.

Plugins seuls, sans l'app (pas de mise à jour automatique garantie dans ce cas) :

```
claude plugin marketplace add sousou34game/hey-claude
claude plugin install econome@claude-barre
claude plugin install pilote@claude-barre
```

## Développement (version 2, Rust + Tauri, dossier `rust/`)

```
cd rust
cargo tauri dev        # ou : npx @tauri-apps/cli@2 dev
cargo tauri build      # installeur dans rust/target/release/bundle/nsis/
cargo test             # essais du code
```

Les sources livrées sont dans `plugins/`. Le script `scripts/sync-plugins.ps1` sert uniquement à importer une copie de développement et refuse les versions plus anciennes. Depuis la racine, lancer les tests de Pilote avec Node 24 et Windows PowerShell.

```powershell
node --test tests/pilote.mjs
.\tests\pilote-natif.ps1
```

Les tests utilisent un bureau fictif. La mesure locale de Pilote sépare les tokens d’entrée, de cache et de sortie. Une mesure incomplète est signalée. Ces chiffres ne prédisent ni le quota ni le prix d’une tâche.

L'ancienne version Electron (main.js, distant.js) reste à la racine pour référence.
