using BookLex.Models;

namespace BookLex.Services;

public interface ITranslationProvider
{
    string Name { get; }

    /// <summary>Возвращает null, если провайдер недоступен / вышел лимит / пустой ответ.</summary>
    Task<ProviderResult?> TranslateAsync(string text, string from, string to, CancellationToken ct);
}
