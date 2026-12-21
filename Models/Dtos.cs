namespace BookLex.Models;

public record DefinitionEntry(string PartOfSpeech, string Definition, string? Example);

public record WordResult(
    string Word,
    string Translation,
    IReadOnlyList<string> Alternatives,
    string? Phonetic,
    string? AudioUrl,
    IReadOnlyList<DefinitionEntry> Definitions,
    IReadOnlyList<string> Synonyms,
    string Provider);

public record SentenceRequest(string Text, string? To);

public record SentenceResult(string Text, string Translation, string Provider);

public record ProviderResult(string Translation, IReadOnlyList<string> Alternatives);

public record DictionaryInfo(
    string? Phonetic,
    string? AudioUrl,
    IReadOnlyList<DefinitionEntry> Definitions,
    IReadOnlyList<string> Synonyms);
