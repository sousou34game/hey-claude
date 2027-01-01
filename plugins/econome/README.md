# Économe 2.5.2 pour Hey Claude

Économe est désactivé par défaut, y compris dans Hey Claude. Un choix explicite reste enregistré par profil. La commande /eco affiche l’état, /eco on active le traitement et /eco off le suspend. Pour repartir sans le texte déjà présent, ouvrir une nouvelle conversation. Le choix du modèle dans Hey Claude reste celui de la barre, même quand Économe est activé.

## Quand Économe est activé

Quand un fichier JavaScript ou TypeScript est nommé, la sélection locale peut en extraire les définitions et leurs imports locaux sur deux niveaux avec Node.js et Babel. Elle ne lance aucun code du projet. Les extraits sont transmis à Claude comme données. Si les fichiers manquent ou si le projet est ambigu, les outils habituels restent disponibles.

Pour les fichiers TXT, TSV et CSV simples, une référence comme ABC-123, une liste ou une plage explicite de huit références au maximum permet de sélectionner toutes les lignes correspondantes dans trois fichiers nommés au plus. Une référence absente, des champs entre guillemets ou un dépassement du budget laissent la lecture à Claude. Un court document Markdown cité avec les exports ou le README mentionné pour une correction peut accompagner la demande.

Après /compact, Économe rappelle jusqu’à six consignes ou corrections explicites de la conversation, dans une limite de 850 caractères utiles. Pour mettre à jour une contrainte, donner le même nom, par exemple « Contrainte [zone] garder deux places » puis « Contrainte [zone] garder trois places ». Pour la retirer, écrire « Annule [zone] ». La commande /clear vide ce rappel. L’archive locale reste distincte.

Les seuils sont exprimés en caractères du contenu. Ils laissent passer les petits diagnostics et les lectures par plage. Les longs résultats des commandes vont dans le sous-dossier vestiaire du profil Économe. Ils peuvent contenir des informations privées. Le compteur de caractères écartés ne mesure ni la facture ni le quota.

La mémoire locale reste disponible. Les outils supplémentaires qui font des appels à des modèles sont optionnels dans la barre via ECONOME_EXTRAS=1. Les synthèses de mémoire par modèle sont désactivées par défaut dans la barre. Utilise /eco fond on pour les réactiver ou /eco fond off pour les suspendre. Les six dernières reprises de projets sont limitées à trois jours lors de la lecture. Le parseur @babel/parser 7.29.11 est fourni avec sa licence dans scripts/vendor.

Quand le README désigne une seule entrée de code, Économe peut indiquer les chemins de ses imports locaux directs. Pour une correction qui suit une modification du même projet, il peut rappeler les chemins relatifs du dernier tour. Il faut toujours vérifier les passages à modifier.

Après une lecture complète par Claude d’un grand tableau simple, un critère unique comme « capteur T127 » peut limiter le retour à l’en-tête et aux lignes correspondantes numérotées. Les résultats ambigus ou trop nombreux suivent la lecture habituelle. Les plages explicitement demandées restent disponibles. La commande /eco indique le nombre de tableaux ciblés et de réutilisations. Une réutilisation exige une nouvelle lecture locale strictement identique au tour précédent. Ce mécanisme reste en mémoire vive et est invalidé après /compact ou /clear.

Pour un petit module JavaScript ou TypeScript autonome, Économe peut transmettre le fichier entier dans son ordre d’origine. Les écritures au niveau du module rendent dangereux les extraits isolés. Si le module mutable est complexe, la sélection revient aux outils de Claude. Les réexports nommés suivent le symbole demandé dans la limite de deux niveaux. La comparaison de deux petits modules autonomes exige deux fichiers explicitement cités et une demande de comparaison.

Pour les projets ayant des fiches de mémoire, les contraintes des fichiers concernés passent avant le sommaire de l’historique. Une fiche qui ne tient pas dans la place disponible reste disponible pour la lecture suivante. Les détails et l’archive restent consultables via la mémoire locale.

Hey Claude peut abréger cinq notices d’outils standard de Claude Code 2.1.354. Le texte doit correspondre intégralement à la version reconnue. Une description modifiée ou provenant d’une extension reste inchangée. Les arguments, règles d’accès et outils disponibles sont préservés. Le compteur de /eco indique le nombre de notices distinctes abrégées depuis le lancement du moteur. La mémoire reste disponible tout au long de la session.

Pour comparer un module à sa règle, nommer explicitement le projet et le fichier. La demande « Dans le projet boutique, compare les règles de la mémoire avec src/prix.ts sans rien modifier. » en est un exemple. Le rapprochement automatique exige le dossier exact, un petit module lu intégralement et une seule fiche correspondante. La règle est relue depuis la mémoire locale. Une ambiguïté laisse la consultation à Claude.

Sur une petite correction limitée à un fichier, indiquer que les tests sont menés séparément évite le rappel générique de test. Les alertes et règles de projet restent disponibles. Les compteurs de caractères et de notices de /eco ne prédisent ni les économies facturées ni le quota de l’abonnement.

## Installation séparée dans Claude Code

Hey Claude inclut déjà Économe. Pour utiliser le plugin séparément dans Claude Code, exécuter la commande suivante.

```
/plugin install econome --marketplace sousou34game/hey-claude
```
