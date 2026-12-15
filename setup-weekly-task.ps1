param(
    [string]$TaskName = "DownloadsOrganizer_Monthly",
    [string]$DaysOfMonth = "",
    [string]$Time = "",
    [switch]$Remove
)

$ErrorActionPreference = "Stop"

$projectPath = $PSScriptRoot
if (-not $projectPath) { $projectPath = (Get-Location).Path }

$scriptPath = Join-Path $projectPath "main.js"
$configPath = Join-Path $projectPath "config.json"

$config = $null
if (Test-Path $configPath) {
    try {
        $config = Get-Content $configPath -Raw | ConvertFrom-Json
    } catch {
        Write-Warning "Could not read config.json; using default schedule values."
    }
}

if (-not $DaysOfMonth) {
    if ($config -and $config.scheduleDays) {
        $DaysOfMonth = ($config.scheduleDays -join ",")
    } else {
        $DaysOfMonth = "7,15,22,30"
    }
}

if (-not $Time) {
    if ($config -and $config.scheduleAt) {
        $Time = $config.scheduleAt
    } else {
        $Time = "09:00"
    }
}

Write-Host ""
Write-Host "===================================================" -ForegroundColor Cyan
Write-Host "   Downloads Organizer - Scheduled Task Setup" -ForegroundColor Cyan
Write-Host "===================================================" -ForegroundColor Cyan
Write-Host ""

if ($Remove) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "Removed scheduled task: $TaskName" -ForegroundColor Green
    } else {
        Write-Host "Scheduled task not found: $TaskName" -ForegroundColor Yellow
    }
    exit 0
}

$dayValues = @($DaysOfMonth -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" })
if ($dayValues.Count -eq 0) {
    throw "No days were provided. Use -DaysOfMonth 7,15,22,30."
}

foreach ($day in $dayValues) {
    $number = 0
    if (-not [int]::TryParse($day, [ref]$number) -or $number -lt 1 -or $number -gt 31) {
        throw "Invalid day '$day'. Days must be between 1 and 31."
    }
}

if ($Time -notmatch '^([01]?\d|2[0-3]):[0-5]\d$') {
    throw "Invalid time '$Time'. Use 24-hour HH:MM, for example 09:00."
}

$nodePath = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodePath) {
    Write-Host "Node.js was not found. Install it from https://nodejs.org" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $scriptPath)) {
    throw "main.js was not found at $scriptPath"
}

$days = $dayValues -join ","
$dayXml = ($dayValues | ForEach-Object { "                    <Day>$_</Day>" }) -join "`r`n"
$escapedNodePath = [System.Security.SecurityElement]::Escape($nodePath)
$escapedScriptPath = [System.Security.SecurityElement]::Escape("`"$scriptPath`"")
$escapedProjectPath = [System.Security.SecurityElement]::Escape($projectPath)
$currentUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$escapedDescription = [System.Security.SecurityElement]::Escape(
    "Organizes Downloads on day(s) $days at $Time."
)

Write-Host "Project:  $projectPath" -ForegroundColor Gray
Write-Host "Task:     $TaskName" -ForegroundColor Gray
Write-Host "Schedule: monthly on day(s) $days at $Time" -ForegroundColor Gray
Write-Host ""

$taskXml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>$escapedDescription</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>2020-01-01T${Time}:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByMonth>
        <DaysOfMonth>
$dayXml
        </DaysOfMonth>
        <Months>
          <January />
          <February />
          <March />
          <April />
          <May />
          <June />
          <July />
          <August />
          <September />
          <October />
          <November />
          <December />
        </Months>
      </ScheduleByMonth>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$currentUserSid</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT2H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>$escapedNodePath</Command>
      <Arguments>$escapedScriptPath</Arguments>
      <WorkingDirectory>$escapedProjectPath</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
"@

Write-Host "Creating scheduled task..." -ForegroundColor Yellow
try {
    Register-ScheduledTask -TaskName $TaskName -Xml $taskXml -Force -ErrorAction Stop | Out-Null
} catch {
    throw "Failed to register the scheduled task: $($_.Exception.Message)"
}

$taskInfo = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
if ($taskInfo) {
    Write-Host "Next run: $($taskInfo.NextRunTime)" -ForegroundColor Green
}

$legacy = Get-ScheduledTask -TaskName "DownloadsOrganizer_Weekly" -ErrorAction SilentlyContinue
if ($legacy) {
    Write-Host ""
    Write-Host "Note: the legacy task 'DownloadsOrganizer_Weekly' still exists." -ForegroundColor Yellow
    Write-Host "Remove it with: Unregister-ScheduledTask -TaskName 'DownloadsOrganizer_Weekly' -Confirm:`$false" -ForegroundColor Gray
}

Write-Host ""
Write-Host "Scheduled task created successfully." -ForegroundColor Green
Write-Host ""
Write-Host "Run it now:" -ForegroundColor Yellow
Write-Host "  Start-ScheduledTask -TaskName `"$TaskName`"" -ForegroundColor Gray
Write-Host "Check it:" -ForegroundColor Yellow
Write-Host "  Get-ScheduledTaskInfo -TaskName `"$TaskName`"" -ForegroundColor Gray
Write-Host "Remove it:" -ForegroundColor Yellow
Write-Host "  powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Remove" -ForegroundColor Gray
Write-Host ""
