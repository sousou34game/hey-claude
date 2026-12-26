# Hey Claude

Claude Code au clavier **et à la voix**, sur Windows, en un raccourci.

Adresse officielle : **https://github.com/sousou34game/hey-claude** (d'autres projets GitHub portent le même nom, sans lien avec celui-ci).

- **Ctrl + Espace** : un logo Claude animé et une barre de saisie apparaissent en bas de l'écran.
- Claude répond **à voix haute** avec une voix naturelle (voix neuronales Microsoft Edge, rien à installer), et le texte s'affiche en fondu, au rythme de la voix.
- Glisse un fichier dans la barre, ou colle une image (Ctrl + V) : il est joint à ta demande.
- Barre fermée pendant que Claude travaille ? Une notification arrive quand il a fini (clic = la barre se rouvre).
- Le bouton 🧠 montre son raisonnement et ses actions en direct.
- Depuis le téléphone : la web app mobile pilote Hey Claude à distance.
- Livrée avec deux plugins Claude Code :
  - **econome** : économise les tokens (cartes du code, choix automatique du modèle et de l'effort, compaction) ;
  - **pilote** : Claude peut voir l'écran et utiliser la souris et le clavier (arrêt d'urgence : souris dans le coin haut-gauche).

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
cargo test             # jeton de la voix, etc.
```

`powershell -File scripts/sync-plugins.ps1` recopie les plugins depuis ~/.claude/mes-plugins.
L'ancienne version Electron (main.js, distant.js) reste à la racine pour référence.
