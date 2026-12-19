# CSE363 AWS launcher for Windows.
#
# Double-click START-AWS.cmd in the project root. The launcher:
#   1. picks up fresh Learner Lab credentials from your clipboard if needed
#   2. starts cse363-server if it is stopped and waits for it
#   3. opens the SSH rule to your current public IP /32
#   4. updates the sslip.io hostname and Caddy certificate for the new public IP
#   5. waits for the HTTP and HTTPS health checks and prints both READY links
#
# It reads credentials from the clipboard only, and stores the last copied block in
# C:\Temp\aws_env.ps1 (outside the repo) so a second run in the same lab session does
# not ask again. Nothing in this script contains an access key.

[CmdletBinding()]
param(
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$InstanceId  = 'i-084f5ccf862305fc3'
$KeyFile     = 'C:\Temp\cse363-deploy\cse363-key.pem'
$EnvPs1      = 'C:\Temp\aws_env.ps1'
$EnvSh       = 'C:\Temp\aws_env.sh'
$Region      = 'us-east-1'
$env:AWS_DEFAULT_REGION = $Region
$env:AWS_REGION = $Region
$env:AWS_PAGER = ''

function Write-Info([string]$msg) { Write-Host $msg }

function Get-AwsInvoker {
    $exe = Get-Command aws.exe -ErrorAction SilentlyContinue
    if ($exe) { return @($exe.Source) }
    $py = Get-Command python.exe -ErrorAction SilentlyContinue
    if (-not $py) { $py = Get-Command python -ErrorAction SilentlyContinue }
    if ($py) {
        $pyDir = Split-Path -Parent $py.Source
        $candidates = @(
            (Join-Path $pyDir 'Scripts\aws'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314\Scripts\aws')
        )
        foreach ($c in $candidates) {
            if (Test-Path $c) { return @($py.Source, '-X', 'utf8', $c) }
        }
    }
    throw 'AWS CLI was not found. Install awscli or check the Python Scripts folder.'
}

$script:AwsCli = Get-AwsInvoker

function Invoke-Aws {
    param([string[]]$CliArgs)
    $out = & $script:AwsCli @CliArgs 2>&1
    if ($LASTEXITCODE -ne 0) {
        $msg = ($out | Out-String).Trim()
        $shown = ($CliArgs | Select-Object -First 3) -join ' '
        throw "aws $shown failed: $msg"
    }
    return (($out | Out-String).Trim())
}

function Parse-CredsFromText {
    param([string]$Text)
    if (-not $Text) { return $null }
    $ak = [regex]::Match($Text, 'aws_access_key_id\s*[=:]\s*"?([A-Z0-9]{16,})"?')
    $sk = [regex]::Match($Text, 'aws_secret_access_key\s*[=:]\s*"?([A-Za-z0-9/+=]{30,})"?')
    $st = [regex]::Match($Text, 'aws_session_token\s*[=:]\s*"?([A-Za-z0-9/+=._-]{50,})"?')
    if ($ak.Success -and $sk.Success -and $st.Success) {
        return @{
            AccessKey    = $ak.Groups[1].Value
            SecretKey    = $sk.Groups[1].Value
            SessionToken = $st.Groups[1].Value
        }
    }
    return $null
}

function Set-AwsCreds {
    param($Creds)
    $env:AWS_ACCESS_KEY_ID     = $Creds.AccessKey
    $env:AWS_SECRET_ACCESS_KEY = $Creds.SecretKey
    $env:AWS_SESSION_TOKEN     = $Creds.SessionToken
}

function Test-Creds {
    try {
        $account = Invoke-Aws -CliArgs @('sts', 'get-caller-identity', '--query', 'Account', '--output', 'text')
        return ($account -match '^\d{12}$')
    } catch {
        return $false
    }
}

function Save-AwsCreds {
    param($Creds)
    if (-not (Test-Path 'C:\Temp')) { New-Item -ItemType Directory -Path 'C:\Temp' -Force | Out-Null }
    $ps = @"
`$env:AWS_ACCESS_KEY_ID = "$($Creds.AccessKey)"
`$env:AWS_SECRET_ACCESS_KEY = "$($Creds.SecretKey)"
`$env:AWS_SESSION_TOKEN = "$($Creds.SessionToken)"
`$env:AWS_DEFAULT_REGION = "$Region"
`$env:AWS_REGION = "$Region"
`$env:AWS_PAGER = ""
"@
    Set-Content -Path $EnvPs1 -Value $ps -Encoding ASCII
    $sh = @"
export AWS_ACCESS_KEY_ID=$($Creds.AccessKey)
export AWS_SECRET_ACCESS_KEY=$($Creds.SecretKey)
export AWS_SESSION_TOKEN=$($Creds.SessionToken)
export AWS_REGION="$Region" AWS_DEFAULT_REGION="$Region" AWS_PAGER=""
"@
    Set-Content -Path $EnvSh -Value $sh -Encoding ASCII
}

function Get-CurrentPublicIp {
    foreach ($url in @('http://checkip.amazonaws.com', 'https://api.ipify.org', 'http://ifconfig.me/ip')) {
        try {
            $r = Invoke-RestMethod -Uri $url -TimeoutSec 8 -ErrorAction Stop
            $candidate = ("$r").Trim()
            if ($candidate -match '^\d{1,3}(\.\d{1,3}){3}$') { return $candidate }
        } catch { }
    }
    return $null
}

function Update-SshRule {
    param([string]$SgId, [string]$MyIp)
    if (-not $MyIp -or -not $SgId) { return }
    $target = "$MyIp/32"
    $json = Invoke-Aws -CliArgs @('ec2', 'describe-security-groups', '--group-ids', $SgId, '--output', 'json')
    $sg = ($json | ConvertFrom-Json).SecurityGroups[0]
    $old = @()
    $hasTarget = $false
    foreach ($p in $sg.IpPermissions) {
        if ($p.IpProtocol -eq 'tcp' -and $p.FromPort -eq 22 -and $p.ToPort -eq 22) {
            foreach ($r in $p.IpRanges) {
                if ($r.CidrIp -eq $target) { $hasTarget = $true } else { $old += $r.CidrIp }
            }
        }
    }
    if (-not $hasTarget) {
        $perm = '[{"IpProtocol":"tcp","FromPort":22,"ToPort":22,"IpRanges":[{"CidrIp":"' + $target + '","Description":"Owner current public IP"}]}]'
        try {
            Invoke-Aws -CliArgs @('ec2', 'authorize-security-group-ingress', '--group-id', $SgId, '--ip-permissions', $perm) | Out-Null
        } catch {
            if ($_.Exception.Message -notmatch 'InvalidPermission\.Duplicate') { throw }
        }
    }
    foreach ($cidr in $old) {
        $rev = '[{"IpProtocol":"tcp","FromPort":22,"ToPort":22,"IpRanges":[{"CidrIp":"' + $cidr + '"}]}]'
        try {
            Invoke-Aws -CliArgs @('ec2', 'revoke-security-group-ingress', '--group-id', $SgId, '--ip-permissions', $rev) | Out-Null
        } catch {
            Write-Info "Could not remove old SSH rule $cidr : $($_.Exception.Message)"
        }
    }
    Write-Info "SSH access allowed only from $target"
}

function Sync-HttpsOnEc2 {
    param([string]$PubIp, [string]$HostName)
    $sshExe = Get-Command ssh.exe -ErrorAction SilentlyContinue
    if (-not $sshExe) { $sshExe = Get-Command ssh -ErrorAction SilentlyContinue }
    $scpExe = Get-Command scp.exe -ErrorAction SilentlyContinue
    if (-not $scpExe) { $scpExe = Get-Command scp -ErrorAction SilentlyContinue }
    if (-not $sshExe) { Write-Info 'OpenSSH client was not found. Skipping HTTPS hostname sync.'; return }
    if (-not (Test-Path $KeyFile)) { Write-Info "SSH key not found at $KeyFile. Skipping HTTPS hostname sync."; return }

    $sshOpts = @('-i', $KeyFile, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15')
    $remote = "ubuntu@$PubIp"

    $ready = $false
    for ($i = 0; $i -lt 24; $i++) {
        $probe = & $sshExe.Source @sshOpts $remote 'echo SSH_OK' 2>&1
        if ($LASTEXITCODE -eq 0 -and (($probe | Out-String) -match 'SSH_OK')) { $ready = $true; break }
        Start-Sleep -Seconds 5
    }
    if (-not $ready) { Write-Info 'SSH is not reachable yet. Skipping HTTPS hostname sync.'; return }

    $appDir  = '/home/ubuntu/campus-lost-found'
    $syncSh  = Join-Path $ProjectRoot 'extras\https\cse363-https-sync.sh'
    $syncSvc = Join-Path $ProjectRoot 'extras\https\cse363-https-sync.service'

    # Install a small systemd unit so future starts from the AWS console also refresh
    # the sslip.io hostname and Caddy certificate automatically at boot.
    if ($scpExe -and (Test-Path $syncSh) -and (Test-Path $syncSvc)) {
        $scpOpts = @('-i', $KeyFile, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'BatchMode=yes')
        & $scpExe.Source @scpOpts $syncSh ($remote + ':/tmp/cse363-https-sync.sh') 2>&1 | Out-Null
        & $scpExe.Source @scpOpts $syncSvc ($remote + ':/tmp/cse363-https-sync.service') 2>&1 | Out-Null
        $install = 'sudo install -m 755 /tmp/cse363-https-sync.sh /usr/local/bin/cse363-https-sync && sudo install -m 644 /tmp/cse363-https-sync.service /etc/systemd/system/cse363-https-sync.service && sudo systemctl daemon-reload && sudo systemctl enable cse363-https-sync.service >/dev/null 2>&1; true'
        & $sshExe.Source @sshOpts $remote $install 2>&1 | Out-Null
    }

    $cmd = "cd $appDir && bash scripts/ec2-sync-https-address.sh $HostName"
    $syncOut = & $sshExe.Source @sshOpts $remote $cmd 2>&1
    $syncText = ($syncOut | Out-String).Trim()
    if ($syncText) { Write-Info "HTTPS sync: $syncText" }
}

function Test-HealthUrl {
    param([string]$Url)
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 6 -ErrorAction Stop
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

try {
    Write-Host ''
    Write-Host 'CSE363 Campus Lost & Found - AWS launcher'
    Write-Host '--------------------------------------------'

    # 1. Credentials: clipboard first, then the last saved block, then ask the user.
    $creds = $null
    $clip = Get-Clipboard -Raw -ErrorAction SilentlyContinue
    $fromClip = Parse-CredsFromText $clip
    if ($fromClip) {
        Set-AwsCreds $fromClip
        if (Test-Creds) {
            $creds = $fromClip
            Save-AwsCreds $creds
            Write-Info 'Using fresh AWS credentials from the clipboard.'
        }
    }
    if (-not $creds -and (Test-Path $EnvPs1)) {
        try {
            . $EnvPs1
            if (Test-Creds) {
                $creds = @{ AccessKey = $env:AWS_ACCESS_KEY_ID; SecretKey = $env:AWS_SECRET_ACCESS_KEY; SessionToken = $env:AWS_SESSION_TOKEN }
                Write-Info 'Using the saved Learner Lab credentials (still valid).'
            }
        } catch { }
    }
    while (-not $creds) {
        Write-Host ''
        Write-Host 'Learner Lab credentials are missing or expired.'
        Write-Host '1. In the Learner Lab page open AWS Details, then AWS CLI, then Show.'
        Write-Host '2. Copy the whole credentials block (aws_access_key_id, aws_secret_access_key, aws_session_token).'
        Write-Host '3. Come back to this window and press Enter. The launcher reads it from your clipboard.'
        Read-Host 'Press Enter after copying' | Out-Null
        $clip = Get-Clipboard -Raw -ErrorAction SilentlyContinue
        $c = Parse-CredsFromText $clip
        if (-not $c) { Write-Info 'No AWS credentials found on the clipboard. Try again.'; continue }
        Set-AwsCreds $c
        if (Test-Creds) {
            $creds = $c
            Save-AwsCreds $c
            Write-Info 'Credentials accepted.'
        } else {
            Write-Info 'AWS rejected those credentials (expired?). Copy a fresh block and try again.'
        }
    }

    # 2. Instance state.
    $state = Invoke-Aws -CliArgs @('ec2', 'describe-instances', '--instance-ids', $InstanceId, '--query', 'Reservations[0].Instances[0].State.Name', '--output', 'text')
    $state = $state.Trim().Trim('"')
    Write-Info "EC2 instance state: $state"
    if ($state -eq 'stopping') {
        Write-Info 'Waiting for the previous stop to finish...'
        Invoke-Aws -CliArgs @('ec2', 'wait', 'instance-stopped', '--instance-ids', $InstanceId) | Out-Null
        $state = 'stopped'
    }
    if ($state -eq 'stopped') {
        Write-Info "Starting EC2 instance $InstanceId ..."
        Invoke-Aws -CliArgs @('ec2', 'start-instances', '--instance-ids', $InstanceId, '--output', 'text') | Out-Null
        $state = 'pending'
    }
    if ($state -ne 'running') {
        Write-Info 'Waiting for the instance to be running and pass status checks...'
        Invoke-Aws -CliArgs @('ec2', 'wait', 'instance-running', '--instance-ids', $InstanceId) | Out-Null
        Invoke-Aws -CliArgs @('ec2', 'wait', 'instance-status-ok', '--instance-ids', $InstanceId) | Out-Null
    }

    $info = Invoke-Aws -CliArgs @('ec2', 'describe-instances', '--instance-ids', $InstanceId, '--query', 'Reservations[0].Instances[0].[PublicIpAddress,SecurityGroups[0].GroupId]', '--output', 'text')
    $parts = ($info -split '\s+')
    $pubIp = $parts[0]
    $sgId  = $parts[1]
    if (-not $pubIp -or $pubIp -eq 'None') { throw 'The EC2 instance does not have a public IPv4 address yet.' }
    $hostName = ($pubIp -replace '\.', '-') + '.sslip.io'

    # 3. Restrict SSH to the current public IP.
    $myIp = Get-CurrentPublicIp
    if ($myIp) {
        Write-Info "Your public IP: $myIp"
        try { Update-SshRule -SgId $sgId -MyIp $myIp } catch { Write-Info "Could not update the SSH rule: $($_.Exception.Message)" }
    } else {
        Write-Info 'Could not detect your public IP. Leaving the SSH rule unchanged.'
    }

    # 4. Update the HTTPS hostname and Caddy certificate for the new IP.
    Write-Info "Syncing HTTPS hostname $hostName on the instance..."
    try { Sync-HttpsOnEc2 -PubIp $pubIp -HostName $hostName } catch { Write-Info "HTTPS sync warning: $($_.Exception.Message)" }

    # 5. Wait for both health endpoints.
    $httpUrl  = "http://$pubIp"
    $httpsUrl = "https://$hostName"
    Write-Info "Waiting for $httpUrl and $httpsUrl ..."
    $httpOk = $false
    $httpsOk = $false
    for ($i = 0; $i -lt 45; $i++) {
        if (-not $httpOk)  { $httpOk  = Test-HealthUrl "$httpUrl/api/health" }
        if (-not $httpsOk) { $httpsOk = Test-HealthUrl "$httpsUrl/api/health" }
        if ($httpOk -and $httpsOk) { break }
        Start-Sleep -Seconds 3
    }

    Write-Host ''
    if ($httpOk) { Write-Host "READY  $httpUrl" -ForegroundColor Green } else { Write-Host "NOT READY  $httpUrl  (health check failed)" -ForegroundColor Red }
    if ($httpsOk) { Write-Host "READY  $httpsUrl" -ForegroundColor Green } else { Write-Host "NOT READY  $httpsUrl  (certificate or Caddy not ready yet, try again in a minute)" -ForegroundColor Yellow }

    if (-not $NoBrowser) {
        if ($httpsOk) { Start-Process $httpsUrl | Out-Null }
        elseif ($httpOk) { Start-Process $httpUrl | Out-Null }
    }

    if (-not ($httpOk -and $httpsOk)) { exit 1 }
    exit 0
} catch {
    Write-Host ''
    Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
