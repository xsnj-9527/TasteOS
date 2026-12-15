param([int]$AppProcess, [string]$OutputPath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class TestDialog {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr value, string text);
}
'@
$element = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
$processFilter = [System.Windows.Automation.PropertyCondition]::new($element::ProcessIdProperty, $AppProcess)
$windowFilter = [System.Windows.Automation.PropertyCondition]::new($element::ClassNameProperty, '#32770')
$filter = [System.Windows.Automation.AndCondition]::new($processFilter,$windowFilter)
function Get-DialogControl([string]$AutomationId, [string]$Class) {
    $query = [System.Windows.Automation.PropertyCondition]::new($element::AutomationIdProperty, $AutomationId)
    $kind = [System.Windows.Automation.PropertyCondition]::new($element::ClassNameProperty, $Class)
    return $dialog.FindFirst($scope::Descendants, [System.Windows.Automation.AndCondition]::new($query,$kind))
}
for ($i=0; $i -lt 60; $i++) {
    $windows = $element::RootElement.FindAll($scope::Children, $processFilter)
    foreach ($window in $windows) {
        $dialog = $window.FindFirst($scope::Subtree, $filter)
        if ($dialog) { break }
    }
    if ($dialog -and (Get-DialogControl '2' 'Button')) {
        foreach ($id in @('1148','1001','1152')) {
            $edit = Get-DialogControl $id 'Edit'
            if ($edit) { break }
        }
        if ($edit) { break }
    }
    Start-Sleep -Milliseconds 150
}
if (!$dialog) {
    foreach ($window in $windows) { Write-Output $window.Current.ClassName }
    throw 'No native dialog in test process'
}
$button = '2'
if ($OutputPath) {
    if (!$edit.Current.NativeWindowHandle) { throw 'File name control not found' }
    [void][TestDialog]::SendMessage($edit.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $OutputPath)
    $button = '1'
}
$target = Get-DialogControl $button 'Button'
Write-Output $target.Current.Name
if (!$target.Current.NativeWindowHandle) { throw 'Button not found' }
[void][TestDialog]::SendMessage($target.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, $null)
Start-Sleep -Milliseconds 500
