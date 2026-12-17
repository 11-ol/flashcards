using ClosedXML.Excel;

/// <summary>
/// Reads and writes flash cards and question sets in an Excel workbook.
/// Reads pick up outside edits automatically (the file can stay open in Excel).
/// Writes are serialized, back up the previous file first, and are saved atomically.
/// </summary>
public class QuestionStore
{
    public const string SheetName = "Questions";
    public const string SetsSheetName = "Sets";
    private const int KeepBackups = 30;

    private static readonly string[] Headers =
        ["Id", "Question", "Category", "Type", "Level", "Status", "Answer", "Sources", "SubmittedBy"];
    private static readonly string[] SetHeaders = ["Id", "Name", "Description", "QuestionIds"];

    private readonly string _path;
    private readonly ILogger<QuestionStore> _log;
    private readonly object _gate = new();
    private DateTime _loadedAt = DateTime.MinValue;
    private IReadOnlyList<FlashCard> _cards = [];
    private IReadOnlyList<QuestionSet> _sets = [];

    private readonly string _bundledPath;

    public QuestionStore(IConfiguration config, IHostEnvironment env, ILogger<QuestionStore> log)
    {
        _log = log;
        var configured = config["DataFile"] ?? "data/questions.xlsx";
        _path = Path.IsPathRooted(configured) ? configured : Path.Combine(env.ContentRootPath, configured);
        _bundledPath = Path.Combine(env.ContentRootPath, "data", "questions.xlsx");
        EnsureTemplate();
    }

    public string FilePath => _path;

    // ---------- reads ----------

    public IReadOnlyList<FlashCard> GetAll()
    {
        lock (_gate)
        {
            Refresh();
            return _cards;
        }
    }

    public IReadOnlyList<QuestionSet> GetSets()
    {
        lock (_gate)
        {
            Refresh();
            return _sets;
        }
    }

    private void Refresh()
    {
        var stamp = File.GetLastWriteTimeUtc(_path);
        if (stamp == _loadedAt) return;
        try
        {
            using var wb = OpenRead();
            _cards = ReadCards(wb);
            _sets = ReadSets(wb);
            _loadedAt = stamp;
        }
        catch (Exception ex)
        {
            // Keep serving the last good copy if the file is mid-save or malformed.
            _log.LogWarning(ex, "Could not read {Path}; serving previous data.", _path);
        }
    }

