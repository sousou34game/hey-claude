# Copie les plugins econome et pilote de ~/.claude/mes-plugins vers ce dépôt (import facultatif).
$src = Join-Path $env:USERPROFILE '.claude\mes-plugins'
$dst = Join-Path $PSScriptRoot '..\plugins'
# Empêcher une ancienne copie de développement de remplacer les plugins
# intégrés. Les sources de référence de Hey Claude sont dans plugins/.
foreach ($nom in 'econome', 'pilote') {
  $ici = Join-Path $dst "$nom\.claude-plugin\plugin.json"
  $import = Join-Path $src "$nom\.claude-plugin\plugin.json"
  if (!(Test-Path -LiteralPath $import) -or ([version](Get-Content -LiteralPath $import -Raw | ConvertFrom-Json).version -lt [version](Get-Content -LiteralPath $ici -Raw | ConvertFrom-Json).version)) {
    throw "Copie externe de $nom absente ou obsolète. Utiliser les sources dans plugins/."
  }
}
# l'atelier générique d'econome (scripts réutilisables) voyage avec le plugin ; chemins perso → {{HOME}}
$outils = Join-Path $env:USERPROFILE '.claude\econome\outils'
$atelier = Join-Path $src 'econome\atelier'
New-Item -ItemType Directory -Force $atelier | Out-Null
foreach ($n in 'attendre.mjs','parcours.mjs','planche.py','point-retour.mjs','relancer.mjs','sante-pc.ps1','transcripts.mjs','verif-page.mjs','verif-plugin.mjs','zoom.py','package.json') {
  if (Test-Path (Join-Path $outils $n)) { Copy-Item (Join-Path $outils $n) (Join-Path $atelier $n) -Force }
}
$home2 = $env:USERPROFILE.Replace('\', '/')
$index = (Get-Content (Join-Path $outils 'INDEX.md') -Encoding UTF8) | Where-Object { $_ -notmatch '^- larp-' } | ForEach-Object { $_.Replace($home2, '{{HOME}}') }
[IO.File]::WriteAllText((Join-Path $atelier 'INDEX.md'), (($index -join "`n") + "`n"), (New-Object Text.UTF8Encoding $false))
foreach ($p in 'econome', 'pilote') {
  $cible = Join-Path $dst $p
  if (Test-Path $cible) { Remove-Item $cible -Recurse -Force }
  Copy-Item (Join-Path $src $p) $cible -Recurse
  Get-ChildItem $cible -Recurse -Include *.exe, *.log | Remove-Item -Force
  $types = Join-Path $cible '.claude-plugin\types'
  if (Test-Path $types) { Remove-Item $types -Recurse -Force }
}
# version des plugins = version de l'app : une nouvelle release met à jour les plugins déjà installés
$version = (Get-Content (Join-Path $PSScriptRoot '..\rust\tauri.conf.json') -Raw | ConvertFrom-Json).version
foreach ($p in 'econome', 'pilote') {
  $f = Join-Path $dst "$p\.claude-plugin\plugin.json"
  $j = Get-Content $f -Raw -Encoding UTF8
  $j = $j -replace '"version":\s*"[^"]*"', ('"version": "' + $version + '"')
  [IO.File]::WriteAllText((Resolve-Path $f), $j, (New-Object Text.UTF8Encoding $false))
}
# rien de personnel dans la copie publiee (depot public) ; s'arrete si quelque chose cloche
node (Join-Path $PSScriptRoot 'nettoyer-plugins.mjs') (Resolve-Path $dst).Path $version
if ($LASTEXITCODE -ne 0) { throw 'nettoyage des plugins : echec, ne pas publier' }
Write-Host "plugins synchronisés (version $version)"
