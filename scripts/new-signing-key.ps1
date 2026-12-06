<#
.SYNOPSIS
  Creates the release signing key of The Small Driver. Run it once, by hand.

.DESCRIPTION
  keytool asks for the password itself, so the password never passes through this script.
  The key is written outside the repository. An existing key is never replaced: every update
  of the app must be signed with the same key, or Android refuses to install it.
#>
[CmdletBinding()]
param(
    [string]$KeyPath = (Join-Path $env:USERPROFILE 'TheSmallDriverKeys\the-small-driver-release.jks'),
    [string]$Alias = 'the-small-driver'
)

$ErrorActionPreference = 'Stop'

if (Test-Path -LiteralPath $KeyPath) {
    Write-Host ''
    Write-Host "Υπάρχει ήδη κλειδί στο $KeyPath." -ForegroundColor Yellow
    Write-Host 'Δεν το αντικαθιστώ: κάθε ενημέρωση της εφαρμογής πρέπει να υπογράφεται με το ίδιο κλειδί.'
    exit 1
}

$keytool = $null
if ($env:JAVA_HOME) {
    $candidate = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
    if (Test-Path -LiteralPath $candidate) { $keytool = $candidate }
}
if (-not $keytool) {
    $found = Get-Command keytool -ErrorAction SilentlyContinue
    if ($found) { $keytool = $found.Source }
}
if (-not $keytool) {
    Write-Host 'Δεν βρέθηκε το keytool. Χρειάζεται JDK 17 (το ίδιο που χτίζει την εφαρμογή).' -ForegroundColor Red
    exit 1
}

$folder = Split-Path -Parent $KeyPath
New-Item -ItemType Directory -Force -Path $folder | Out-Null

Write-Host ''
Write-Host 'Θα φτιαχτεί το κλειδί υπογραφής της εφαρμογής των διανομέων.'
Write-Host 'Θα σας ζητηθεί ένας κωδικός δύο φορές. Διαλέξτε δυνατό κωδικό και γράψτε τον κάπου ασφαλές.'
Write-Host ''

& $keytool -genkeypair -v `
    -storetype PKCS12 `
    -keystore $KeyPath `
    -alias $Alias `
    -keyalg RSA -keysize 4096 -validity 10000 `
    -dname 'CN=The Small Driver, O=The Small'
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $KeyPath)) {
    Write-Host 'Το κλειδί δεν φτιάχτηκε.' -ForegroundColor Red
    exit 1
}

Write-Host ''
Write-Host "Το κλειδί φτιάχτηκε: $KeyPath" -ForegroundColor Green
Write-Host ''
Write-Host 'ΣΗΜΑΝΤΙΚΟ: κρατήστε αντίγραφο του αρχείου και του κωδικού σε ασφαλές μέρος,' -ForegroundColor Yellow
Write-Host 'για παράδειγμα σε ένα USB στο συρτάρι και τον κωδικό σε διαχειριστή κωδικών.' -ForegroundColor Yellow
Write-Host 'Αν χαθεί, οι διανομείς δεν θα μπορούν να πάρουν ενημέρωση: θα πρέπει να σβήσουν' -ForegroundColor Yellow
Write-Host 'την εφαρμογή, να την ξαναβάλουν και να συνδεθούν από την αρχή.' -ForegroundColor Yellow
Write-Host 'Μην το ανεβάσετε ποτέ στο GitHub και μην το στείλετε σε κανέναν.' -ForegroundColor Yellow
