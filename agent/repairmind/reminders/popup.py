"""The pop-up on the computer itself, so a reminder is seen with the browser closed or behind other windows.

Windows only: it is shown through Windows' own notifications with the PowerShell that comes with Windows, so nothing is
installed. The reminder's words travel in environment variables and are never part of the command.
"""

from __future__ import annotations

import logging
import os
import re
import subprocess
import sys

log = logging.getLogger("repairmind.reminders")

# Windows only shows notifications from an app it knows; its own PowerShell is always known.
SCRIPT = r"""
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
function Esc($s) { [System.Security.SecurityElement]::Escape($s) }
$t = Esc $env:RMX_POP_TITLE; $b = Esc $env:RMX_POP_BODY; $u = Esc $env:RMX_POP_URL
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml("<toast scenario='reminder' activationType='protocol' launch='$u'><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual><actions><action content='Open RepairMind' activationType='protocol' arguments='$u'/><action content='Close' activationType='system' arguments='dismiss'/></actions><audio src='ms-winsoundevent:Notification.Reminder'/></toast>")
$n = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe')
$set = try { "$($n.Setting)" } catch { '' }  # empty until Windows has shown a first pop-up from this app
if ($set -like 'Disabled*') { [Console]::Error.Write("notifications are off in Windows settings ($set)"); exit 3 }
$n.Show((New-Object Windows.UI.Notifications.ToastNotification $x))
"""

# whether pop-ups work here; a failure is remembered so the page can say so instead of promising them
problem = ""


def available() -> bool:
    return sys.platform == "win32" and os.getenv("RMX_REMINDER_POPUPS", "1").strip() != "0"


def page_url() -> str:
    first = os.getenv("RMX_ALLOWED_ORIGINS", "http://localhost:5173").split(",")[0].strip().rstrip("/")
    return (first if re.match(r"https?://", first) else "http://localhost:5173") + "/#reminders"


def show(title: str, body: str) -> bool:
    global problem
    if not available():
        return False
    clean = [re.sub(r"[\x00-\x1f\x7f\ufffe\uffff]", " ", s)[:300] for s in (title, body)]
    env = {**os.environ, "RMX_POP_TITLE": clean[0], "RMX_POP_BODY": clean[1], "RMX_POP_URL": page_url()}
    try:
        r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", SCRIPT], env=env,
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        problem = "" if r.returncode == 0 else (r.stderr.strip()[:300] or f"error {r.returncode}")
    except (OSError, subprocess.SubprocessError) as e:
        problem = str(e)[:300]
    if problem:
        log.warning("the reminder pop-up didn't show: %s", problem)
    return not problem