    private XLWorkbook OpenRead()
    {
        using var fs = new FileStream(_path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        var ms = new MemoryStream();
        fs.CopyTo(ms);
        ms.Position = 0;
        return new XLWorkbook(ms);
    }

    private static Dictionary<string, int> HeaderMap(IXLWorksheet ws)
    {
        var map = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var used = ws.FirstRowUsed();
        if (used is null) return map;
        foreach (var c in used.CellsUsed())
        {
            var name = c.GetString().Trim();
            if (name.Length > 0) map.TryAdd(name, c.Address.ColumnNumber);
        }
        return map;
    }

    private static string Get(IXLWorksheet ws, Dictionary<string, int> map, int row, string name) =>
        map.TryGetValue(name, out var col) ? ws.Cell(row, col).GetString().Trim() : "";

    private static string RowId(IXLWorksheet ws, Dictionary<string, int> map, int row)
    {
        var id = Get(ws, map, row, "Id");
        return id.Length == 0 ? $"row{row}" : id;
    }

    private static List<FlashCard> ReadCards(XLWorkbook wb)
    {
        var ws = wb.Worksheet(SheetName);
        var map = HeaderMap(ws);
        var last = ws.LastRowUsed()?.RowNumber() ?? 1;
        var cards = new List<FlashCard>();

        for (var r = 2; r <= last; r++)
        {
            var q = Get(ws, map, r, "Question");
            if (q.Length == 0) continue;

            var sources = Get(ws, map, r, "Sources")
                .Split(['\n', ';'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Where(Rules.IsHttpUrl)
                .ToArray();

            cards.Add(new FlashCard(
                RowId(ws, map, r),
                q,
                Or(Get(ws, map, r, "Category"), "General"),
                Or(Get(ws, map, r, "Type"), "Technical"),
                Or(Get(ws, map, r, "Level"), "Any"),
                NormalizeStatus(Get(ws, map, r, "Status")),
                Get(ws, map, r, "Answer"),
                sources,
                Get(ws, map, r, "SubmittedBy")));
        }
        return cards;
    }

    private static List<QuestionSet> ReadSets(XLWorkbook wb)
    {
        if (!wb.TryGetWorksheet(SetsSheetName, out var ws)) return [];
        var map = HeaderMap(ws);
        var last = ws.LastRowUsed()?.RowNumber() ?? 1;
        var sets = new List<QuestionSet>();
        for (var r = 2; r <= last; r++)
        {
            var name = Get(ws, map, r, "Name");
            if (name.Length == 0) continue;
            sets.Add(new QuestionSet(
                RowId(ws, map, r),
                name,
                Get(ws, map, r, "Description"),
                SplitIds(Get(ws, map, r, "QuestionIds"))));
        }
        return sets;
    }

    private static string[] SplitIds(string s) =>
        s.Split([',', ';', '\n', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    private static string Or(string v, string fallback) => v.Length == 0 ? fallback : v;

    private static string NormalizeStatus(string s) => s.ToLowerInvariant() switch
    {
        "verified" => "Verified",
        "answered" => "Answered",
        _ => "Unanswered"
    };

    // ---------- writes: questions ----------

    public FlashCard Create(Func<string, (Dictionary<string, string> Errors, FlashCard? Card)> validate,
        out Dictionary<string, string> errors)
    {
        Dictionary<string, string> errs = new();
        FlashCard? created = null;
        Mutate(wb =>
        {
            var ws = wb.Worksheet(SheetName);
            var map = EnsureColumns(ws, Headers);
            var id = NextId(ws, map);
            var (e, card) = validate(id);
            if (card is null) { errs = e; return false; }

            var row = (ws.LastRowUsed()?.RowNumber() ?? 1) + 1;
            WriteCard(ws, map, row, card);
            created = card;
            return true;
        });
        errors = errs;
        return created!;
    }

    /// <returns>null if the id doesn't exist; otherwise the updated card (or null card with errors set).</returns>
    public (bool Found, FlashCard? Card) Update(string id,
        Func<(Dictionary<string, string> Errors, FlashCard? Card)> validate,
        out Dictionary<string, string> errors)
    {
        Dictionary<string, string> errs = new();
        var found = false;
        FlashCard? updated = null;
        Mutate(wb =>
        {
            var ws = wb.Worksheet(SheetName);
            var map = EnsureColumns(ws, Headers);
            var row = FindRow(ws, map, id);
            if (row == 0) return false;
            found = true;

            var (e, card) = validate();
            if (card is null) { errs = e; return false; }

            // Keep a stable id: blank-id rows get a real one the first time they're edited.
            var real = id.StartsWith("row", StringComparison.Ordinal) ? NextId(ws, map) : id;
            var final = card with { Id = real };
            WriteCard(ws, map, row, final);
            if (real != id) ReplaceIdInSets(wb, id, real);
            updated = final;
            return true;
        });
        errors = errs;
        return (found, updated);
    }

    public bool Delete(string id)
    {
        var deleted = false;
        Mutate(wb =>
        {
            var ws = wb.Worksheet(SheetName);
            var map = EnsureColumns(ws, Headers);
            var row = FindRow(ws, map, id);
            if (row == 0) return false;
            ws.Row(row).Delete();
            RemoveIdFromSets(wb, id);
            deleted = true;
            return true;
        });
        return deleted;
    }

    // ---------- writes: sets ----------

    public QuestionSet CreateSet(SetInput input)
    {
        QuestionSet? created = null;
        Mutate(wb =>
        {
            var ws = EnsureSetsSheet(wb);
            var map = EnsureColumns(ws, SetHeaders);
            var existing = ws.LastRowUsed()?.RowNumber() ?? 1;
            var max = 0;
            for (var r = 2; r <= existing; r++)
            {
                var id = Get(ws, map, r, "Id");
                if (id.StartsWith("s", StringComparison.OrdinalIgnoreCase) && int.TryParse(id[1..], out var n)) max = Math.Max(max, n);
            }
            var set = new QuestionSet($"s{max + 1}", input.Name!, input.Description ?? "", input.QuestionIds ?? []);
            WriteSet(ws, map, existing + 1, set);
            created = set;
            return true;
        });
        return created!;
    }

    public QuestionSet? UpdateSet(string id, SetInput input)
    {
        QuestionSet? updated = null;
        Mutate(wb =>
        {
            var ws = EnsureSetsSheet(wb);
            var map = EnsureColumns(ws, SetHeaders);
            var row = FindRow(ws, map, id);
            if (row == 0) return false;
            var set = new QuestionSet(id.StartsWith("row") ? $"s{row}" : id, input.Name!, input.Description ?? "", input.QuestionIds ?? []);
            WriteSet(ws, map, row, set);
            updated = set;
            return true;
        });
        return updated;
    }

    public bool DeleteSet(string id)
    {
        var deleted = false;
        Mutate(wb =>
        {
            var ws = EnsureSetsSheet(wb);
            var map = EnsureColumns(ws, SetHeaders);
            var row = FindRow(ws, map, id);
            if (row == 0) return false;
            ws.Row(row).Delete();
            deleted = true;
            return true;
        });
        return deleted;
    }

    // ---------- write plumbing ----------

    private static IXLWorksheet EnsureSetsSheet(XLWorkbook wb) =>
        wb.TryGetWorksheet(SetsSheetName, out var ws) ? ws : wb.AddWorksheet(SetsSheetName);

    private static Dictionary<string, int> EnsureColumns(IXLWorksheet ws, string[] headers)
    {
        var map = HeaderMap(ws);
        var next = map.Count == 0 ? 1 : map.Values.Max() + 1;
        foreach (var h in headers)
        {
            if (map.ContainsKey(h)) continue;
            var cell = ws.Cell(1, next);
            cell.Value = h;
            cell.Style.Font.Bold = true;
            map[h] = next++;
        }
        return map;
    }

    private static int FindRow(IXLWorksheet ws, Dictionary<string, int> map, string id)
    {
        var last = ws.LastRowUsed()?.RowNumber() ?? 1;
        for (var r = 2; r <= last; r++)
            if (RowId(ws, map, r).Equals(id, StringComparison.OrdinalIgnoreCase)) return r;
        return 0;
    }

    private static string NextId(IXLWorksheet ws, Dictionary<string, int> map)
    {
        var last = ws.LastRowUsed()?.RowNumber() ?? 1;
        var max = 0;
        for (var r = 2; r <= last; r++)
        {
            var m = Rules.QId.Match(Get(ws, map, r, "Id"));
            if (m.Success && int.TryParse(m.Groups[1].Value, out var n)) max = Math.Max(max, n);
        }
        return $"q{max + 1}";
    }

    private static void WriteCard(IXLWorksheet ws, Dictionary<string, int> map, int row, FlashCard c)
    {
        void Put(string col, string value) => ws.Cell(row, map[col]).Value = value;
        Put("Id", c.Id);
        Put("Question", c.Question);
        Put("Category", c.Category);
        Put("Type", c.Type);
        Put("Level", c.Level);
        Put("Status", c.Status);
        Put("Answer", c.Answer);
        Put("Sources", string.Join("\n", c.Sources));
        Put("SubmittedBy", c.SubmittedBy);
        ws.Cell(row, map["Sources"]).Style.Alignment.WrapText = true;
    }

    private static void WriteSet(IXLWorksheet ws, Dictionary<string, int> map, int row, QuestionSet s)
    {
        ws.Cell(row, map["Id"]).Value = s.Id;
        ws.Cell(row, map["Name"]).Value = s.Name;
        ws.Cell(row, map["Description"]).Value = s.Description;
        ws.Cell(row, map["QuestionIds"]).Value = string.Join(", ", s.QuestionIds);
    }

    private static void RemoveIdFromSets(XLWorkbook wb, string id) => RewriteSetIds(wb, id, null);
    private static void ReplaceIdInSets(XLWorkbook wb, string oldId, string newId) => RewriteSetIds(wb, oldId, newId);

    private static void RewriteSetIds(XLWorkbook wb, string oldId, string? newId)
    {
        if (!wb.TryGetWorksheet(SetsSheetName, out var ws)) return;
        var map = HeaderMap(ws);
        if (!map.TryGetValue("QuestionIds", out var col)) return;
        var last = ws.LastRowUsed()?.RowNumber() ?? 1;
        for (var r = 2; r <= last; r++)
        {
            var ids = SplitIds(ws.Cell(r, col).GetString());
            if (!ids.Contains(oldId, StringComparer.OrdinalIgnoreCase)) continue;
            var rewritten = ids
                .Select(i => i.Equals(oldId, StringComparison.OrdinalIgnoreCase) ? newId : i)
                .Where(i => i is not null);
            ws.Cell(r, col).Value = string.Join(", ", rewritten);
        }
    }

    /// <summary>Runs a change under the lock. The action returns true if it changed the workbook and should be saved.</summary>
    private void Mutate(Func<XLWorkbook, bool> action)
    {
        lock (_gate)
        {
            try
            {
                using var wb = OpenRead();
                if (!action(wb)) return;

                Backup();
                var temp = _path + ".tmp";
                wb.SaveAs(temp);
                File.Move(temp, _path, overwrite: true);
                _loadedAt = DateTime.MinValue; // force a re-read on next access
            }
            catch (IOException ex)
            {
                throw new StoreBusyException(
                    "The workbook is locked, probably because it's open in Excel. Close it and try again.", ex);
            }
            catch (UnauthorizedAccessException ex)
            {
                throw new StoreBusyException(
                    "The workbook can't be written right now. Close it in Excel and try again.", ex);
            }
        }
    }

    private void Backup()
    {
        var dir = Path.Combine(Path.GetDirectoryName(_path)!, "backups");
        Directory.CreateDirectory(dir);
        var name = $"{Path.GetFileNameWithoutExtension(_path)}-{DateTime.UtcNow:yyyyMMdd-HHmmss-fff}.xlsx";
        using (var src = new FileStream(_path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
        using (var dst = File.Create(Path.Combine(dir, name)))
            src.CopyTo(dst);

        foreach (var old in Directory.GetFiles(dir, "*.xlsx").OrderByDescending(f => f).Skip(KeepBackups))
            File.Delete(old);
    }

    private void EnsureTemplate()
    {
        if (File.Exists(_path)) return;
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);

        // When the live file lives somewhere else (the deployed app keeps it under /tmp), start it from the deck
        // that ships with the app, so a fresh start shows the real cards and not the placeholder ones.
        if (!string.Equals(Path.GetFullPath(_bundledPath), Path.GetFullPath(_path), StringComparison.OrdinalIgnoreCase)
            && File.Exists(_bundledPath))
        {
            File.Copy(_bundledPath, _path);
            _log.LogInformation("Started {Path} from the bundled deck {Bundled}", _path, _bundledPath);
            return;
        }

        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet(SheetName);
        for (var i = 0; i < Headers.Length; i++)
        {
            var cell = ws.Cell(1, i + 1);
            cell.Value = Headers[i];
            cell.Style.Font.Bold = true;
        }

        // Placeholder questions so the app has something to show. Replace with real submissions.
        // Statuses are honest: nothing here has been researched or verified yet.
        (string Q, string Cat, string Type, string Level)[] seed =
        [
            ("What happens when you type a URL into a browser and press Enter?", "Web", "Technical", "Any"),
            ("What is the difference between authentication and authorization?", "Security", "Technical", "Any"),
            ("What is the difference between a process and a thread?", "Fundamentals", "Technical", "Any"),
            ("How would you secure a public API?", "Security", "Technical", "Mid"),
            ("How would you design a URL shortener?", "System Design", "Technical", "Senior"),
            ("Tell me about a time you disagreed with a teammate. How did you handle it?", "Teamwork", "Behavioral", "Any"),
            ("Everything is a top priority. How do you decide what to build next?", "Product", "Situational", "Mid"),
            ("Tell me about a production incident you owned. What did you change afterward?", "DevOps", "Behavioral", "Senior"),
            ("What is the difference between QA, QC and testing?", "Quality Assurance", "Technical", "Any"),
            ("What is the difference between verification and validation?", "Quality Assurance", "Technical", "Any"),
            ("What goes into a good bug report?", "Quality Assurance", "Technical", "Any"),
            ("What is the difference between severity and priority?", "Quality Assurance", "Technical", "Any"),
            ("What is the difference between smoke, sanity and regression testing?", "Quality Assurance", "Technical", "Any"),
            ("How would you test a login page?", "Quality Assurance", "Technical", "Any"),
            ("What are boundary value analysis and equivalence partitioning?", "Quality Assurance", "Technical", "Any"),
            ("What is the difference between black-box and white-box testing?", "Quality Assurance", "Technical", "Any"),
            ("When would you stop testing?", "Quality Assurance", "Situational", "Any"),
            ("What should you automate, and what should stay manual?", "Quality Assurance", "Technical", "Any"),
            ("What is the testing pyramid?", "Quality Assurance", "Technical", "Any"),
            ("How do you handle a developer who says your bug is not a bug?", "Quality Assurance", "Situational", "Any"),
        ];
        for (var i = 0; i < seed.Length; i++)
        {
            var r = i + 2;
            ws.Cell(r, 1).Value = $"q{i + 1}";
            ws.Cell(r, 2).Value = seed[i].Q;
            ws.Cell(r, 3).Value = seed[i].Cat;
            ws.Cell(r, 4).Value = seed[i].Type;
            ws.Cell(r, 5).Value = seed[i].Level;
            ws.Cell(r, 6).Value = "Unanswered";
        }
        ws.Column(2).Width = 70;
        ws.Column(7).Width = 70;
        ws.Column(8).Width = 40;
        ws.SheetView.FreezeRows(1);

        var sets = wb.AddWorksheet(SetsSheetName);
        for (var i = 0; i < SetHeaders.Length; i++)
        {
            var cell = sets.Cell(1, i + 1);
            cell.Value = SetHeaders[i];
            cell.Style.Font.Bold = true;
        }
        sets.Column(2).Width = 30;
        sets.Column(3).Width = 50;
        sets.Column(4).Width = 50;

        wb.SaveAs(_path);
        _log.LogInformation("Created template workbook at {Path}", _path);
    }
}
