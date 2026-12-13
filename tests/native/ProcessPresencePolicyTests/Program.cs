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
    ("anydesk", false, false, false), // Other remote tools retain their existing policy.
    ("msedge", false, false, false),
    ("not-chrome", false, false, false)
};
foreach (var c in cases)
{
    if (ProcessPresencePolicy.IsBackgroundBrowser(c.Name, c.Visible) != c.IgnoreBrowser
        || ProcessPresencePolicy.IsBackgroundRemoteTool(c.Name, c.Visible) != c.WarnRemote)
        throw new Exception($"Unexpected policy for {c.Name}, visible={c.Visible}");
}
Console.WriteLine($"PASS {cases.Length} process classification cases");
