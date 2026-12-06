<#
.SYNOPSIS
  Builds the signed release APK of The Small Driver.

.DESCRIPTION
  - Copies the repository to a short folder (BuildDir), because native Android builds on
    Windows fail on long paths. node_modules, build output and any key file there are kept.
  - Asks for the key password with a hidden prompt. The password and the key path are given
    only to the Gradle process, never to this PowerShell session or to a file.
  - Prints the APK path, its SHA-256 and the SHA-256 of the signing certificate, and refuses
    an APK signed with a debug key.
  Nothing is uploaded or published.
#>
[CmdletBinding()]
param(
    [string]$KeyPath = (Join-Path $env:USERPROFILE 'TheSmallDriverKeys\the-small-driver-release.jks'),
    [string]$Alias = 'the-small-driver',
    # The HTTPS address of the store server, for example https://your-server.example.
    [string]$BaseUrl,
    [string]$BuildDir = 'C:\Temp\tsd',
    # Only for a key whose password differs from the keystore password (not one made by new-signing-key.ps1).
    [switch]$SeparateKeyPassword
)

$ErrorActionPreference = 'Stop'

function Stop-Build([string]$Message) {
    Write-Host $Message -ForegroundColor Red
    exit 1
}

function ConvertFrom-HiddenText([Security.SecureString]$Secure) {
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

# Runs a program in a child process. The given variables are set on that process only, so a
# password never enters this session's environment. Output goes to this console.
function Invoke-Child([string]$CommandLine, [string]$WorkingDirectory, [hashtable]$Environment) {
    $start = New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName = $env:ComSpec
    $start.Arguments = "/d /c `"$CommandLine`""
    $start.WorkingDirectory = $WorkingDirectory
    $start.UseShellExecute = $false
    foreach ($name in $Environment.Keys) { $start.EnvironmentVariables[$name] = $Environment[$name] }
    $child = [Diagnostics.Process]::Start($start)
    foreach ($name in @($Environment.Keys)) { $start.EnvironmentVariables.Remove($name) }
    $child.WaitForExit()
    return $child.ExitCode
}

$repo = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path -LiteralPath $KeyPath -PathType Leaf)) {
    Stop-Build "Δεν βρέθηκε το κλειδί στο $KeyPath. Φτιάξτε το πρώτα με το scripts\new-signing-key.ps1."
}
if (-not $BaseUrl) {
    Stop-Build 'Δώστε τη διεύθυνση του διακομιστή, για παράδειγμα: -BaseUrl https://your-server.example'
}
$uri = $null
if (-not [Uri]::TryCreate($BaseUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne 'https') {
    Stop-Build "Η διεύθυνση του διακομιστή πρέπει να ξεκινά με https:// ($BaseUrl)."
}
$keytool = $null
if ($env:JAVA_HOME -and (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\keytool.exe'))) {
    $keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
} elseif (Get-Command keytool -ErrorAction SilentlyContinue) {
    $keytool = (Get-Command keytool).Source
}
if (-not $keytool) { Stop-Build 'Δεν βρέθηκε το keytool. Χρειάζεται JDK 17.' }
foreach ($tool in 'node', 'npm') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Build "Δεν βρέθηκε το $tool." }
}

# The Android SDK: ANDROID_HOME, then ANDROID_SDK_ROOT, then android\local.properties, then the
# Android Studio default. It is passed to Gradle, which does not look in the default folder itself.
$sdk = $env:ANDROID_HOME
if (-not $sdk) { $sdk = $env:ANDROID_SDK_ROOT }
$localProperties = Join-Path $repo 'android\local.properties'
if (-not $sdk -and (Test-Path -LiteralPath $localProperties)) {
    $line = Get-Content -LiteralPath $localProperties | Where-Object { $_ -match '^sdk\.dir=' } | Select-Object -First 1
    if ($line) { $sdk = ($line -replace '^sdk\.dir=', '') -replace '\\:', ':' -replace '\\\\', '\' }
}
if (-not $sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not (Test-Path -LiteralPath (Join-Path $sdk 'build-tools'))) {
    Stop-Build "Δεν βρέθηκαν τα εργαλεία του Android στο $sdk. Ορίστε το ANDROID_HOME."
}

$commit = 'άγνωστος'
$dirty = $null
if (Get-Command git -ErrorAction SilentlyContinue) {
    # Windows PowerShell turns a redirected native stderr into errors, so stderr is left alone here.
    $ErrorActionPreference = 'Continue'
    $commit = (& git -C $repo rev-parse --short HEAD)
    $dirty = (& git -C $repo status --porcelain)
    $ErrorActionPreference = 'Stop'
}
if ($dirty) {
    Write-Host 'Προσοχή: υπάρχουν αλλαγές που δεν έχουν αποθηκευτεί στο git· η εφαρμογή θα τις περιέχει.' -ForegroundColor Yellow
}

Write-Host ''
$storeSecure = Read-Host 'Κωδικός του κλειδιού' -AsSecureString
$keySecure = if ($SeparateKeyPassword) { Read-Host 'Κωδικός του ίδιου του κλειδιού (alias)' -AsSecureString } else { $storeSecure }

Write-Host '1/5 Έλεγχος του κωδικού ...'
# keytool reads the password from a variable of its own process (-storepass:env), never from the command line.
$listed = Invoke-Child "`"$keytool`" -list -keystore `"$KeyPath`" -alias $Alias -storepass:env THE_SMALL_DRIVER_KEYSTORE_PASSWORD > nul" $repo @{
    THE_SMALL_DRIVER_KEYSTORE_PASSWORD = ConvertFrom-HiddenText $storeSecure
}
if ($listed -ne 0) { Stop-Build 'Ο κωδικός δεν ταιριάζει με το κλειδί, ή το κλειδί δεν έχει το όνομα the-small-driver.' }

Write-Host "2/5 Αντιγραφή του κώδικα στο $BuildDir ..."
New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
# /XD and /XF keep these out of the copy and also keep them from being deleted in BuildDir.
& robocopy $repo $BuildDir /MIR /XD node_modules .git build .gradle .cxx .kotlin /XF *.jks *.keystore *.p12 local.properties /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Stop-Build "Η αντιγραφή απέτυχε (robocopy $LASTEXITCODE)." }

Write-Host '3/5 Εγκατάσταση των πακέτων (npm ci) ...'
Push-Location $BuildDir
try {
    & npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { Stop-Build 'Το npm ci απέτυχε.' }
} finally {
    Pop-Location
}

Write-Host '4/5 Χτίσιμο της εφαρμογής (μπορεί να πάρει μερικά λεπτά) ...'
$gradlew = Join-Path $BuildDir 'android\gradlew.bat'
$built = Invoke-Child "`"$gradlew`" assembleRelease --no-daemon -PDISPATCH_BASE_URL=$BaseUrl" (Join-Path $BuildDir 'android') @{
    ANDROID_HOME = $sdk
    THE_SMALL_DRIVER_KEYSTORE = $KeyPath
    THE_SMALL_DRIVER_KEY_ALIAS = $Alias
    THE_SMALL_DRIVER_KEYSTORE_PASSWORD = ConvertFrom-HiddenText $storeSecure
    THE_SMALL_DRIVER_KEY_PASSWORD = ConvertFrom-HiddenText $keySecure
}
if ($built -ne 0) { Stop-Build "Το χτίσιμο απέτυχε (κωδικός $built). Δείτε τα μηνύματα παραπάνω." }

Write-Host '5/5 Έλεγχος της υπογραφής ...'
$apk = Join-Path $BuildDir 'android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path -LiteralPath $apk)) { Stop-Build "Δεν βρέθηκε το APK στο $apk." }

$apksigner = Get-ChildItem -Path (Join-Path $sdk 'build-tools') -Filter apksigner.bat -Recurse -ErrorAction SilentlyContinue |
    Sort-Object { [version]($_.Directory.Name -replace '[^0-9.].*$', '') } -Descending |
    Select-Object -First 1
if (-not $apksigner) { Stop-Build "Δεν βρέθηκε το apksigner στο $sdk\build-tools· η υπογραφή δεν ελέγχθηκε." }

$certificates = & $apksigner.FullName verify --print-certs $apk
if ($LASTEXITCODE -ne 0) { Stop-Build 'Ο έλεγχος της υπογραφής απέτυχε.' }
if ($certificates -match 'Android Debug') { Stop-Build 'Το APK είναι υπογεγραμμένο με κλειδί δοκιμών. Δεν πρέπει να δοθεί.' }
$fingerprint = ($certificates | Where-Object { $_ -match 'certificate SHA-256 digest' } | Select-Object -First 1) -replace '^.*digest:\s*', ''
$apkHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $apk).Hash.ToLowerInvariant()

Write-Host ''
Write-Host 'Έτοιμο. Τίποτα δεν ανέβηκε.' -ForegroundColor Green
Write-Host "APK:                         $apk"
Write-Host "SHA-256 του APK:             $apkHash"
Write-Host "SHA-256 του πιστοποιητικού:  $fingerprint"
Write-Host "Κώδικας (git):               $commit$(if ($dirty) { ' + αλλαγές χωρίς αποθήκευση' })"
Write-Host "Διακομιστής:                 $BaseUrl"
