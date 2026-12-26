using Oes.WindowsAgent.Services;

// Used by the Windows smoke runner to supply a harmless background process with a fixture name.
if (args.Contains("--hold"))
{
    await Task.Delay(Timeout.Infinite);
    return;
}

var cases = new (string Name, bool Visible, bool IgnoreBrowser, bool WarnRemote)[]
{
    ("chrome", false, true, false),
    ("CHROME", false, true, false),
    ("chrome", true, false, false), // Also applies to minimized visible windows.
    ("ultraviewer_service", false, false, true),
    ("UltraViewer_Desktop", false, false, true),
    ("ultraviewer", false, false, true),
    ("ultraviewer", true, false, false),
    ("anydesk", false, false, true),
    ("anydesk", true, false, false),
    ("teamviewer_service", false, false, true),
    ("parsecd", false, false, true),
    ("msedge", false, true, false),
    ("msedge", true, false, false),
    ("not-chrome", false, false, false)
};
foreach (var c in cases)
{
    if (ProcessPresencePolicy.IsBackgroundBrowser(c.Name, c.Visible) != c.IgnoreBrowser
        || (c.WarnRemote || c.Name is "anydesk" or "ultraviewer") &&
            ProcessPresencePolicy.IsBackgroundRemoteTool(c.Visible) != c.WarnRemote)
        throw new Exception($"Unexpected policy for {c.Name}, visible={c.Visible}");
}
Console.WriteLine($"PASS {cases.Length} process classification cases");
foreach (var state in new object?[] { null, 0, 2, 4, 8, 0x10000004, "1" })
    if (ProcessPresencePolicy.IsActiveCapture(state)) throw new Exception("Inactive input counted");
if (!ProcessPresencePolicy.IsActiveCapture(1) || !ProcessPresencePolicy.IsActiveCapture(0x10000001))
    throw new Exception("Active input skipped");
