using BookLex.Models;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace BookLex.Services;

/// <summary>Перебирает провайдеров по порядку из настроек, результаты кэширует в памяти (не в БД).</summary>
public class TranslationService(
    IEnumerable<ITranslationProvider> providers,
    IMemoryCache cache,
    IOptions<TranslationOptions> options)
{
    private static readonly TimeSpan Ttl = TimeSpan.FromHours(12);

    public async Task<(ProviderResult Result, string Provider)?> TranslateAsync(string text, string? to, CancellationToken ct)
    {
        var opt = options.Value;
        var target = string.IsNullOrWhiteSpace(to) ? opt.TargetLanguage : to.Trim().ToLowerInvariant();
        var key = $"tr:{opt.SourceLanguage}:{target}:{text.ToLowerInvariant()}";

        if (cache.TryGetValue(key, out (ProviderResult, string) hit)) return hit;

        var byName = providers.ToDictionary(p => p.Name, StringComparer.OrdinalIgnoreCase);
        foreach (var name in opt.Providers)
        {
            if (!byName.TryGetValue(name, out var provider)) continue;
            var res = await provider.TranslateAsync(text, opt.SourceLanguage, target, ct);
            if (res is null) continue;

            var value = (res, provider.Name);
            cache.Set(key, value, new MemoryCacheEntryOptions { SlidingExpiration = Ttl, Size = 1 });
            return value;
        }
        return null;
    }
}
