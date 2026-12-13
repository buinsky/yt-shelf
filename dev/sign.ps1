# Подписать расширение на addons.mozilla.org «для себя» (unlisted) и положить .xpi в dist\.
# Ключи — в переменных среды WEB_EXT_API_KEY / WEB_EXT_API_SECRET (setx), в проект их не класть.
# Каждая подпись — новый номер version в src\manifest.json: AMO не принимает тот же номер дважды.
# Запуск: pwsh dev\sign.ps1 [-Channel unlisted|listed]
param([ValidateSet('unlisted', 'listed')][string]$Channel = 'unlisted')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# setx пишет в переменные пользователя, а уже запущенные программы их не видят — читаем оттуда же
foreach ($n in 'WEB_EXT_API_KEY', 'WEB_EXT_API_SECRET') {
  $v = [Environment]::GetEnvironmentVariable($n, 'Process')
  if (-not $v) { $v = [Environment]::GetEnvironmentVariable($n, 'User') }
  if (-not $v) { throw "Нет переменной среды $n. Ключи: https://addons.mozilla.org/developers/addon/api/key/ → setx $n `"…`"" }
  [Environment]::SetEnvironmentVariable($n, $v, 'Process')
}

$version = (Get-Content src\manifest.json -Raw | ConvertFrom-Json).version
Write-Host "Версия $version, канал $Channel"

node dev\check-i18n.mjs
if ($LASTEXITCODE) { throw 'Не хватает текстов в _locales' }
npx --yes web-ext lint --source-dir src
if ($LASTEXITCODE) { throw 'web-ext lint нашёл ошибки' }

# web-ext сам берёт ключи из WEB_EXT_API_KEY / WEB_EXT_API_SECRET; ждём одобрения до 15 минут.
# listed — страница в каталоге: описание, категория, лицензия — из dev\amo-metadata.json (см. docs\amo-страница.md)
$extra = @()
if ($Channel -eq 'listed') {
  if (-not (Test-Path dev\amo-metadata.json)) { throw 'Для listed нужен dev\amo-metadata.json (см. docs\amo-страница.md)' }
  $extra = @('--amo-metadata', 'dev\amo-metadata.json')
}
npx --yes web-ext sign --source-dir src --channel $Channel --artifacts-dir dist --approval-timeout 900000 @extra
if ($LASTEXITCODE) { throw 'Подпись не удалась' }
# web-ext называет файл по хэшу id — переименовать в yt-shelf-<версия>.xpi
$xpi = Get-ChildItem dist\*.xpi | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$name = "yt-shelf-$version.xpi"
if ($xpi.Name -ne $name) { Move-Item $xpi.FullName (Join-Path $xpi.DirectoryName $name) -Force; $xpi = Get-Item (Join-Path $xpi.DirectoryName $name) }
Write-Host "Готово: $($xpi.FullName)"
