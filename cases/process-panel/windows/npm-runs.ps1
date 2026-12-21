$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$currentSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$items = @(
    Get-CimInstance -ClassName Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -like '*npm-cli.js*' } |
        ForEach-Object {
            try {
                $owner = Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid
                if ($owner.ReturnValue -eq 0 -and $owner.Sid -eq $currentSid -and $_.CreationDate) {
                    [PSCustomObject]@{
                        pid = [int]$_.ProcessId
                        startedAt = $_.CreationDate.ToUniversalTime().ToString('o')
                        commandLine = $_.CommandLine
                    }
                }
            } catch {
                # A process may have exited before its owner could be read.
            }
        }
)
ConvertTo-Json -InputObject $items -Compress
