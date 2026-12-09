<# :
@echo off
rem ============================================================================================================
rem  BACK UP THE SERVER'S DATA TO GITHUB, BRANCH db-backup. The application keeps running. Log: logs\backup.log
rem  Nothing in the project folder changes and no branch is switched. The script creates db-backup the first time.
rem  The GitHub repository MUST BE PRIVATE: the databases hold password hashes and faculty and student records.
rem
rem  RECOVERY after a crash:
rem    git clone -b master <repository address> C:\IT-Newsletter_automation
rem    cd C:\IT-Newsletter_automation
rem    git fetch origin db-backup
rem    git restore --source=origin/db-backup --worktree --overlay -- .
rem    python -m venv venv
rem    venv\Scripts\python.exe -m pip install -r requirements.txt
rem    mkdir logs
rem    then create .env again (copy .env.example; it holds passwords, so it is not backed up) and start start_app.bat.
rem  For an older backup, put its commit id in place of origin/db-backup (see: git log origin/db-backup).
rem ============================================================================================================
set "IT_ROOT=%~dp0"
set "IT_SELF=%~f0"
rem all on one line: Windows has read it even if an update replaces this file meanwhile
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression (Get-Content -LiteralPath $env:IT_SELF -Raw)" & call exit /b %%errorlevel%%
#>
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $env:IT_ROOT
$root = (Get-Location).Path
$env:GIT_TERMINAL_PROMPT = '0'                       # a scheduled run fails instead of waiting for a password
$py = Join-Path $root 'venv\Scripts\python.exe'
$branch = 'db-backup'
$databases = 'database/master_system.db', 'database/newsletter_system.db'
$others = 'config/form_mappings.json', 'config/section_categories.json', 'config/section_layouts.json', 'config/front_matter.json', 'output/uploads'
New-Item -ItemType Directory -Force (Join-Path $root 'logs') | Out-Null

function Log($text) {
    $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $text"
    Write-Host $line
    Add-Content -LiteralPath (Join-Path $root 'logs\backup.log') -Value $line
}
function Git-Run {
    $ErrorActionPreference = 'Continue'              # git writes ordinary messages to the error stream
    $out = & git @args 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed: $($out -join ' ')" }
    $out | Where-Object { $_ -notlike 'warning:*' }
}
# a complete, checked copy of a database, safe while the application is writing to it
function Copy-Database($from, $to) {
    $code = @'
import sqlite3, sys
s = sqlite3.connect(sys.argv[1], timeout=60)
d = sqlite3.connect(sys.argv[2])
s.backup(d)
d.execute("PRAGMA journal_mode = DELETE")
ok = d.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
d.close()
s.close()
sys.exit(0 if ok else 1)
'@
    $code | & $py - $from $to
    if ($LASTEXITCODE -ne 0) { throw "Could not copy $from" }
}

$work = Join-Path $env:TEMP ('itm-backup-' + [guid]::NewGuid().ToString('N'))
$code = 0
try {
    New-Item -ItemType Directory -Force $work | Out-Null
    foreach ($f in $databases) {
        if (-not (Test-Path -LiteralPath $f)) { throw "$f was not found." }
        Copy-Database $f (Join-Path $work (Split-Path $f -Leaf))
    }
    $env:GIT_INDEX_FILE = Join-Path $work 'index'    # a separate, empty list of files: the project's own is never touched
    foreach ($f in $databases) {
        $id = Git-Run hash-object -w --no-filters (Join-Path $work (Split-Path $f -Leaf))
        Git-Run update-index --add --cacheinfo "100644,$id,$f" | Out-Null
    }
    foreach ($f in $others) { if (Test-Path -LiteralPath $f) { Git-Run add -f -- $f | Out-Null } }
    $tree = Git-Run write-tree
    $parent = $null
    if (Git-Run ls-remote origin "refs/heads/$branch") {
        Git-Run fetch origin $branch | Out-Null
        $parent = Git-Run rev-parse FETCH_HEAD
    }
    if ($parent -and (Git-Run rev-parse "$parent^{tree}") -eq $tree) {
        Log 'Nothing has changed since the last backup.'
    }
    else {
        foreach ($who in 'AUTHOR', 'COMMITTER') {    # works even when no Git name is set for the task's account
            Set-Item "env:GIT_${who}_NAME" 'IT Matrix server'
            Set-Item "env:GIT_${who}_EMAIL" 'server@it-matrix.invalid'
        }
        $message = "Database backup $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
        $commit = if ($parent) { Git-Run commit-tree $tree -p $parent -m $message } else { Git-Run commit-tree $tree -m $message }
        Git-Run push origin "${commit}:refs/heads/$branch" | Out-Null
        Log "SUCCESS: backed up to branch $branch."
    }
}
catch {
    Log "FAILED: $($_.Exception.Message)"
    $code = 1
}
finally {
    Remove-Item Env:GIT_INDEX_FILE -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue     # it held copies of the data
}
exit $code
