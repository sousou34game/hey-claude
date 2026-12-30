# Hey Claude

Claude Code au clavier **et à la voix**, sur Windows, en un raccourci.

Adresse officielle : **https://github.com/sousou34game/hey-claude** (d'autres projets GitHub portent le même nom, sans lien avec celui-ci).

- **Ctrl + Espace** : une petite barre apparaît en bas de l'écran. Écris, ou clique sur « Parler ».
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
  - **econome** : économise les tokens (cartes du code, choix automatique du modèle et de l'effort, compaction) ;
  - **pilote** : Claude peut voir l'écran et utiliser la souris et le clavier (pour l'arrêter : Échap, ou la souris dans le coin haut-gauche).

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
3. les plugins **econome** et **pilote** s'installent, et Hey Claude se lance avec Windows.

La version 2 remplace l'ancienne version Electron : ses réglages, son historique et le code du téléphone sont gardés.

## Mises à jour

Hey Claude se met à jour tout seul : il cherche au démarrage puis toutes les 30 minutes, et installe quand il n'est pas utilisé. Les plugins **econome** et **pilote** suivent, y compris ceux installés avant Hey Claude depuis une archive (catalogue `mes-plugins`) : ils sont remplacés, réglages gardés.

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

`powershell -File scripts/sync-plugins.ps1` recopie les plugins depuis ~/.claude/mes-plugins.
L'ancienne version Electron (main.js, distant.js) reste à la racine pour référence.
