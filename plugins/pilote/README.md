# Pilote pour Windows

Hey Claude inclut déjà Pilote. Pour l’installer séparément dans Claude Code, exécuter la commande suivante.

```
/plugin install pilote --marketplace sousou34game/hey-claude
```

Utilise `/pilote` pour voir son état, `/pilote off` pour le désactiver et `/pilote on` pour le réactiver. Pendant une prise de main, appuie sur **Échap** pour l’interrompre.

Pilote peut lire l’écran, cliquer et saisir du texte. Les images et les textes nécessaires à la tâche peuvent être transmis aux modèles Claude. Ferme les fenêtres sensibles et surveille les actions importantes. La reconnaissance des boutons et la détection des doublons restent imparfaites.

## Fonctionnement

- Dans Hey Claude, la tâche complète passe par `faire`. Les six outils de détail se chargent à la demande. Hors de la barre, ils restent directement disponibles.
- Mini confie les gestes à Sonnet. Il peut demander de l’aide à Opus. Ces appels consomment des tokens supplémentaires.
- Si l’image, la fenêtre et le cadrage restent identiques, Mini peut réutiliser une image du même fil pendant moins de 30 secondes. L’image suivante est transmise en entier.
- Le diagnostic local `~/.claude/pilote/faire-dernier.json` contient les durées, les compteurs d’images et la consommation signalée par les modèles pour la dernière tâche terminée. Les fichiers de capture et d’affichage de Pilote peuvent contenir des données personnelles.

## Exécution rapide dans la version 2.5.1

La préparation du processus Sonnet démarre pendant la première capture. Les formulaires peuvent regrouper les lectures de plusieurs champs. Les saisies restent ordonnées. Pilote relit les valeurs et vérifie que le bouton est toujours à sa place avant de valider.

Pour une tâche qui attend un texte précis, Mini peut reprendre dès son apparition. Il vérifie ensuite l’image. Pour une suite connue de gestes réversibles, Claude peut utiliser l’outil enchainer.

Pour relever une valeur dans une fenêtre déjà active, demande par exemple « Lis la valeur de la ligne Référence dans la fenêtre active, sans cliquer ». Avec le paramètre lecture de faire, Windows lit le texte localement et retourne la ligne au Claude de la conversation. Cette lecture ne lance aucun sous-agent. Les huit derniers repères au maximum restent en mémoire, utilisables pendant deux minutes dans le même fil. Ils contiennent le libellé, une identification de fenêtre et la position verticale. La valeur est relue à chaque demande. Si le libellé se déplace, Pilote peut élargir la recherche à la fenêtre complète. Les commandes /clear et /pilote off vident les repères.

Cette fonction suppose un libellé unique. L’OCR peut confondre des caractères ou manquer un doublon hors de la zone. Vérifie les valeurs importantes dans l’application d’origine.
