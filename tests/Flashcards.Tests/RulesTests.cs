namespace Flashcards.Tests;

public class RulesTests
{
    private static QuestionInput Q(
        string? question = "What is DNS?", string? type = null, string? level = null,
        string? status = null, string? answer = null, string[]? sources = null, string? category = null) =>
        new(question, category, type, level, status, answer, sources, null);

    [Fact]
    public void Minimal_question_gets_sensible_defaults()
    {
        var (errors, card) = Rules.ValidateQuestion(Q(), "q1");
        Assert.Empty(errors);
        Assert.Equal("General", card!.Category);
        Assert.Equal("Technical", card.Type);
        Assert.Equal("Any", card.Level);
        Assert.Equal("Unanswered", card.Status);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void Question_text_is_required(string? text)
    {
        var (errors, card) = Rules.ValidateQuestion(Q(question: text), "q1");
        Assert.Null(card);
        Assert.True(errors.ContainsKey("question"));
    }

    [Fact]
    public void Question_over_500_characters_is_rejected()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(question: new string('x', 501)), "q1");
        Assert.True(errors.ContainsKey("question"));
    }

    [Fact]
    public void Enum_values_are_case_insensitive_and_normalized()
    {
        var (errors, card) = Rules.ValidateQuestion(Q(type: "behavioral", level: "SENIOR"), "q1");
        Assert.Empty(errors);
        Assert.Equal("Behavioral", card!.Type);
        Assert.Equal("Senior", card.Level);
    }

    [Fact]
    public void Unknown_type_level_and_status_are_rejected()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(type: "Trivia", level: "Wizard", status: "Maybe"), "q1");
        Assert.True(errors.ContainsKey("type"));
        Assert.True(errors.ContainsKey("level"));
        Assert.True(errors.ContainsKey("status"));
    }

    // ----- the honesty rules -----

    [Fact]
    public void Verified_requires_an_answer()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Verified", sources: ["https://example.com"]), "q1");
        Assert.True(errors.ContainsKey("answer"));
    }

    [Fact]
    public void Verified_requires_at_least_one_source()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Verified", answer: "An answer."), "q1");
        Assert.True(errors.ContainsKey("sources"));
    }

    [Fact]
    public void Verified_with_answer_and_source_is_accepted()
    {
        var (errors, card) = Rules.ValidateQuestion(
            Q(status: "Verified", answer: "An answer.", sources: ["https://example.com/doc"]), "q1");
        Assert.Empty(errors);
        Assert.Equal("Verified", card!.Status);
    }

    [Fact]
    public void Answered_requires_an_answer()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Answered"), "q1");
        Assert.True(errors.ContainsKey("answer"));
    }

    [Fact]
    public void Unanswered_cannot_carry_an_answer()
    {
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Unanswered", answer: "Sneaky answer."), "q1");
        Assert.True(errors.ContainsKey("status"));
    }

    // ----- sources -----

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("ftp://example.com/file")]
    [InlineData("not a url")]
    [InlineData("example.com")]
    public void Sources_must_be_http_or_https_urls(string source)
    {
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Answered", answer: "a", sources: [source]), "q1");
        Assert.True(errors.ContainsKey("sources"));
    }

    [Fact]
    public void More_than_ten_sources_is_rejected()
    {
        var many = Enumerable.Range(0, 11).Select(i => $"https://example.com/{i}").ToArray();
        var (errors, _) = Rules.ValidateQuestion(Q(status: "Answered", answer: "a", sources: many), "q1");
        Assert.True(errors.ContainsKey("sources"));
    }

    [Fact]
    public void Blank_sources_are_dropped_and_values_trimmed()
    {
        var (errors, card) = Rules.ValidateQuestion(
            Q(question: "  Padded?  ", status: "Answered", answer: " a ", sources: ["  ", " https://example.com "]), "q1");
        Assert.Empty(errors);
        Assert.Equal("Padded?", card!.Question);
        Assert.Equal("a", card.Answer);
        Assert.Equal(["https://example.com"], card.Sources);
    }

    // ----- sets -----

    [Fact]
    public void Set_requires_a_name()
    {
        var (errors, clean) = Rules.ValidateSet(new SetInput("  ", null, null));
        Assert.Null(clean);
        Assert.True(errors.ContainsKey("name"));
    }

    [Fact]
    public void Set_question_ids_are_trimmed_and_deduplicated_in_order()
    {
        var (errors, clean) = Rules.ValidateSet(new SetInput("Onboarding", null, [" q2 ", "q1", "q2", ""]));
        Assert.Empty(errors);
        Assert.Equal(["q2", "q1"], clean!.QuestionIds!);
    }

    [Fact]
    public void Set_over_200_questions_is_rejected()
    {
        var ids = Enumerable.Range(1, 201).Select(i => $"q{i}").ToArray();
        var (errors, _) = Rules.ValidateSet(new SetInput("Big", null, ids));
        Assert.True(errors.ContainsKey("questionIds"));
    }
}
