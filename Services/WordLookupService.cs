using BookLex.Models;

namespace BookLex.Services;

/// <summary>Объединяет перевод (Google/MyMemory/…) и словарные данные (транскрипция, определения) для слова.</summary>
public class WordLookupService(TranslationService translations, DictionaryService dictionary)
{
    public async Task<WordResult?> LookupAsync(string word, string? to, CancellationToken ct)
    {
        var translateTask = translations.TranslateAsync(word, to, ct);
        var dictTask = dictionary.LookupAsync(word, ct);
        await Task.WhenAll(translateTask, dictTask);

        var tr = translateTask.Result;
        if (tr is null) return null;

        var dict = dictTask.Result;
        return new WordResult(
            word,
            tr.Value.Result.Translation,
            tr.Value.Result.Alternatives,
            dict?.Phonetic,
            dict?.AudioUrl,
            dict?.Definitions ?? [],
            dict?.Synonyms ?? [],
            tr.Value.Provider);
    }
}
