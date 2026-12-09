using System.Text.RegularExpressions;

public record FlashCard(
    string Id,
    string Question,
    string Category,
    string Type,
    string Level,
    string Status,
    string Answer,
    string[] Sources,
    string SubmittedBy);

public record QuestionInput(
    string? Question,
    string? Category,
    string? Type,
    string? Level,
    string? Status,
    string? Answer,
    string[]? Sources,
    string? SubmittedBy);

public record QuestionSet(string Id, string Name, string Description, string[] QuestionIds);

public record SetInput(string? Name, string? Description, string[]? QuestionIds);

public static class Rules
{
    public static readonly string[] Types = ["Technical", "Behavioral", "Situational"];
    public static readonly string[] Levels = ["Any", "Junior", "Mid", "Senior"];
    public static readonly string[] Statuses = ["Unanswered", "Answered", "Verified"];

    /// <summary>Validates and normalizes input. Returns field errors, or an empty map and the cleaned card.</summary>
    public static (Dictionary<string, string> Errors, FlashCard? Card) ValidateQuestion(QuestionInput i, string id)
    {
        var errors = new Dictionary<string, string>();

        var question = (i.Question ?? "").Trim();
        if (question.Length == 0) errors["question"] = "Question is required.";
        else if (question.Length > 500) errors["question"] = "Question must be 500 characters or fewer.";

        var category = Clean(i.Category, "General");
        if (category.Length > 50) errors["category"] = "Category must be 50 characters or fewer.";

        var type = Pick(i.Type, Types, "Technical");
        if (type is null) errors["type"] = $"Type must be one of: {string.Join(", ", Types)}.";

        var level = Pick(i.Level, Levels, "Any");
        if (level is null) errors["level"] = $"Level must be one of: {string.Join(", ", Levels)}.";

        var status = Pick(i.Status, Statuses, "Unanswered");
        if (status is null) errors["status"] = $"Status must be one of: {string.Join(", ", Statuses)}.";

        var answer = (i.Answer ?? "").Trim();
        if (answer.Length > 5000) errors["answer"] = "Answer must be 5000 characters or fewer.";

        var sources = (i.Sources ?? [])
            .Select(s => s.Trim())
            .Where(s => s.Length > 0)
            .ToArray();
        if (sources.Length > 10) errors["sources"] = "At most 10 sources.";
        else if (sources.Any(s => s.Length > 500 || !IsHttpUrl(s)))
            errors["sources"] = "Each source must be a full http(s) URL, 500 characters or fewer.";

        var submittedBy = (i.SubmittedBy ?? "").Trim();
        if (submittedBy.Length > 100) errors["submittedBy"] = "Credit name must be 100 characters or fewer.";

        // The honesty rules.
        if (status == "Verified" && answer.Length == 0)
            errors["answer"] = "A Verified question needs an answer.";
        if (status == "Verified" && sources.Length == 0 && !errors.ContainsKey("sources"))
            errors["sources"] = "A Verified question needs at least one source.";
        if (status == "Answered" && answer.Length == 0)
            errors["answer"] = "An Answered question needs an answer.";
        if (status == "Unanswered" && answer.Length > 0)
            errors["status"] = "This question has an answer, so mark it Answered or Verified.";

        if (errors.Count > 0) return (errors, null);
        return (errors, new FlashCard(id, question, category, type!, level!, status!, answer, sources, submittedBy));
    }

    public static (Dictionary<string, string> Errors, SetInput? Clean) ValidateSet(SetInput i)
    {
        var errors = new Dictionary<string, string>();
        var name = (i.Name ?? "").Trim();
        if (name.Length == 0) errors["name"] = "Name is required.";
        else if (name.Length > 100) errors["name"] = "Name must be 100 characters or fewer.";

        var desc = (i.Description ?? "").Trim();
        if (desc.Length > 500) errors["description"] = "Description must be 500 characters or fewer.";

        var ids = (i.QuestionIds ?? []).Select(s => s.Trim()).Where(s => s.Length > 0).Distinct().ToArray();
        if (ids.Length > 200) errors["questionIds"] = "At most 200 questions in a set.";

        return errors.Count > 0 ? (errors, null) : (errors, new SetInput(name, desc, ids));
    }

    private static string Clean(string? v, string fallback)
    {
        var t = (v ?? "").Trim();
        return t.Length == 0 ? fallback : t;
    }

    private static string? Pick(string? v, string[] allowed, string fallback)
    {
        var t = (v ?? "").Trim();
        if (t.Length == 0) return fallback;
        return allowed.FirstOrDefault(a => a.Equals(t, StringComparison.OrdinalIgnoreCase));
    }

    public static bool IsHttpUrl(string s) =>
        Uri.TryCreate(s, UriKind.Absolute, out var u) && (u.Scheme is "http" or "https");

    public static readonly Regex QId = new(@"^q(\d+)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
}

public class StoreBusyException(string message, Exception? inner = null) : Exception(message, inner);
