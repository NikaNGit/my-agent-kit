param([int]$RunId, [string]$StartedAt, [switch]$Force)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

function Complete-Stop($Code, $Message) {
    @{ code = $Code; message = $Message } | ConvertTo-Json -Compress | Write-Output
    exit 0
}

try {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $all = @(Get-CimInstance Win32_Process)
    $root = $all | Where-Object { $_.ProcessId -eq $RunId }
    if (!$root -or !$root.CreationDate -or
        $root.CreationDate.ToUniversalTime().ToString('o') -ne $StartedAt -or
        $root.Name -ne 'node.exe' -or $root.CommandLine -notmatch 'npm-cli\.js' -or
        $root.CommandLine -notmatch '\b(run|run-script)\s+dev\b') {
        Complete-Stop 'failed' 'Запуск завершился или его принадлежность изменилась.'
    }
    $queue = New-Object 'System.Collections.Generic.Queue[object]'
    $members = New-Object 'System.Collections.Generic.List[object]'
    $seen = New-Object 'System.Collections.Generic.HashSet[int]'
    $queue.Enqueue($root)
    while ($queue.Count -gt 0) {
        $parent = $queue.Dequeue()
        if (!$parent.CreationDate -or !$seen.Add([int]$parent.ProcessId)) { continue }
        $owner = Invoke-CimMethod -InputObject $parent -MethodName GetOwnerSid
        if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) {
            Complete-Stop 'failed' 'Не удалось подтвердить владельца процесса.'
        }
        $members.Add($parent)
        foreach ($child in $all) {
            if ($child.ParentProcessId -eq $parent.ProcessId -and $child.CreationDate -and
                $child.CreationDate -ge $parent.CreationDate) { $queue.Enqueue($child) }
        }
    }
    $members.Reverse()
    foreach ($member in $members) {
        $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($member.ProcessId)"
        if (!$current) { continue }
        if ($current.CreationDate -ne $member.CreationDate) {
            Complete-Stop 'failed' 'PID уже принадлежит другому процессу.'
        }
        $owner = Invoke-CimMethod -InputObject $current -MethodName GetOwnerSid
        if ($owner.ReturnValue -ne 0 -or $owner.Sid -ne $sid) {
            Complete-Stop 'failed' 'Не удалось подтвердить владельца процесса.'
        }
        # Native stderr is captured so the caller can show the Windows reason.
        $previousPreference = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        if ($Force) { $output = & taskkill.exe /PID $member.ProcessId /F 2>&1 }
        else { $output = & taskkill.exe /PID $member.ProcessId 2>&1 }
        $exitCode = $LASTEXITCODE
        $ErrorActionPreference = $previousPreference
        if ($exitCode -ne 0) {
            $detail = ($output | ForEach-Object { $_.ToString() }) -join ' '
            if (!$Force -and $detail -match '/F\b') {
                Complete-Stop 'force-required' 'Windows требует принудительного завершения процесса с /F.'
            }
            Complete-Stop 'failed' "Windows не завершила процесс $($member.ProcessId). $detail"
        }
    }
    Start-Sleep -Milliseconds 500
    foreach ($member in $members) {
        $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($member.ProcessId)"
        if ($current -and $current.CreationDate -eq $member.CreationDate) {
            Complete-Stop 'failed' 'Не удалось подтвердить завершение всех процессов запуска.'
        }
    }
    Complete-Stop 'stopped' 'Запуск остановлен.'
} catch {
    Complete-Stop 'failed' "Не удалось остановить запуск. $($_.Exception.Message)"
}
